extends SceneTree

# Exercise the exported chapter data and native rules through Godot controls.
# This test does not contact the login service or read a player's save.
const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Panels := preload("res://duel_panels.gd")
const Arena := preload("res://duel_arena.gd")
const Tutorial := preload("res://tutorial_controller.gd")
var board := Board.new()
var panels := Panels.new()
var tutorial := Tutorial.new()
var checks := 0
var failures := 0
var submitted := 0
var changes := 0
var captures := ""
var test_paths: Array[String] = []

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, message: String) -> bool:
	checks += 1
	if not ok:
		failures += 1
		printerr("FAIL tutorial ", tutorial.chapter, "/", tutorial.index, " ", message)
	return ok

func _capture(label: String) -> void:
	if not captures:
		return
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(image.save_png(captures.path_join("tutorial-" + label + ".png")) == OK,"capture " + label)

func _pointer(at: Vector2, down: bool) -> void:
	var e := InputEventMouseButton.new()
	e.position = root.get_final_transform() * at
	e.global_position = e.position
	e.button_index = MOUSE_BUTTON_LEFT
	e.pressed = down
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
	root.push_input(e,false)
	await process_frame

func _click(at: Vector2) -> void:
	await _pointer(at,true)
	await _pointer(at,false)

func _hold_card(at: Vector2) -> void:
	var before := submitted
	var index := tutorial.index
	var touch := InputEventScreenTouch.new()
	touch.pressed = true
	touch.position = at
	board.track_touch(touch,false)
	# Android also emulates a mouse press/release during a touch.
	await _pointer(at,true)
	await create_timer(.55).timeout
	touch.pressed = false
	board.track_touch(touch,panels.visible)
	await _pointer(at,false)
	_check(panels.visible and tutorial._reading,"hold opens details")
	tutorial.back()
	await process_frame
	_check(not panels.visible and not board.selected and not board.action_popup,"release never selects or plays")
	_check(submitted == before and tutorial.index == index and tutorial.ui.visible,"hold preserves step")

func _button(key: String) -> void:
	var node := tutorial.ui.find_child(key,true,false) as Button
	if _check(node != null and node.is_visible_in_tree() and not node.disabled,"button " + key):
		await _click(node.get_global_rect().get_center())

func _settle() -> void:
	for i in 400:
		if not tutorial._pending:
			break
		if board.cinema.active:
			_check(not tutorial.ui.visible,"no instruction over the animation")
			board.cinema.skip()
		await process_frame
	await process_frame
	_check(not tutorial._pending and tutorial._mode != "problem","local command completed")

func _highlight(box: Rect2) -> void:
	_check(box.has_area() and UI.SCREEN.encloses(box),"visible target " + str(box))
	_check(tutorial.ui._target == box,"spotlight tracks the active target")
	if _check(is_instance_valid(tutorial.ui._hint),"instruction shown"):
		_check(not tutorial.ui._hint.get_global_rect().intersects(box),"instruction clear of target")

func _act(kind: String, submit := true) -> void:
	if not _check(board._tutorial_kind == kind,"expected " + kind + ", got " + board._tutorial_kind):
		return
	var start := submitted
	var box := board.tutorial_rect()
	_highlight(box)
	await _click(box.get_center())
	if kind in ["play","attack","activate","defend"]:
		if not _check(is_instance_valid(board.action_popup),"card menu open"):
			return
		_check(board.action_popup.first.get_meta("kind") == kind,"specific action")
		_check(board.action_popup.get_child_count() == 2,"only this action and inspection")
		_highlight(board.tutorial_rect())
		await _click(board.tutorial_rect().get_center())
	if submit:
		_check(submitted == start + 1,"exactly one command for " + kind)
		await _settle()
	else:
		_check(submitted == start,"no premature command for " + kind)

func _finish(chapter: int) -> void:
	await _button("Next")
	_check(tutorial._mode == "complete" and chapter in tutorial.completed,"completed chapter %d" % chapter)
	await _capture("%02d-complete" % chapter)
	await _button("Exit")
	_check(tutorial._mode == "catalog" and not board.visible,"returned to catalog")

func _interrupted() -> void:
	# All chapters must be available before any progress has been recorded.
	for n in 7:
		var node := tutorial.ui.find_child("Chapter%d" % (n+1),true,false) as Button
		_check(node != null and not node.disabled,"chapter %d open" % (n+1))
	await _button("Chapter6")
	await _act("confirm")
	_check(board.state.players[0].grave_count == 2,"buried both cards")
	await _click(tutorial.ui._target.get_center())
	if _check(board.drawer != null and not tutorial.ui.visible,"drawer stays clear of the instruction"):
		await _click(board.drawer_tiles[0].get_global_rect().get_center())
		_check(panels.visible,"drawer inspection")
		tutorial.back()
		_check(board.drawer != null and not panels.visible and not tutorial.ui.visible,"back to drawer")
		tutorial.back()
		await process_frame
		_check(tutorial.index == 1 and tutorial.ui.visible and not board.drawer,"back to instruction")
	await _button("Pause")
	_check(tutorial._mode == "pause","paused")
	await _capture("pause")
	await _button("Exit")
	await _button("Chapter6")
	_check(tutorial.index == 0 and board.state.players[0].front.size() == 2,"reopen at chapter start")
	_check(tutorial.completed.is_empty(),"unfinished lesson not saved")
	tutorial.back()
	await process_frame
	await _button("Restart")
	_check(tutorial.index == 0 and tutorial.chapter == 6,"restart in place")
	tutorial.catalog()
	await process_frame

func _introduction() -> void:
	await _button("Continue")
	_check(tutorial.chapter == 1,"first recommendation")
	_check(board.inspect_at(Vector2(358,558)),"inspect a different card")
	_check(panels.visible and tutorial.index == 0,"unrelated detail does not advance")
	tutorial.back()
	await process_frame
	await _act("inspect",false)
	for field in ["name","type","color","cost","stats","effect"]:
		_check(panels.visible and tutorial._step.get("field") == field,"reading " + field)
		_highlight(panels.tutorial_rect(field))
		if field == "type":
			tutorial.back()
			await process_frame
			await _act("inspect",false)
			_check(tutorial._step.get("field") == field,"resume same field")
		if field == "color":
			await _capture("01-card")
		if field != "effect":
			await _button("Next")
	await _finish(1)

func _payment() -> void:
	await _button("Continue")
	_check(tutorial.chapter == 2,"next recommendation")
	await _hold_card(board.tutorial_rect().get_center())
	var before := submitted
	board._direct(1005)
	await _click(Vector2(358,558))
	_check(submitted == before and not board.action_popup,"wrong card and end-turn rejected")
	await _act("play")
	if not _check(board.state.step == "payment","opened payment"):
		return
	before = submitted
	_check(board.primary.disabled,"no early confirmation")
	board.choices.confirm()
	board.choices.pick(1006)
	_check(submitted == before and not board.selected,"no payment shortcut or cancellation")
	var prior_changes := changes
	await _act("tap",false)
	_check(changes == prior_changes+1 and board.selected.size() == 1,"one selection update")
	_check(board.inspect_at(Vector2(358,558)) and panels.visible,"inspect selected unit")
	tutorial.back()
	await process_frame
	_check(board.selected.size() == 1 and not board.back(),"return preserves selected unit")
	await _capture("02-payment")
	await _act("confirm")
	_check(board.state.players[0].front.size() == 1,"one point paid by erosion")
	await _finish(2)

func _effect() -> void:
	await _button("Chapter3")
	await _act("activate")
	if not _check(board.state.step == "query","opened target tray"):
		return
	await _hold_card(board.tutorial_rect().get_center())
	var before := submitted
	for tile in board.choices.option_tiles:
		if tile.get_global_rect() != board.tutorial_rect():
			await _click(tile.get_global_rect().get_center())
	await _click(Vector2(358,558))
	_check(not board.selected and submitted == before,"wrong target blocked in tray and on board")
	await _capture("03-target")
	await _act("target")
	_check(board.state.players[0].units[1].power == 3000,"ability resolved")
	await _finish(3)

func _combat() -> void:
	await _button("Chapter4")
	await _act("battle")
	await _act("attack")
	await _act("pass")
	await _act("end")
	_check(board.state.step == "defense" and board.primary.disabled,"must defend")
	await _capture("04-defense")
	await _act("defend")
	await _act("pass")
	await _finish(4)
	await _button("Chapter5")
	await _act("battle")
	await _act("attack")
	_check(board.state.players[1].goddess,"first hit transforms")
	await _capture("05-goddess")
	await _button("Next")
	await _act("battle")
	await _act("attack")
	_check(board.state.players[1].grave_count == 2,"second hit doubled")
	await _finish(5)

func _erosion() -> void:
	await _button("Chapter6")
	await _click(board.choices.option_tiles[0].get_global_rect().get_center())
	_check(not board.selected,"first action must bury everything")
	await _act("confirm")
	await _button("Next")
	await _act("recover",false)
	_check(board.selected.size() == 1,"recovery waits for confirmation")
	await _capture("06-recover")
	await _act("confirm")
	_check(board.state.players[0].grave_count == 1 and board.state.players[0].back_count == 1,"recovery cost")
	await _finish(6)

func _victory() -> void:
	await _button("Chapter7")
	await _capture("07-deck")
	await _button("Next")
	await _act("battle")
	await _act("attack")
	_check(board.state.done and board.state.winner == 0 and board.state.reason == "DECK_OUT_BATTLE_DAMAGE","victory reason")
	await _finish(7)
	await _capture("all-complete")
	_check(tutorial.completed.size() == 7 and not tutorial.ui.find_child("Continue",true,false),"all complete")

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="):
			captures = arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(captures)
	UI.fonts()
	var arena := Arena.new()
	root.add_child(arena)
	arena.set_lobby(false)
	var hud := CanvasLayer.new()
	root.add_child(hud)
	hud.add_child(board)
	hud.add_child(panels)
	root.add_child(tutorial)
	board.cinema.audio.muted = true
	board.inspect.connect(tutorial.inspect)
	board.command.connect(func(_ids): submitted += 1)
	board.command.connect(tutorial.submit)
	board.tutorial_changed.connect(func(): changes += 1)
	board.cinema.finished.connect(tutorial.after_cinema)
	tutorial.setup(hud,board,panels)
	var user := "tutorial-qa-" + Crypto.new().generate_random_bytes(16).hex_encode()
	for uid in [user,user+"-second"]:
		var path := "user://tutorial-" + str(uid).sha256_text() + ".cfg"
		if not _check(not FileAccess.file_exists(path),"isolated progress file"):
			quit(1)
			return
		test_paths.append(path)
	tutorial.open(user)
	await process_frame
	await _capture("catalog")
	for test in [_interrupted,_introduction,_payment,_effect,_combat,_erosion,_victory]:
		if failures:
			break
		await test.call()
	if not failures:
		tutorial.close()
		tutorial.open(user+"-second")
		_check(tutorial.completed.is_empty(),"different account starts fresh")
		tutorial.close()
		tutorial.open(user)
		_check(tutorial.completed.size() == 7,"saved per account")
		tutorial.start(2)
		await process_frame
		await _act("play")
		await _act("tap",false)
		await _act("confirm")
		await _finish(2)
		_check(tutorial.completed.size() == 7,"repeating a chapter counts once")
		tutorial.start(2)
		var ordinary := board.state.duplicate(true)
		tutorial.leave()
		board.show()
		board.present(ordinary,{},true)
		await process_frame
		_check(board.strategy_controls.visible and board.status.visible and not tutorial.ui.visible,"ordinary controls restored")
		var before := submitted
		board._direct(1005)
		_check(submitted == before + 1 and board.tutorial_rect() == Rect2(),"no tutorial command guard")
	tutorial.close()
	for path in test_paths:
		if FileAccess.file_exists(path):
			_check(DirAccess.remove_absolute(path) == OK,"cleanup test record")
	await process_frame
	print("TUTORIAL checks=",checks," failures=",failures)
	quit(1 if failures else 0)
