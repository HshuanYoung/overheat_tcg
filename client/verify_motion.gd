extends SceneTree

# godot --headless --path client/godot --script ../verify_motion.gd
# All duel states come from the native engine except one simultaneous entry
# made by duplicating a public unit. Save/restore uses an isolated test slot.
const Match := preload("res://duel.tscn")
const MAT := "105110160:R"
const FLUTE := "303000071:C"
const MEDITATION := "204000091:SR"
var slot := "user://qa-motion-%d-%d" % [OS.get_process_id(), Time.get_ticks_usec()]
var game
var board
var checks := 0
var failures := 0
var commands := 0

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, label: String) -> void:
	checks += 1
	if not ok:
		failures += 1
		printerr("FAIL ", label)

func _start(printing: String) -> void:
	var cards: Array = game.full.starter.duplicate()
	cards[0] = printing
	var request := {"op":"start", "deck":cards, "practice":printing, "opponent":game.full.starter,
		"seed":20261213, "order":"second", "auto":true}
	game.full._enter(request, game.full._request(request))
	_check(game.state.get("step") == "mulligan" and not board.flights, "fresh "+printing)

func _act(ids: Array) -> void:
	if failures:
		return
	var revision := int(game.state.revision)
	await game._submit(ids)
	commands += 1
	_check(not game.save_error and not game.state.error and int(game.state.revision) > revision,
		"submit %s at %s %d" % [str(ids), game.state.practice, revision])

func _feature(printing: String, kind: String, zone: String):
	var heroes: Array = board.flights.filter(func(f): return f.hero)
	_check(heroes.size() == 1, "single eclipse "+printing+" "+kind)
	if heroes.size() != 1:
		return null
	var flight = heroes[0]
	_check(flight.change.card.uniqueId == printing and flight.change.kind == kind and flight.change.target.zone == zone,
		"correct effect "+printing+" "+kind+" to "+zone)
	_check(flight.backlight != null and flight.marked, "marked halo")
	for child in flight.get_children():
		if child is Control:
			_check(child.mouse_filter == Control.MOUSE_FILTER_IGNORE, "decoration passes input")
	_check(flight.get_node("Proxy").focus_mode == Control.FOCUS_NONE, "proxy cannot steal focus")
	return flight

func _story() -> void:
	_start(MEDITATION)
	await _act([])
	_check(board.flights.size() == 1, "opponent's ordinary unit")
	if board.flights.size() == 1:
		var normal = board.flights[0]
		_check(not normal.hero and not normal.marked and normal.change.kind == "enter", "ordinary flight")
		_check(normal.change.source.zone == "unknown" and normal.change.target.owner == 1, "hidden origin")
		var tile: Button = normal.tile
		normal._process(normal.duration + normal.delay + .1)
		_check(tile.modulate.a == 1 and not normal.visible, "normal completion restores tile")
	# Use the same integer selection emitted by the live button, even
	# though JSON projections represent card and command IDs as floats.
	var story: Button = board._visible_cards().get(1)
	_check(is_instance_valid(story), "story in hand")
	if not story:
		return
	story.pressed.emit()
	_check(board.selected.has(1) and is_instance_valid(board.primary) and not board.primary.disabled, "story selectable")
	if failures:
		return
	board.primary.pressed.emit()
	commands += 1
	while game.thinking:
		await process_frame
	_check(game.state.step == "query" and game.played_id == 1, "remember play across target query")
	await _act([8])
	_feature(MEDITATION, "cast", "grave")
	_check(game.played_id == 0, "remembered action consumed")
	await game._submit([999999])
	_check(not str(game.state.error).is_empty() and not board.flights and game.played_id == 0, "invalid command cancels the previous effect")

func _unit() -> void:
	_start(MAT)
	for ids in [[],[3],[],[4],[3],[2],[4],[12],[2],[1]]:
		await _act(ids)
	var before: Dictionary = game.state
	await _act([12])
	var after: Dictionary = game.state
	var flight = _feature(MAT, "enter", "unit")
	if not flight:
		return
	var tile: Button = flight.tile
	_check(tile.visible and not tile.disabled and tile.modulate.a == 0, "live button remains enabled")
	_check(flight.change.source.zone == "hand" and flight.target == tile.get_global_rect().get_center(), "actual landing")
	flight._process(.46)
	_check(flight.portrait != null and flight.portrait.modulate.a > 0, "full face at peak")
	tile.pressed.emit()
	_check(board.focus.get("uniqueId") == MAT and not board.flights and tile.modulate.a == 1, "inspect during flight")
	board.present(after, after, false)
	_check(not board.flights, "same revision")
	# Two simultaneous physical copies share one featured animation.
	var batch := after.duplicate(true)
	var copy: Dictionary = batch.players[0].units.back().duplicate()
	copy.id = 999
	copy.cardId = 999
	batch.players[0].units.append(copy)
	board.present(before, {}, false)
	board.present(batch, before, false)
	_feature(MAT, "enter", "unit")
	_check(board.flights.filter(func(f): return f.marked).size() == 2, "both copies animated")
	var old_tiles: Array = board.flights.map(func(f): return f.tile)
	# A checkpoint restore can arrive during the first animation frame.
	game.full.restore()
	_check(game.state == after and not board.flights, "restore without replay")
	_check(old_tiles.all(func(t): return t.modulate.a == 1), "interrupted batch restores tiles")
	await _act([1005])
	await _act([1])
	_feature(MAT, "leave", "grave")
	board.hide()
	_check(not board.flights, "leaving the board cancels motion")

func _item() -> void:
	_start(FLUTE)
	for ids in [[],[3],[],[4],[3],[1]]:
		await _act(ids)
	var before: Dictionary = game.state
	await _act([4])
	_feature(FLUTE, "enter", "item")
	game._page("motion")
	_check(game.quiet and not board.flights, "motion preference stops effects")
	board.present(game.state, before, game.quiet)
	_check(not board.flights, "reduced motion suppresses eclipse")

func _run() -> void:
	game = Match.instantiate()
	game.slot = slot
	root.add_child(game)
	board = game.board
	game.full.problem.connect(func(msg): _check(false,msg))
	game._open_full()
	if not failures:
		await _story()
	if not failures:
		await _unit()
	if not failures:
		await _item()
	for path in [game.checkpoint("full"), slot+".json"]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
	print("duel_motion checks=", checks, " submissions=", commands, " failures=", failures)
	quit(1 if failures else 0)
