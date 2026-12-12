extends SceneTree

# Run only from the source project. This test is excluded from both packages.
var capture := "--capture" in OS.get_cmdline_user_args()
var failed := false

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, reason: String) -> void:
	if not ok:
		printerr("FAIL: ", reason)
		failed = true

func _image(name: String) -> void:
	if not capture:
		return
	await create_timer(0.6).timeout
	await RenderingServer.frame_post_draw
	var path := ProjectSettings.globalize_path("res://../../build/p1-godot/" + name + ".png")
	_check(root.get_texture().get_image().save_png(path) == OK, "saving " + name)

func _run() -> void:
	if not ClassDB.class_exists("OverheatSession"):
		printerr("OverheatSession not found")
		quit(1)
		return
	var board = load("res://table.tscn").instantiate()
	root.add_child(board)
	await process_frame
	for mode in ["mulligan", "ambush", "ambush-counter", "celia", "apprentice"]:
		board._start(mode)
		_check(board.state.scenario == mode, "load " + mode)
		for turn in range(9):
			if board.state.done:
				break
			var before: String = board.session.view()
			if board.state.step == "item":
				_check(board.tiles.size() == 3, "inspect all three cards")
			var count := int(board.state.max)
			if mode == "mulligan":
				count = 2
			for tile in board.tiles:
				if tile.selectable and count > 0:
					tile.pressed.emit()
					count -= 1
			_check(not board.submit.disabled, "accept choices in " + mode)
			if turn == 0 or board.state.step in ["item", "buff"]:
				await _image(mode + "-" + str(board.state.step))
			board.submit.pressed.emit()
			_check(board.state.error == "", "action " + mode)
			if turn == 0:
				var after: String = board.session.view()
				board._undo()
				_check(before == board.session.view(), "undo " + mode)
				_check(board.session.restore(board.session.save()), "restore " + mode)
				for n in range(2 if mode == "mulligan" else int(board.state.max)):
					board.tiles[n].pressed.emit()
				board.submit.pressed.emit()
				_check(after == board.session.view(), "replay " + mode)
			await process_frame
		_check(board.state.done, "finish " + mode)
		if mode == "mulligan":
			_check(board.tiles.size() == 4 and not board.tiles[0].selectable, "mulligan result")
		print("GDExtension ", mode, " revision=", board.state.revision, " step=", board.state.step)
	quit(1 if failed else 0)
