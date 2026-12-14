extends RefCounted

# Compare the same seat's public projections. Command IDs, pending payments,
# query candidates and face-down placeholders aren't physical card locations.
const ZONES := {"units":"unit", "items":"item", "hand":"hand", "front":"erosion", "grave":"grave", "exile":"exile", "play":"play"}
const FIELD := ["unit", "item"]

static func _record(cards: Dictionary, card: Dictionary, zone: String, side: int, index: int) -> void:
	var id := int(card.get("id", 0))
	if id <= 0 or int(card.get("cardId", id)) != id or card.get("type") == "CHOICE" or cards.has(id) or card.get("faceDown",false):
		return
	# Compact arrays omit vacant slots. A card keeps its real field position
	# when an earlier slot is cleared; chains use stack depth instead.
	var slot := int(card.get("slot",-1)) if zone != "stack" else -1
	cards[id] = {"card":card, "slot":{"zone":zone, "owner":side, "index":slot if slot >= 0 else index}}

static func _locations(view: Dictionary) -> Dictionary:
	var cards := {}
	for side in [0, 1]:
		var player: Dictionary = view.players[side]
		for field in ZONES:
			var row: Array = player.get(field, [])
			for i in range(row.size()):
				_record(cards, row[i], ZONES[field], side, i)
	# Abilities also put a copy of their source on the stack. The actual
	# location above takes precedence, including for an ability in the grave.
	var stack: Array = view.get("chain", [])
	for i in range(stack.size()):
		_record(cards, stack[i], "stack", int(stack[i].owner), i)
	return cards

static func _unknown(side: int) -> Dictionary:
	return {"zone":"unknown", "owner":side, "index":-1}

static func _event(kind: String, card: Dictionary, source: Dictionary, target: Dictionary) -> Dictionary:
	return {"kind":kind, "id":int(card.id), "card":card, "source":source, "target":target}

# One action can include multiple automatic decisions, so revisions may jump.
# Pass played_id only for a known local play that may have resolved immediately.
static func plan(previous: Dictionary, current: Dictionary, played_id := 0) -> Array[Dictionary]:
	var events: Array[Dictionary] = []
	if previous.get("players", []).size() != 2 or current.get("players", []).size() != 2:
		return events
	if current.get("error", "") or previous.get("done", false):
		return events
	for key in ["scenario", "practice", "remote", "mode", "watching", "seat"]:
		if previous.get(key) != current.get(key):
			return events
	if previous.has("revision") and int(current.get("revision", 0)) <= int(previous.revision):
		return events
	if int(current.get("turn", 0)) < int(previous.get("turn", 0)):
		return events
	var before := _locations(previous)
	var after := _locations(current)
	for id in before:
		var source: Dictionary = before[id].slot
		if source.zone not in FIELD:
			continue
		var target: Dictionary = after[id].slot if after.has(id) else _unknown(source.owner)
		if target.zone not in FIELD:
			events.append(_event("leave", before[id].card, source, target))
		elif target.owner != source.owner or target.zone != source.zone:
			events.append(_event("move", after[id].card, source, target))
		elif target.zone == "unit" and target.index != source.index:
			events.append(_event("shift", after[id].card, source, target))
	for id in after:
		var card: Dictionary = after[id].card
		var target: Dictionary = after[id].slot
		var source: Dictionary = before[id].slot if before.has(id) else _unknown(target.owner)
		if source.zone in FIELD:
			continue
		if target.zone in FIELD:
			events.append(_event("enter", card, source, target))
		elif card.get("type") == "STORY" and source.zone not in ["stack","play"]:
			var resolved: bool = id == played_id and source.zone in ["hand", "erosion"] and target.zone in ["grave", "exile"]
			if target.zone in ["stack","play"] or resolved:
				events.append(_event("cast", card, source, target))
	return events
