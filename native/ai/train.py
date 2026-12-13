"""Bounded CPU self-play. Only aggregate results and weights leave a game."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path

from policy import Policy
from selfplay import Engine, make_game


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save(path, data):
    temp = path.with_suffix(".tmp")
    with open(temp, "w", encoding="utf-8") as file:
        json.dump(data, file, allow_nan=False, separators=(",", ":"))
        file.write("\n")
        file.flush()
        os.fsync(file.fileno())
    os.replace(temp, path)


def read_pool(path):
    if not path:
        return []
    decks = json.loads(path.read_bytes())["decks"]
    if not isinstance(decks, list) or not decks:
        raise ValueError("empty deck pool")
    for deck in decks:
        if (not isinstance(deck, list) or len(deck) != 50 or
                not all(isinstance(s,str) and re.fullmatch(r"[0-9]{9}:[A-Za-z0-9]+(?::adjusted)?",s)
                        for s in deck)):
            raise ValueError("invalid deck pool")
    return decks


def phase():
    return dict(attempts=0, finished=0, excluded={}, actions=0, rejected=0, decisions=0, overrides=0, rewinds=0)


def count(stats, result):
    stats["attempts"] += 1
    for key in ("actions", "rejected", "decisions", "overrides"):
        stats[key] += result[key]
    stats["rewinds"] += result.get("rewinds", 0)
    status = result["status"]
    if status == "finished":
        stats["finished"] += 1
    else:
        dropped = stats["excluded"]
        dropped[status] = dropped.get(status,0)+1


def score_pair(stats, results):
    # If either run failed the pair is not a valid comparison.
    if any(r["status"] != "finished" for r in results):
        stats["excluded_pairs"] += 1
        return
    stats["pairs"] += 1
    points = 0.0
    for seat, r in enumerate(results):
        outcome = "draws" if r["winner"] == -1 else ("wins" if r["winner"] == seat else "losses")
        stats[outcome] += 1
        points += {"wins":1, "draws":.5, "losses":0}[outcome]
    stats["pair_wins" if points>1 else "pair_losses" if points<1 else "pair_ties"] += 1


def checkpoint(folder, policy, report):
    # A single authoritative file includes Adam and all counters. The public
    # progress file is regenerated on resume, even after a torn publication.
    save(folder/"checkpoint.json", dict(policy=policy.dump(), report=report))
    save(folder/"progress.json", report)


def run(args):
    folder = args.run
    decks = read_pool(args.pool)
    fingerprint = digest(json.dumps(decks, separators=(",",":")).encode())
    source = Path(__file__).parent
    code = digest(b"".join((source/f).read_bytes().replace(b"\r\n", b"\n")
                           for f in ("train.py","selfplay.py","actions.py","policy.py")))
    engine_id = digest(args.engine.read_bytes())
    plan = dict(seed=args.seed, train_games=args.games, evaluation_pairs=args.pairs,
                decks=len(decks), pool_sha256=fingerprint, runner_sha256=code,
                engine_sha256=engine_id, source="ai_selfplay", baseline="engine_suggested")
    if args.parent:
        plan["initial_checkpoint"] = digest(args.parent.read_bytes())
    path = folder/"checkpoint.json"
    if path.exists():
        saved = json.loads(path.read_bytes())
        report = saved["report"]
        if report["plan"] != plan:
            raise ValueError("run configuration changed, use a new run")
        net = Policy.load(saved["policy"])
    else:
        if args.parent:
            parent = json.loads(args.parent.read_bytes())
            previous = parent["report"]
            # A new batch can improve the simulator, but must keep the same
            # engine and model schema. Resuming the same batch is stricter.
            if previous["stage"] != "complete" or previous["plan"]["engine_sha256"] != engine_id:
                raise ValueError("incompatible parent")
            if args.seed < previous["plan"]["seed"] + max(previous["plan"]["train_games"],
                                                         previous["plan"]["evaluation_pairs"]):
                raise ValueError("continuation must use fresh, increasing seeds")
            net = Policy.load(parent["policy"])
        else:
            net = Policy(args.seed)
        report = dict(plan=plan, stage="training", updates=net.updates, trained_decisions=0,
                      training=phase(), evaluation=dict(**phase(), pairs=0, excluded_pairs=0,
                      wins=0, losses=0, draws=0, pair_wins=0, pair_losses=0, pair_ties=0))
    checkpoint(folder, net, report)
    if report["stage"] == "complete":
        return report
    train, test = report["training"], report["evaluation"]
    with Engine(args.engine.resolve()) as engine:
        for index in range(train["attempts"], args.games):
            spec = make_game(decks, args.seed, index, False)
            result, history = engine.play(spec, net)
            count(train, result)
            if result["status"] == "finished" and result["winner"] in (0,1):
                net.learn(history, result["winner"])
                report["trained_decisions"] += len(history)
                report["updates"] = net.updates
            checkpoint(folder, net, report)
        if not report["trained_decisions"]:
            raise RuntimeError("no usable training games")
        report["stage"] = "evaluation"
        checkpoint(folder, net, report)
        for index in range(test["attempts"]//2, args.pairs):
            spec = make_game(decks, args.seed, 2*index, True)
            pair = [engine.play(spec, net, seat)[0] for seat in (0,1)]
            for result in pair:
                count(test, result)
            score_pair(test, pair)
            checkpoint(folder, net, report)
    if not test["pairs"]:
        raise RuntimeError("no valid evaluation pairs")
    # This is a candidate artifact. Never install it in a live match service.
    save(folder/"candidate.json", {"engine_sha256":engine_id, "runner_sha256":code,
                                   "policy":net.dump()})
    report["stage"] = "complete"
    report["model_sha256"] = digest((folder/"candidate.json").read_bytes())
    checkpoint(folder, net, report)
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--pool", type=Path)
    parser.add_argument("--parent", type=Path)
    parser.add_argument("--seed", type=int, required=True)
    parser.add_argument("--games", type=int, default=16)
    parser.add_argument("--pairs", type=int, default=4)
    args = parser.parse_args()
    if not (1 <= args.games <= 10000 and 1 <= args.pairs <= 1000 and 1 <= args.seed < 999_990_000):
        parser.error("seed or batch outside supported range")
    os.umask(0o077)
    args.run.mkdir(mode=0o700, parents=True, exist_ok=True)
    # flock is released by the OS on interruption. Windows only runs local tests.
    with (args.run/"run.lock").open("a+b") as lock:
        if os.name == "posix":
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        print(json.dumps(run(args)))


if __name__ == "__main__":
    main()
