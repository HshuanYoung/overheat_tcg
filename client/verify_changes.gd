extends SceneTree

# godot --headless --path client/godot --script ../verify_changes.gd
const Changes := preload("res://duel_changes.gd")
var failures := 0
var checks := 0

func _check(ok: bool, label: String) -> void:
	checks += 1
	if not ok:
		failures += 1
		printerr("FAIL ", label)

func _view(revision: int) -> Dictionary:
	var player := {"hand":[], "units":[], "items":[], "front":[], "grave":[], "exile":[]}
	return {"scenario":"full", "revision":revision, "turn":3, "players":[player, player.duplicate(true)], "chain":[]}

func _card(id: int, zone: String, type := "UNIT", god := false, owner := 0) -> Dictionary:
	return {"id":id, "cardId":id, "ref":"same-print", "zone":zone, "owner":owner, "type":type, "godMark":god}

func _initialize() -> void:
	var a := _view(1)
	var b := _view(7)
	a.players[0].units = [_card(1,"unit","UNIT",true), _card(2,"unit"), _card(3,"unit")]
	a.players[0].hand = [_card(4,"hand","UNIT",true)]
	b.players[0].units = [_card(2,"unit"), _card(4,"unit","UNIT",true)]
	b.players[0].grave = [_card(1,"grave")]
	b.players[1].units = [_card(3,"unit","UNIT",false,1)]
	var events := Changes.plan(a,b)
	_check(events.size() == 4, "one event per physical copy")
	if events.size() == 4:
		_check(events[0].kind == "leave" and events[0].target.zone == "grave" and events[0].card.godMark, "use pre-exit mark")
		_check(events[1].kind == "shift" and events[1].source.index == 1 and events[1].target.index == 0, "compaction")
		_check(events[2].kind == "move" and events[2].target.owner == 1, "control change")
		_check(events[3].kind == "enter" and events[3].id == 4 and events[3].source.zone == "hand" and events[3].card.godMark, "enter")
	_check(not Changes.plan({}, b) and not Changes.plan(b, a), "startup or replay")
	for patch in [{"revision":1}, {"turn":2}, {"error":"invalid"}, {"watching":true}, {"remote":"new"}, {"scenario":"plain"}]:
		_check(not Changes.plan(a, b.merged(patch,true)), "skip "+str(patch))
	a = _view(1)
	b = _view(2)
	a.players[0].grave = [_card(5,"grave")]
	a.players[0].units = [_card(6,"unit")]
	a.players[1].hand_count = 7
	a.options = [_card(7,"hand")]
	a.pending = _card(7,"payment")
	b.players[0].units = [_card(5,"unit")]
	b.players[0].exile = [_card(0,"exile","CHOICE"), _card(-1,"exile")]
	b.players[1].items = [_card(7,"item","ITEM",true,1)]
	b.chain = [_card(5,"stack"), _card(0,"stack","STORY"), _card(-1,"stack","STORY")]
	events = Changes.plan(a,b)
	_check(events.size() == 3, "no hidden cards or stack duplicates")
	if events.size() == 3:
		_check(events[0].target == {"zone":"unknown", "owner":0, "index":-1}, "no inference of hidden destination")
		_check(events[1].source.zone == "grave", "revive")
		_check(events[2].kind == "enter" and events[2].source.zone == "unknown" and events[2].source.owner == 1 and events[2].target.zone == "item", "no inference from pending or options")
	events = Changes.plan(b,_view(3))
	_check(events.size() == 2 and events[1].kind == "leave" and events[1].card.godMark, "item departure")
	a = _view(10)
	b = _view(11)
	a.players[0].hand = [_card(8,"hand","STORY",true)]
	b.chain = [_card(8,"stack","STORY",true), _card(9,"stack")]
	events = Changes.plan(a,b,8)
	_check(events.size() == 1 and events[0].kind == "cast" and events[0].target.zone == "stack", "story on stack, unit waits for resolution")
	var c := _view(12)
	c.players[0].grave = [_card(8,"grave","STORY",true)]
	c.players[0].units = [_card(9,"unit")]
	events = Changes.plan(b,c,8)
	_check(events.size() == 1 and events[0].kind == "enter" and events[0].source.zone == "stack", "no replay on story resolution")
	b.chain = []
	b.players[0].grave = c.players[0].grave
	_check(not Changes.plan(a,b) and not Changes.plan(a,b,9), "discard or payment is not a play")
	events = Changes.plan(a,b,8)
	_check(events.size() == 1 and events[0].target.zone == "grave" and events[0].card.godMark, "instant story")
	c = b.duplicate(true)
	c.revision = 12
	c.chain = [_card(8,"stack","STORY",true)]
	_check(not Changes.plan(b,c), "grave ability is not a new card on stack")
	a = _view(1)
	b = _view(2)
	a.scenario = "starter"
	b.scenario = "starter"
	a.players[0].erase("items")
	b.players[0].erase("items")
	a.players[0].front = [{"id":2, "owner":0, "zone":"erosion", "type":"UNIT"}]
	b.players[0].units = [{"id":2, "owner":0, "zone":"unit", "type":"UNIT"}]
	events = Changes.plan(a,b)
	_check(events.size() == 1 and events[0].source.zone == "erosion" and events[0].target.zone == "unit", "legacy projection without cardId")
	a = _view(1)
	b = _view(2)
	a.players[0].front = [_card(42,"erosion","STORY",true)]
	b.players[0].exile = [_card(42,"exile","STORY",true)]
	events = Changes.plan(a,b,42)
	_check(events.size() == 1 and events[0].kind == "cast" and events[0].target.zone == "exile", "play from erosion")
	print("duel_changes checks=", checks, " failures=", failures)
	quit(1 if failures else 0)
