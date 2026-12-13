"""Evaluate a frozen candidate on independent paired deals, without optimizer steps."""
import argparse
import json
from pathlib import Path

from policy import Policy
from selfplay import Engine, make_game
from train import count, digest, phase, read_pool, score_pair


def evaluate(engine, model, decks, seed, pairs):
    raw = model.read_bytes()
    candidate = json.loads(raw)
    net = Policy.load(candidate["policy"])
    stats = dict(**phase(), pairs=0, excluded_pairs=0, wins=0, losses=0, draws=0,
                 pair_wins=0, pair_losses=0, pair_ties=0)
    with Engine(engine.resolve()) as worker:
        for index in range(pairs):
            spec = make_game(decks, seed, 2*index, True)
            results = [worker.play(spec, net, seat)[0] for seat in (0,1)]
            for result in results:
                count(stats, result)
            score_pair(stats, results)
    if net.dump() != candidate["policy"]:
        raise RuntimeError("evaluation changed a frozen model")
    return dict(model_sha256=digest(raw), engine_sha256=digest(engine.read_bytes()),
                seed=seed, baseline="engine_suggested", decks=len(decks), evaluation=stats)


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--engine", type=Path, required=True)
    args.add_argument("--model", type=Path, required=True)
    args.add_argument("--pool", type=Path, help="defaults to the native starter")
    args.add_argument("--seed", type=int, required=True)
    args.add_argument("--pairs", type=int, default=4)
    opts = args.parse_args()
    if not 1 <= opts.pairs <= 1000 or not 1 <= opts.seed < 999_990_000:
        args.error("invalid benchmark size or seed")
    report = evaluate(opts.engine, opts.model, read_pool(opts.pool), opts.seed, opts.pairs)
    print(json.dumps(report))
    if not report["evaluation"]["pairs"]:
        raise SystemExit(1)
