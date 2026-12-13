"""Run both seats through the same C++/Lua engine used by the clients."""
import json
import subprocess
from random import Random
from threading import Timer

from actions import candidates

MAX_STEPS = 640
MAX_REJECTIONS = 24
# Keep evaluation seeds outside the training range, even across later batches.
SEED_SPLIT = 1_000_000_000


class Engine:
    def __init__(self, path):
        self.process = subprocess.Popen(
            [str(path)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, encoding="utf-8",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.process.stdin.close()
        try:
            self.process.wait(3)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()

    def request(self, message):
        self.process.stdin.write(json.dumps(message, separators=(",", ":"))+"\n")
        self.process.stdin.flush()
        line = self.process.stdout.readline(8 * 1024 * 1024)
        if not line or not line.endswith("\n"):
            raise RuntimeError("engine stopped or response too large")
        result = json.loads(line)
        if "luaError" in result:
            raise RuntimeError("engine execution failed")
        return result

    def play(self, *args, **kwargs):
        watchdog = Timer(120, self.process.kill)
        watchdog.daemon = True
        watchdog.start()
        try:
            return play(self.request, *args, **kwargs)
        finally:
            watchdog.cancel()
            watchdog.join()


def make_game(decks, seed, index, evaluation):
    # Mirror each evaluation deal by switching which seat uses the model,
    # keeping both decks, starting player and shuffle unchanged.
    n = index // 2 if evaluation else index
    base = (seed + n) % (SEED_SPLIT-1) + 1
    game_seed = base + (SEED_SPLIT if evaluation else 0)
    request = dict(op="start", auto=False, seed=game_seed, first=(n % 2 == 0))
    if decks:
        # Round-robin includes mirrors. With no decks use the engine starter.
        count = len(decks)
        # Reverse initiative for each repeated ordered deck pair, including
        # a pool of two where simple parity would favor the same deck.
        request["first"] = ((n % (count*count)) + (n // (count*count))) % 2 == 0
        a = (n + seed) % count
        b = (a + 1 + (n // count)) % count
        request.update(deck=decks[a], opponent=decks[b])
    return request


def menu(view, attempted):
    moves = candidates(view)
    # Key skills by physical card and option. Never let a rapidly repeating
    # skill consume the whole turn when the engine offers a way forward.
    keys = {o["id"]: (view["turn"],view["actor"],o["kind"],o["cardId"],o["id"])
            for o in view["options"] if o["kind"] == "activate"}
    if keys:
        moves = [m for m in moves if len(m) != 1 or keys.get(m[0]) not in attempted]
    if not moves:
        for button in view["buttons"]:
            if button["kind"] in ("end","pass","battle"):
                moves.append([button["id"]])
                break
    return moves, keys


def play(request, spec, policy, model_seat=None):
    training = model_seat is None
    rng = Random(spec["seed"] ^ 0x5E1F) if training else None
    v = request(spec)
    if v.get("error") or v.get("step") != "mulligan":
        raise RuntimeError("invalid starting deck or starting phase")
    attempted = set()
    records = []
    previous = None
    repeats = 0
    result = dict(status="step_limit", actions=0, rejected=0, decisions=0, overrides=0, rewinds=0)
    replay = [spec]
    for step in range(MAX_STEPS):
        if v["done"]:
            break
        # A script may leave a phase with only "continue" and no progress.
        # Exclude that game even though its revisions keep increasing.
        key = (v["turn"], v["actor"], v.get("phaseKey"), len(v.get("chain", [])))
        repeats = repeats + 1 if v.get("step") == "continue" and key == previous else 0
        previous = key
        if repeats >= 16:
            result["status"] = "stalled"
            return result, []
        moves, keys = menu(v, attempted)
        acting = v["actor"]
        if acting not in (0,1) or v["players"][1-acting]["hand"]:
            raise RuntimeError("unexpected view permissions")
        controlling = training or acting == model_seat
        while moves:
            decision = None
            index = 0
            if controlling and len(moves) > 1:
                index, decision = policy.choose(v, moves, rng)
            ids = moves[index]
            if 9999 in ids:
                raise RuntimeError("invalid self-play surrender")
            command = dict(op="act", revision=v["revision"], ids=ids)
            nxt = request(command)
            if nxt.get("error"):
                if nxt.get("revision") != v["revision"]:
                    raise RuntimeError("rejection did not roll back state")
                result["rejected"] += 1
                moves.pop(index)
                if result["rejected"] >= MAX_REJECTIONS:
                    result["status"] = "reject_limit"
                    return result, []
                continue
            if nxt["revision"] <= v["revision"]:
                raise RuntimeError("action did not advance")
            # Some abilities are offered before checking their cost. An
            # impossible, non-cancellable payment must not decide the game.
            # Offline simulator only: replay accepted commands with the same
            # deal, require the exact earlier view, then try a different move.
            if (nxt.get("step") == "payment" and not nxt["buttons"]
                    and nxt["min"] > min(nxt["max"], len(nxt["options"]))):
                if len(moves) == 1:
                    # The engine's only proposed move can still have a legal
                    # pass or end-turn button that isn't an exploration choice.
                    buttons = {b["kind"]: b["id"] for b in v["buttons"]}
                    for kind in ("pass", "end", "battle"):
                        if kind in buttons and ids != [buttons[kind]]:
                            moves.append([buttons[kind]])
                            break
                if len(moves) == 1 or result["rewinds"] >= 2:
                    result["status"] = "blocked_cost"
                    return result, []
                for previous_command in replay:
                    restored = request(previous_command)
                    if restored.get("error"):
                        raise RuntimeError("command replay rejected")
                if restored != v:
                    raise RuntimeError("command replay diverged")
                result["rewinds"] += 1
                moves.pop(index)
                if len(ids) == 1 and ids[0] in keys:
                    attempted.add(keys[ids[0]])
                continue
            replay.append(command)
            if len(ids) == 1 and ids[0] in keys:
                attempted.add(keys[ids[0]])
            if controlling and len(moves) > 1:
                result["decisions"] += 1
                result["overrides"] += int(ids != v["suggested"])
                if decision is not None:
                    records.append(decision)
            result["actions"] += 1
            v = nxt
            break
        else:
            result["status"] = "no_move"
            return result, []
    if not v["done"]:
        return result, []
    if v["winner"] not in (-1, 0, 1) or v["reason"] in ("TIMEOUT","SURRENDER","RULE_ERROR",""):
        result["status"] = "invalid_end"
        return result, []
    result.update(status="finished", winner=v["winner"], turn=v["turn"])
    return result, records
