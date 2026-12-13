"""Small, deterministic action space for overheat_full's auto:false public view.

The engine remains the rules authority. In particular it can still reject a
skill at cost resolution. The match runner owns retry limits and turn history.
"""

from itertools import combinations
from math import isfinite

MAX_CANDIDATES = 16


def _ready_to_attack(card: dict) -> bool:
    return not card.get("exhausted") and (not card.get("fresh") or card.get("rush"))


def _blockers(player: dict) -> list[dict]:
    return [c for c in player["units"] if not c.get("exhausted") and not c.get("blocked")]


def _alternatives(view: dict):
    step = view["step"]
    cards = view["options"]
    seat = view["actor"]
    me = view["players"][seat]
    buttons = {b["kind"]: b["id"] for b in view["buttons"]}
    low, high = view["min"], view["max"]
    if step == "mulligan":
        ids = [c["id"] for c in cards]
        for count in range(low, min(high, len(ids)) + 1):
            yield from combinations(ids, count)
    elif step in ("main", "counter", "effect"):
        # Don't add end, cancel, skills or return-to-main. Enter battle only
        # with a plausible attacker. Forced actions are covered by suggested.
        if step == "main" and "battle" in buttons and any(map(_ready_to_attack, me["units"])):
            yield (buttons["battle"],)
        if step == "counter" and "pass" in buttons:
            yield (buttons["pass"],)
        for c in cards:
            if c["kind"] in ("play", "activate") and c["zone"] != "back":
                yield (c["id"],)
    elif step == "attack":
        for c in cards:
            yield (c["id"],)
        # An unblocked alliance deals the same total damage as two singles.
        # Rotate the lead so a truncated menu still offers several leads.
        if high >= 2 and _blockers(view["players"][1 - seat]):
            allies = [c["id"] for c in cards if not c.get("noAlliance")]
            for gap in range(1, len(allies)):
                for i, lead in enumerate(allies):
                    yield lead, allies[(i + gap) % len(allies)]
    elif step in ("erosion", "defense", "discard"):
        if low == 0:
            yield ()
        # Recovering adds a face-down erosion. The tenth loses the game.
        if step == "erosion" and (me["back_count"] >= 9 or me["deck_count"] <= 1):
            return
        if high >= 1:
            for c in cards:
                yield (c["id"],)
    # Keep the engine's response for payments, scripted queries and forced
    # transitions. min/max alone do not express their validation constraints.


def candidates(view: dict) -> list[list[int]]:
    """Return unique command lists, with suggested first. [] can be a legal move."""
    if view["done"]:
        return []
    first = tuple(view["suggested"])
    seen = {first}
    result = [list(first)]
    for move in _alternatives(view):
        if move not in seen:
            seen.add(move)
            result.append(list(move))
            if len(result) == MAX_CANDIDATES:
                break
    return result


_BOARD = (
    "deck", "hand", "grave", "front", "back", "goddess", "items",
    "units", "ready", "total_power", "blocker_power", "ready_damage",
)
_MOVES = (
    "swap", "recover", "play", "activate", "attack", "defend", "discard",
    "battle", "end", "pass",
)
_TYPES = ("UNIT", "ITEM", "STORY")
_COLORS = ("RED", "GREEN", "BLUE", "WHITE", "YELLOW")
_FLAGS = ("rush", "feijing", "godMark", "fresh", "exhausted")
# Broad description cues, never substitutes for the engine's effect checks.
_CUES = {
    "draw": ("抽", "加入手牌"),
    "removal": ("破坏", "放逐", "返回", "卡组底"),
    "buff": ("力量+", "伤害+", "/+", "获得【速攻】", "重置"),
    "disable": ("不能", "无效", "力量-", "伤害-"),
    "summon": ("放置到战场", "放置在战场", "放置在单位区", "置入单位区"),
    "protect": ("防止", "不会", "免疫"),
    "damage": ("点伤害", "造成伤害", "受到伤害"),
    "exhaust": ("横置",),
}

FEATURE_NAMES = (
    *(f"{side}_{key}" for side in ("self", "opp") for key in _BOARD),
    "turn", "own_turn", "hand_units", "hand_crystals", "stack_size",
    "attack_power", "attack_damage", "defense_power",
    *(f"move_{kind}" for kind in _MOVES),
    "empty", "selected_count", "alliance", "from_hand", "from_erosion",
    *(f"type_{t}" for t in _TYPES),
    *(f"color_{c}" for c in _COLORS),
    *_FLAGS,
    "mean_cost", "color_required", "mean_power", "mean_damage",
    "lead_power", "lead_damage", "allied_color", "allied_faction",
    "cost_over_capacity", "combat_margin", "stronger", "equal_power",
    *(f"effect_{cue}" for cue in _CUES),
)


def _sum(cards: list[dict], key: str) -> float:
    return sum(c.get(key, 0) for c in cards)


def _board(player: dict) -> tuple:
    units = player["units"]
    ready = [c for c in units if not c.get("exhausted")]
    return (
        player["deck_count"] / 50, player["hand_count"] / 6, player["grave_count"] / 50,
        len(player["front"]) / 10, player["back_count"] / 10, player["goddess"],
        len(player["items"]) / 6, len(units) / 6, len(ready) / 6,
        _sum(units, "power") / 24000,
        max((c["power"] for c in _blockers(player)), default=0) / 5000,
        _sum(ready, "damage") / 16,
    )


def _visible(option: dict, seat: int) -> bool:
    # Even when handed a less restricted view, never encode concealed faces.
    if option.get("source") in ("DECK", "EROSION_BACK") or option.get("zone") == "back":
        return False
    in_hand = option.get("zone") == "hand" or option.get("source") == "HAND"
    return not in_hand or option.get("owner") == seat


def _bounded(value: float) -> float:
    return max(-1.0, min(1.0, float(value))) if isfinite(value) else 0.0


def features(view: dict, ids: list[int]) -> list[float]:
    """Encode a candidate from the actor's seat. IDs only resolve public faces."""
    seat = view["actor"]
    me, opp = view["players"][seat], view["players"][1 - seat]
    hand = me["hand"]
    options = {c["id"]: c for c in view["options"]}
    cards = [options[i] for i in ids if i in options and _visible(options[i], seat)]
    lead = cards[0] if cards else {}
    move = lead.get("kind")
    if not move:
        move = next((b["kind"] for b in view["buttons"] if ids == [b["id"]]), None)
    if not ids:
        # Empty mulligan, declining recovery and taking damage are distinct.
        move = {"mulligan": "swap", "erosion": "recover", "defense": "defend"}.get(view["step"])
    field = me["units"] + opp["units"]
    attackers = [c for c in field if c["id"] in view["attackers"]]
    defender = next((c for c in field if c["id"] == view["defender"]), {})
    power = _sum(cards, "power")
    combat = move in ("attack", "defend") and bool(cards)
    margin = 0
    if move == "attack":
        margin = power - max((c["power"] for c in _blockers(opp)), default=0)
    elif move == "defend" and cards:
        margin = power - _sum(attackers, "power")
    capacity = max(0, 9 - me["back_count"] - len(me["front"]))
    cost_gap = max(0, lead.get("cost", 0) - capacity) if move == "play" else 0
    color, faction = lead.get("color"), lead.get("faction")
    allies = me["units"] + me["items"]
    n = len(cards) or 1
    desc = "\n".join(c.get("desc") or "" for c in cards)
    values = (
        *_board(me), *_board(opp),
        view["turn"] / 20, view["active"] == seat,
        sum(c["type"] == "UNIT" for c in hand) / 6, _sum(hand, "feijing") / 6,
        len(view["chain"]) / 5, _sum(attackers, "power") / 10000,
        _sum(attackers, "damage") / 8, defender.get("power", 0) / 5000,
        *(move == kind for kind in _MOVES),
        not ids, len(cards) / 4, move == "attack" and len(cards) == 2,
        lead.get("zone") == "hand", lead.get("zone") == "erosion",
        *(sum(c.get("type") == t for c in cards) / n for t in _TYPES),
        *(sum(color_name in c.get("colors", ()) for c in cards) / n for color_name in _COLORS),
        *(_sum(cards, key) / n for key in _FLAGS),
        _sum(cards, "cost") / n / 6,
        sum(sum(c.get("colorReq", {}).values()) for c in cards) / n / 5,
        power / n / 5000, _sum(cards, "damage") / n / 4,
        lead.get("power", 0) / 5000, lead.get("damage", 0) / 4,
        sum(color in c.get("colors", ()) for c in allies) / 6,
        sum(faction == c.get("faction") for c in allies) / 6 if faction and faction != "无" else 0,
        cost_gap / 6, margin / 5000, combat and margin > 0, combat and margin == 0,
        *(any(word in desc for word in words) for words in _CUES.values()),
    )
    return [_bounded(value) for value in values]
