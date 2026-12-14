extends RefCounted

# Snapshot geometry before the board is rebuilt. Only rectangles, orientation
# and the number of opaque backs are retained. Never infer a face from a slot.
const UI := preload("res://duel_theme.gd")
static var BACK: Texture2D:
	get: return UI.sleeve
const RESPONSE := Rect2(1344,178,86,120)
var boxes := {}
var backs := [0,0]
var counts := [0,0]

static func key(owner: int, zone: String, slot: int) -> String:
	if zone=="back":
		zone="erosion"
		slot+=10
	if zone in ["deck","grave","exile","item","player"]:
		slot=0
	return "%d/%s/%d" % [owner,zone,slot]

static func code(place: Dictionary) -> String:
	return key(int(place.owner),str(place.zone),int(place.get("index",0)))

static func pose(point: Vector2, size: Vector2, turn := 0.0) -> Dictionary:
	return {"at":point,"size":size,"angle":turn}

static func read(pieces: Array, stacks: Array, view: Dictionary, controls := {}) -> RefCounted:
	var snapshot := new()
	if not view.get("players"):
		return snapshot
	for i in 2:
		snapshot.backs[i]=int(view.players[i].get("back_count",0))
		snapshot.counts[i]=int(view.players[i].get("hand_count",0))
	for pile in stacks:
		var k := key(pile.seat,pile.zone,0)
		snapshot.boxes[k]=pose(pile.get_global_rect().get_center(),pile.size)
		controls[k]=pile
	var indices := {}
	for tile in pieces:
		var card: Dictionary=tile.card
		var area:=str(card.get("zone",""))
		if tile.has_meta("response"):
			area="waiting"
		var who:=int(card.get("owner",0))
		var group:=str(who)+area
		var slot:=int(card.get("slot",-1))
		if slot<0:
			slot=int(indices.get(group,0))
		indices[group]=int(indices.get(group,0))+1
		var k := key(who,area,slot)
		var turned := bool(card.get("exhausted",false)) and area!="hand"
		var angle := (PI*.5 if turned else 0.0)+(PI if who==1 and area!="hand" else 0.0)
		if tile.in_hand:
			angle=tile.rotation
		var extent: Vector2 = Vector2(tile.size.y,tile.size.x) if turned else tile.size
		snapshot.boxes[k]=pose(tile.get_global_transform()*(tile.size*.5),extent,angle)
		controls[k]=tile
	return snapshot

func locate(place: Dictionary) -> Dictionary:
	var owner := int(place.owner)
	var slot := maxi(0,int(place.get("index",0)))
	var zone := str(place.zone)
	var k := key(owner,zone,slot)
	if boxes.has(k):
		return boxes[k]
	var mine := owner==0
	var turn := 0.0 if mine else PI
	match zone:
		"center": return pose(Vector2(800,414),Vector2(247,336))
		"waiting": return pose(RESPONSE.get_center(),RESPONSE.size,turn)
		"unit": return pose(Vector2(358+slot*176,558 if mine else 276),Vector2(128,178),turn)
		"deck": return pose(Vector2(1510,811) if mine else Vector2(89,59),Vector2(83,111))
		"erosion","back":
			var index := slot%10 if slot>=10 or zone=="back" else mini(9,slot+int(backs[owner]))
			return pose(Vector2(341+index*102,719 if mine else 106),Vector2(86,120),turn)
		"play": return pose(Vector2(208,552) if mine else Vector2(1391,280),Vector2(94,132),turn)
		"item": return pose(Vector2(88,544) if mine else Vector2(1511,296),Vector2(94,132),turn)
		"grave": return pose(Vector2(1510,667) if mine else Vector2(89,189),Vector2(83,111))
		"exile": return pose(Vector2(1510,525) if mine else Vector2(89,314),Vector2(83,111))
		"hand":
			var middle := (maxi(1,int(counts[owner]))-1)*.5
			var x := clampf(800+(slot-middle)*(111 if mine else 77),277,1320)
			return pose(Vector2(x,873 if mine else -26),Vector2(160,222) if mine else Vector2(90,125),turn)
	return pose(Vector2(800,773 if mine else 63),Vector2(88,123))
