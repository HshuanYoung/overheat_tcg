"""Deterministic CPU tests. The match harness receives only public menu fixtures."""

import json
import sys
import unittest
from dataclasses import replace
from math import log
from pathlib import Path
from random import Random
from unittest.mock import Mock, patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parent), *sys.path]):
    import selfplay
    from actions import FEATURE_NAMES, candidates
    from policy import INPUTS, STRIDE, Policy


def opening(seat=0):
    card = dict(id=seat + 1, kind="swap", zone="hand", type="UNIT", owner=seat)
    players = [dict(hand_count=1, hand=[], deck_count=49, grave_count=0, back_count=0,
                    units=[], items=[], front=[], goddess=False) for _ in range(2)]
    players[seat]["hand"] = [card]
    return dict(step="mulligan", turn=1, actor=seat, active=0, revision=seat + 1, done=False,
                suggested=[seat + 1], options=[card], players=players, min=0, max=1,
                buttons=[], attackers=[], defender=0, chain=[])


def sample(policy):
    v = opening()
    return policy.choose(v, candidates(v), Random(9))[1]


class PolicyTests(unittest.TestCase):
    def test_log_probability_gradient(self):
        model = Policy(7)
        # An initial zero output weight would hide hidden-layer gradient errors.
        model.weights[STRIDE - 1] = .75
        model.weights[INPUTS] = .4
        d = sample(model)
        grad = model.gradient([d], d.seat)
        for i in (FEATURE_NAMES.index("selected_count"), INPUTS, STRIDE - 1):
            old, eps = model.weights[i], 1e-5
            model.weights[i] = old + eps
            plus = log(sample(model).probabilities[d.chosen])
            model.weights[i] = old - eps
            minus = log(sample(model).probabilities[d.chosen])
            model.weights[i] = old
            self.assertGreater(abs(grad[i]), 1e-7)
            self.assertAlmostEqual(grad[i], (plus - minus) / (2 * eps), delta=1e-8)

    def test_reward_sign_and_seat_symmetry(self):
        win, loss = Policy(4), Policy(4)
        d = sample(win)
        self.assertEqual(win.gradient([d], 0), win.gradient([replace(d, seat=1)], 1))
        self.assertEqual(win.gradient([d], 0), [-x for x in win.gradient([d], 1)])
        win.learn([d], 0)
        loss.learn([d], 1)
        self.assertGreater(sample(win).probabilities[d.chosen], d.probabilities[d.chosen])
        self.assertLess(sample(loss).probabilities[d.chosen], d.probabilities[d.chosen])
        loss.learn([d], -1)
        self.assertEqual(loss.updates, 1)

    def test_resume_includes_optimizer(self):
        model = Policy(8)
        model.learn([sample(model)], 0)
        restored = Policy.load(json.loads(json.dumps(model.dump())))
        for m in (model, restored):
            m.learn([sample(m)], 1)
        self.assertEqual(model.dump(), restored.dump())

    def test_invalid_model(self):
        for key, value in (("weights", float("inf")), ("moment", float("nan")),
                           ("variance", -1), ("features", "unknown")):
            data = Policy(5).dump()
            data[key][0] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                Policy.load(data)
        with self.assertRaises(ValueError):
            Policy.load(dict(Policy(1).dump(), updates=-1))


class MatchTests(unittest.TestCase):
    end = dict(done=True, revision=3, winner=1, turn=8, reason="EROSION_BACK_FULL")

    def test_seed_ranges_and_paired_deals(self):
        split = selfplay.SEED_SPLIT
        decks = [["one"], ["two"], ["three"]]
        for seed in (0, split - 2, split, 2**48):
            for i in range(4):
                train = selfplay.make_game(decks, seed, i, False)
                pair = selfplay.make_game(decks, seed, 2 * i, True)
                self.assertEqual(pair, selfplay.make_game(decks, seed, 2 * i + 1, True))
                self.assertTrue(0 < train["seed"] < split < pair["seed"] < 2 * split)
                self.assertFalse(pair["auto"])
                self.assertEqual(pair["first"], i % 2 == 0)

    def test_evaluation_switches_only_model_seat(self):
        spec = selfplay.make_game([], 6, 0, True)
        for seat, expected in ((0, [[], [2]]), (1, [[1], []])):
            request = Mock(side_effect=[opening(), opening(1), self.end])
            policy = Mock()
            policy.choose.return_value = (1, None)
            result, records = selfplay.play(request, spec, policy, model_seat=seat)
            self.assertEqual([c.args[0]["ids"] for c in request.call_args_list[1:]], expected)
            self.assertEqual(result["overrides"], 1)
            self.assertEqual(records, [])

    def test_rejection_retries_without_learning_rejected_choice(self):
        request = Mock(side_effect=[opening(), dict(error="no target", revision=1), self.end])
        result, records = selfplay.play(request, {"seed": 8}, Policy(7))
        first, retry = (c.args[0] for c in request.call_args_list[1:])
        self.assertEqual(first["revision"], retry["revision"])
        self.assertNotEqual(first["ids"], retry["ids"])
        self.assertEqual((result["status"], result["rejected"], result["actions"]), ("finished", 1, 1))
        self.assertEqual(records, [])

    def test_stalled_damage_calculation_discards_previous_decisions(self):
        stuck = dict(opening(), step="continue", phaseKey="DAMAGE_CALCULATION",
                     suggested=[1007], options=[], buttons=[dict(id=1007, kind="pass")])
        request = Mock(side_effect=[opening(), *(dict(stuck, revision=i) for i in range(2, 34))])
        result, records = selfplay.play(request, {"seed": 9}, Policy(7))
        self.assertEqual((result["status"], result["decisions"], records), ("stalled", 1, []))

    def test_impossible_payment_replays_only_confirmed_commands(self):
        first = dict(opening(), suggested=[], options=[], min=0, max=0)
        current = opening(1)
        cost = dict(step="payment", revision=3, min=1, max=0, buttons=[], options=[])
        request = Mock(side_effect=[first, current, cost, first, current, self.end])
        spec = {"op":"start","seed":12}
        result, records = selfplay.play(request, spec, Policy(7))
        commands = [call.args[0] for call in request.call_args_list]
        self.assertEqual(commands[:2],commands[3:5])
        self.assertNotEqual(commands[2]["ids"], commands[-1]["ids"])
        self.assertEqual((result["actions"],result["rewinds"],records),(2,1,[]))
        changed = Mock(side_effect=[first,current,cost,first,dict(current,revision=5)])
        with self.assertRaisesRegex(RuntimeError,"diverged"):
            selfplay.play(changed, spec, Policy(7))

    def test_last_skill_can_fall_back_to_end_turn(self):
        action = dict(opening(1),step="main",suggested=[63],min=1,max=1,
                      options=[dict(kind="activate",id=63,cardId=9,zone="unit")],
                      buttons=[dict(kind="battle",id=1003),dict(kind="end",id=1005)])
        cost = dict(step="payment", revision=3, min=1, max=0, buttons=[], options=[])
        request = Mock(side_effect=[opening(),action,cost,opening(),action,self.end])
        result, records = selfplay.play(request, {"seed":12}, Policy(1))
        self.assertEqual(request.call_args.args[0]["ids"],[1005])
        self.assertEqual((result["status"],result["rewinds"],len(records)),("finished",1,1))

    def test_reject_inconsistent_engine_responses(self):
        leaked = opening()
        leaked["players"][1]["hand"] = [dict()]
        for responses in ([leaked], [opening(), dict(error="no target", revision=2)]):
            with self.assertRaises(RuntimeError):
                selfplay.play(Mock(side_effect=responses), {"seed": 7}, Policy(1))

    def test_no_gradient_from_partial_or_invalid_games(self):
        cases = [(opening(1), "step_limit"), (self.end, "finished")]
        cases.extend((dict(self.end, reason=reason), "invalid_end")
                     for reason in ("RULE_ERROR", "SURRENDER", "TIMEOUT"))
        for response, status in cases:
            with self.subTest(response=response), patch.object(selfplay, "MAX_STEPS", 1):
                model = Policy(7)
                request = Mock(side_effect=[opening(), response])
                result, records = selfplay.play(request, {"seed": 9}, model)
                self.assertEqual(result["status"], status)
                self.assertEqual(result["decisions"], 1)
                self.assertEqual(len(records), int(status == "finished"))
                model.learn(records, self.end["winner"])
                self.assertEqual(model.updates, int(status == "finished"))


if __name__ == "__main__":
    unittest.main()
