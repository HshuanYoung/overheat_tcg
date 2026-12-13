"""Run with python -m unittest discover -s native/ai -p test_actions.py."""

import unittest
from copy import deepcopy

if __package__:
    from .actions import FEATURE_NAMES, MAX_CANDIDATES, candidates, features
else:
    from actions import FEATURE_NAMES, MAX_CANDIDATES, candidates, features


def player():
    return dict(hand_count=2, hand=[], grave_count=1, deck_count=34, back_count=2,
                goddess=False, front=[], units=[], items=[])


def card(i, kind, **changes):
    base = dict(id=i, cardId=i, kind=kind, zone="hand", type="UNIT", power=2000,
                damage=2, cost=3, owner=0, color="RED", colors=["RED"])
    return {**base, **changes}


def menu(step, suggested, options, **changes):
    base = dict(step=step, suggested=suggested, min=1, max=1, actor=0, active=0,
                turn=2, players=[player(), player()], buttons=[], options=options,
                attackers=[], defender=0, chain=[], done=False)
    return {**base, **changes}


def values(view, move):
    return dict(zip(FEATURE_NAMES, features(view, move), strict=True))


class ActionTests(unittest.TestCase):
    def test_mulligan(self):
        view = menu("mulligan", [3, 4], [card(i, "swap") for i in range(1, 5)], min=0, max=4)
        moves = candidates(view)
        self.assertEqual(moves[0], [3, 4])
        self.assertEqual(len(moves), 16)
        self.assertEqual(len({tuple(a) for a in moves}), 16)
        self.assertIn([], moves)
        self.assertIn([1, 2, 3, 4], moves)
        self.assertEqual(values(view, [])["move_swap"], 1)
        view.update(max=30, options=[card(i, "swap") for i in range(1, 31)])
        self.assertEqual(len(candidates(view)), MAX_CANDIDATES)

    def test_main_and_counter(self):
        options = [card(1, "play"), card(3, "play", type="STORY", desc="抽1张卡"),
                   card(10002, "activate", cardId=1, zone="unit")]
        view = menu("main", [1], options, buttons=[dict(id=1003, kind="battle"), dict(id=1005, kind="end")])
        unit = card(2, "attack", zone="unit", fresh=True)
        view["players"][0]["units"] = [unit]
        self.assertEqual(candidates(view), [[1], [3], [10002]])
        unit["rush"] = True
        self.assertIn([1003], candidates(view))
        self.assertNotIn([1005], candidates(view))
        self.assertEqual(values(view, [10002])["move_activate"], 1)
        self.assertEqual(values(view, [3])["type_STORY"], 1)
        self.assertEqual(values(view, [3])["effect_draw"], 1)
        view.update(step="counter", buttons=[dict(id=1007, kind="pass")], suggested=[3], options=options[1:])
        self.assertEqual(candidates(view), [[3], [1007], [10002]])

    def test_attack_order_and_restrictions(self):
        cards = [card(1, "attack", power=3500), card(2, "attack"), card(3, "attack", noAlliance=True)]
        view = menu("attack", [2, 1], cards, max=2, buttons=[dict(id=1004, kind="main")])
        view["players"][1]["units"] = [card(4, "defend", power=4000, owner=1)]
        self.assertEqual(candidates(view), [[2, 1], [1], [2], [3], [1, 2]])
        self.assertNotEqual(values(view, [2, 1])["lead_power"], values(view, [1, 2])["lead_power"])
        self.assertEqual(values(view, [1, 2])["stronger"], 1)
        self.assertLess(values(view, [2])["combat_margin"], 0)
        view.update(max=1, suggested=[1])
        self.assertEqual(candidates(view), [[1], [2], [3]])

    def test_defense_relative_to_actor(self):
        guard = card(4, "defend", owner=1, power=3000, zone="unit")
        view = menu("defense", [4], [guard], actor=1, attackers=[1, 2], min=0)
        view["players"][0]["units"] = [card(1, "attack"), card(2, "attack")]
        view["players"][1].update(units=[guard], hand=[card(5, "play", owner=1, feijing=True)])
        self.assertEqual(candidates(view), [[4], []])
        self.assertLess(values(view, [4])["combat_margin"], 0)
        self.assertGreater(values(view, [4])["hand_crystals"], 0)
        self.assertEqual(values(view, [])["empty"], 1)
        expected = features(view, [4])
        view["players"].reverse()
        view.update(actor=0, active=1)
        for p in view["players"]:
            for c in p["hand"] + p["units"]:
                c["owner"] = 1 - c["owner"]
        self.assertEqual(features(view, [4]), expected)

    def test_erosion_risk(self):
        view = menu("erosion", [], [card(5, "recover")], min=0)
        self.assertEqual(candidates(view), [[], [5]])
        view["players"][0]["back_count"] = 9
        self.assertEqual(candidates(view), [[]])

    def test_scripted_menus_and_terminal(self):
        for step in ("query", "payment"):
            view = menu(step, [2], [card(1, "query"), card(2, "query")],
                        buttons=[dict(id=1006, kind="cancel")])
            self.assertEqual(candidates(view), [[2]])
        self.assertEqual(candidates(dict(done=True)), [])

    def test_private_state_and_ids_are_not_features(self):
        view = menu("main", [1], [card(1, "play")])
        before = deepcopy(view)
        expected = features(view, [1])
        self.assertEqual(view, before)
        view.update(events=[object()], seed=object(), save=object(), suggested=[77])
        view["players"][1]["hand"] = [object()]
        for p in view["players"]:
            p.update(deck=[object()], back=[object()])
        view["options"][0].update(id=77, cardId=77)
        self.assertEqual(candidates(view), [[77]])
        self.assertEqual(features(view, [77]), expected)
        for source in ("HAND", "EROSION_BACK", "DECK"):
            view.update(step="query", options=[card(77, "query", owner=1, zone="query", source=source)])
            prior = features(view, [77])
            view["options"][0].update(power=9999, desc="抽1张卡", type="STORY")
            self.assertEqual(features(view, [77]), prior)

    def test_finite_fixed_width(self):
        self.assertEqual(len(FEATURE_NAMES), len(set(FEATURE_NAMES)))
        view = menu("main", [1], [card(1, "play", power=float("inf"), damage=float("nan"), cost=-100)])
        for value in values(view, [1]).values():
            self.assertIs(type(value), float)
            self.assertTrue(-1 <= value <= 1)


if __name__ == "__main__":
    unittest.main()
