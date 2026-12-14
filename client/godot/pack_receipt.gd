extends RefCounted

# The server owns the draw, pity counters and inventory. Each slot in the receipt
# represents a physical copy. Never sort the original packs or merge copies.
const LEVELS := preload("res://duel_cut.gd").RARITY

static func key(item: Dictionary) -> String:
	return str(item.get("uniqueId", str(item.get("id", "")) + ":" + str(item.get("rarity", ""))))

static func valid(reply: Dictionary, order: Dictionary, catalog: Dictionary) -> bool:
	var groups: Variant = reply.get("packs")
	if reply.has("error") or not groups is Array or groups.size() != order.count:
		return false
	var basic: bool = order.packType == "basic"
	for group in groups:
		if not group is Array or group.size() not in ([5,6] if basic else [1]):
			return false
		for slot in group.size():
			var item: Variant = group[slot]
			if not item is Dictionary:
				return false
			var rarity := str(item.get("rarity", ""))
			var ref := key(item)
			if not LEVELS.has(rarity) or not catalog.has(ref) or ref != str(item.get("id", "")) + ":" + rarity:
				return false
			if (rarity == "OHR") != (slot == 5) or (rarity == "PR") == basic:
				return false
	return true

static func highlights(groups: Array, limit := 10) -> Array:
	var levels := {}
	for pack in groups.size():
		for slot in groups[pack].size():
			var item: Dictionary = groups[pack][slot]
			var level: int = LEVELS[item.rarity][1]
			if not levels.has(level):
				levels[level] = {"seen":{}, "first":[], "copies":[]}
			var bucket: Dictionary = levels[level]
			var ref := key(item)
			var target: Array = bucket.copies if bucket.seen.has(ref) else bucket.first
			target.append({"pack":pack, "slot":slot, "ref":ref})
			bucket.seen[ref] = true
	var ranks := levels.keys()
	ranks.sort()
	ranks.reverse()
	var chosen := []
	for level in ranks:
		var tier: Dictionary = levels[level]
		var matches: Array = tier.first + tier.copies
		# Take the highest levels first, then play the selected levels in
		# ascending order. Preserve receipt order within each subgroup.
		chosen = matches.slice(0, limit - chosen.size()) + chosen
		if chosen.size() == limit:
			break
	return chosen
