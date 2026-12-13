"""Checkpoint, frozen evaluation and continuation tests, using no user decks."""
import argparse
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parent), *sys.path]):
    import train
    from policy import Decision, INPUTS


class Simulation:
    """One deterministic choice per game, with the option to abort a run."""
    def __init__(self, stop=None):
        self.stop = stop
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def play(self, spec, net, seat=None):
        if self.stop == len(self.calls):
            raise InterruptedError
        self.calls.append((spec["seed"], seat, net.updates))
        x = [[0.0] * INPUTS, [0.4] * INPUTS]
        h = [net.forward(v)[0] for v in x]
        # Give the runner a nonempty record even for evaluation. Its frozen
        # evaluation loop must never use it.
        record = Decision(0, x, h, [.5, .5], 1)
        return dict(status="finished", winner=0, actions=1, rejected=0, decisions=1, overrides=1), [record]


class Checkpoints(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.args = argparse.Namespace(seed=15, games=3, pairs=2, engine=Path(__file__),
                                       run=self.folder, pool=None, parent=None)

    def simulate(self, stop=None):
        self.sim = Simulation(stop)
        with patch.object(train, "Engine", return_value=self.sim):
            return train.run(self.args)

    def test_resume_training_and_partial_pair(self):
        for stop in (1, 4):
            with self.subTest(stop=stop):
                self.args.run = self.folder/str(stop)
                self.args.run.mkdir()
                with self.assertRaises(InterruptedError):
                    self.simulate(stop)
                progress = json.loads((self.args.run/"progress.json").read_bytes())
                self.assertEqual(progress["evaluation"]["attempts"], 0)
                self.assertFalse((self.args.run/"candidate.json").exists())
                result = self.simulate()
                self.assertEqual(self.sim.calls[0][1], 0 if stop == 4 else None)
                self.assertEqual(result["trained_decisions"], 3)
                self.assertEqual(result["updates"], 3)
                self.assertEqual(result["evaluation"]["pairs"], 2)
                self.assertTrue(all(u == 3 for _, s, u in self.sim.calls if s is not None))
                self.assertEqual(self.simulate(), result)
                self.assertFalse(self.sim.calls)
        self.args.run = self.folder
        self.simulate()
        for stop in (1,4):
            self.assertEqual((self.folder/str(stop)/"candidate.json").read_bytes(),
                             (self.folder/"candidate.json").read_bytes())

    def test_continuation_and_incompatible_resume(self):
        self.simulate()
        self.args.seed += 10
        with self.assertRaises(ValueError):
            self.simulate()
        self.args.parent = self.folder/"checkpoint.json"
        self.args.run = self.folder/"child"
        self.args.run.mkdir()
        self.args.seed = 16
        with self.assertRaisesRegex(ValueError, "fresh"):
            self.simulate()
        self.args.seed = 25
        result = self.simulate()
        self.assertEqual(result["updates"], 6)
        self.assertEqual(result["trained_decisions"], 3)

    def test_score_only_complete_pairs(self):
        self.simulate()
        stats = json.loads((self.folder/"progress.json").read_bytes())["evaluation"]
        self.assertEqual((stats["wins"], stats["losses"], stats["pair_ties"]), (2,2,2))
        train.score_pair(stats, [dict(status="finished",winner=0),dict(status="step_limit")])
        self.assertEqual((stats["pairs"], stats["excluded_pairs"], stats["wins"]), (2,1,2))
        train.score_pair(stats, [dict(status="finished",winner=0),dict(status="finished",winner=-1)])
        self.assertEqual((stats["pair_wins"], stats["wins"], stats["draws"]), (1,3,1))

    def test_bad_pools(self):
        path = self.folder/"pool.json"
        for decks in [[], [[1]*50], [["bad"]*50], [["102050090:SR"]*49]]:
            path.write_text(json.dumps({"decks":decks}))
            with self.assertRaises(ValueError):
                train.read_pool(path)


if __name__ == "__main__":
    unittest.main()
