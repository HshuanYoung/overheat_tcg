extends SceneTree

# Desktop graphics check, kept outside the exported project. Unlike the
# full-duel checks, this sends button-down/up events through the viewport.
var failed := false
var game
var copied := ""

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, detail: String) -> void:
	if not ok:
		printerr("FAIL: ", detail)
		failed = true

func _click(x: int, y: int) -> void:
	for flag in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = root.get_final_transform() * Vector2(x, y)
		event.global_position = event.position
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = flag
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if flag else 0
		root.push_input(event, false)
		await process_frame

func _run() -> void:
	game = load("res://duel.tscn").instantiate()
	game.slot = "user://qa-pointer-%d" % OS.get_process_id()
	game.panels.write_clipboard = func(code: String) -> bool:
		copied = code
		return true
	game.full.read_clipboard = func(): return copied
	root.add_child(game)
	await create_timer(.28).timeout
	var size := DisplayServer.window_get_size()
	var transform := root.get_final_transform()
	print("Window ", size, " layout ", root.get_visible_rect().size, " transform ", transform)
	_check(size == Vector2i(1600,720), "20:9 window")
	_check(root.get_visible_rect().size.is_equal_approx(Vector2(1600,900)), "16:9 field")
	_check(transform.origin.is_equal_approx(Vector2(160,0)), "centered field")
	var presets := {
		"offline": "GihIjIjYAl8uKH2gEywlFmGYAA",
		"offline-plain": "GihIjIjYcLKwMxOhiHxBP3KZnuhUhJtbTMh8",
		"offline-resonance": "GihIjIjYIbNV_aYMVz8mHJLFwSjDyA",
		"offline-support": "GihIjIjYAl7ZKu5W5YNmv5ZtoA"
	}
	var x := 166
	for key in presets:
		await _click(x,328)
		_check(game.deck == key, "switch preset " + key)
		await _click(1142,772)
		_check(game.panels.visible, "open catalog")
		await _click(1395,805)
		_check(copied == presets[key], "copy share code to memory " + key)
		x += 145
		if key != "offline-support":
			await _click(1440,89)
	print("SHARE checked 4 presets through the viewport with an in-memory clipboard")
	await _click(646,802)
	await _click(324,220)
	_check(game.panels.on_back.is_valid(), "card detail")
	await _click(1295,96)
	_check(game.panels.visible and not game.panels.on_back.is_valid(), "back to catalog")
	await _click(1440,89)
	_check(not game.panels.visible, "close catalog")
	await _click(511,470)
	_check(game.order == "second", "select second")
	await _click(381,601)
	_check(game.state.get("step") == "mulligan", "new game")
	if not failed:
		await _click(445,749)
		_check(game.board.selected.size() == 1, "select one card")
		await _click(1402,825)
		_check(game.state.step != "mulligan", "submit")
		await _click(83,35)
		_check(game.panels.visible, "menu")
		await _click(789,245)
		_check(not game.panels.visible, "continue")
		await _click(83,35)
		await _click(803,635)
		_check(game.home.visible,"back to home")
		var preset_view: String = game.session.view()
		await _click(386,794)
		_check(game.full.visible and game.full.cards.size()==657,"open full library")
		await _click(609,833)
		_check(game.full.page==1,"page through library")
		await _click(1320,700)
		_check(game.panels.visible,"open printing")
		await _click(1295,96)
		await _click(706,39)
		await _click(845,137)
		_check(game.full.imported.size()==50 and game.full.code==copied, "import last copied preset")
		await _click(1330,822)
		_check(game.playing_full and game.state.step=="mulligan","start shared deck")
		await _click(1402,825)
		while game.thinking:
			await process_frame
		_check(game.state.step!="mulligan" and not game.state.error,"confirm opening")
		await _click(83,35)
		await _click(803,635)
		_check(game.home.visible and game.session.view()==preset_view,"preset unchanged after full game")
		await _click(386,794)
		await _click(925,39)
		_check(game.playing_full and game.state.step!="mulligan","resume shared deck")
		print("FULL POINTER library, inspect, import, start, resume and legacy save")
	for path in [game.checkpoint(game.deck),game.checkpoint("full"),game.slot+".json"]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
	print("POINTER ", "failed" if failed else "passed")
	quit(1 if failed else 0)
