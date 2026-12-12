extends SceneTree

# Source-only integration test. Use its own save slot in the isolated editor profile.
const Match := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
var capture := "--capture" in OS.get_cmdline_user_args()
var images := {}
var failed := false
var game
var slot := "user://qa-p2-%d.save" % OS.get_process_id()
var phases := {}
var button_count := 0

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, detail: String) -> void:
	if not ok:
		printerr("FAIL: ", detail)
		failed = true

func _shot(label: String) -> void:
	if not capture or images.has(label):
		return
	await create_timer(.38).timeout
	await RenderingServer.frame_post_draw
	var path := ProjectSettings.globalize_path("res://../../reports/P2/verification/")
	DirAccess.make_dir_recursive_absolute(path)
	_check(root.get_texture().get_image().save_png(path + label + ".png") == OK, "saving " + label)
	images[label] = true

func _press(parent: Node, words: String) -> void:
	for item in parent.get_children():
		if item is Button and item.is_visible_in_tree() and item.text == words and not item.disabled:
			item.pressed.emit()
			button_count += 1
			return
	_check(false, "button missing: " + words)

func _open() -> void:
	game = Match.instantiate()
	game.slot = slot
	root.add_child(game)
	await process_frame

func _restart() -> void:
	var original: String = game.session.view()
	_check(FileAccess.file_exists(slot), "checkpoint written")
	game.queue_free()
	await process_frame
	await _open()
	_check(original == game.session.view(), "exact restore after reloading scene")
	_press(game.home, "继续对局")

func _click_card(id: int) -> void:
	var board = game.board
	for page in range(maxi(1, ceili(board.row_cards.size() / 7.0))):
		if page != board.page:
			board._show_page(page)
		for tile in board.pieces:
			if int(tile.card.id) == id and tile.is_visible_in_tree() and tile.legal:
				tile.pressed.emit()
				button_count += 1
				_check(id in board.selected, "selection of #%d" % id)
				return
	_check(false, "unavailable candidate #%d" % id)

func _move() -> void:
	var data: Dictionary = game.state
	for child in game.board.get_children() + game.board.actions.get_children():
		if child is Label and child.is_visible_in_tree() and child.text:
			_check(child.get_visible_line_count() >= child.get_line_count(), "clipped text " + child.text)
	_check(data.players[1].hand.is_empty(), "hidden opponent hand")
	for who in data.players:
		for card in who.hand + who.units + who.front + who.grave:
			_check(UI.art(card.ref) != null, "missing card image " + str(card.ref))
	phases[data.phase] = true
	var action: Array = data.suggested
	for op in data.buttons:
		if action.size() == 1 and int(action[0]) == int(op.id):
			_press(game.board.actions, str(op.label))
			return
	for id in action:
		_click_card(int(id))
	if data.step in ["payment","attack","defense","erosion","counter"] or (data.step == "main" and data.turn >= 3):
		await _shot(data.step)
	_check(is_instance_valid(game.board.primary) and not game.board.primary.disabled, "confirm " + str(data.step))
	if not failed:
		game.board.primary.pressed.emit()
		button_count += 1

func _game(order: String, seed_value: int) -> void:
	_press(game.home, "我方先手" if order == "first" else "我方后手")
	game._new_game(seed_value)
	await process_frame
	_check(game.state.step == "mulligan" and int(game.state.active) == (0 if order == "first" else 1), "start " + order)
	_click_card(int(game.state.options[0].id))
	await _shot("mulligan")
	_press(game.board.actions, "")
	await _shot("inspect")
	game._back()
	_press(game.board, "菜单")
	_press(game.panels, "战术演练")
	await process_frame
	_check(game.training != null and not game.hud.visible, "practice isolates board")
	_press(game.training.hud, "退出演练")
	_check(game.board.selected.size() == 1 and game.hud.visible, "resume without losing selection")
	game.board.primary.pressed.emit()
	await process_frame
	var reloaded := false
	for i in range(300):
		if failed or game.state.done:
			break
		var revision := int(game.state.revision)
		if game.state.step == "payment" and not reloaded:
			await _restart()
			var pending := int(game.state.pending.id)
			_press(game.board.actions, "取消出牌")
			_check(game.state.step == "main", "cancel payment")
			_click_card(pending)
			game.board.primary.pressed.emit()
			_check(game.state.step == "payment", "retry payment")
			await _restart()
			revision = int(game.state.revision)
			reloaded = true
		await _move()
		_check(not game.state.error and game.save_error == "", "step %d %s" % [revision, game.state.error])
		_check(revision + 1 == int(game.state.revision), "revision %d" % revision)
		await process_frame
	_check(reloaded, "payment recovery exercised")
	_check(game.state.done and not FileAccess.file_exists(slot), "finish without stale checkpoint")
	if failed:
		return
	await _shot("outcome")
	_press(game.panels, "行动记录")
	await _shot("history")
	_press(game.panels, "返回")
	_press(game.panels, "返回首页")
	print("OFFLINE ", order, " seed=", seed_value, " revision=", game.state.revision, " turn=", game.state.turn,
		" winner=", game.state.winner, " reason=", game.state.reason)

func _run() -> void:
	UI.fonts("--bundled" in OS.get_cmdline_user_args())
	await _open()
	_check(ResourceLoader.exists("res://art/default_card_bg.jpg"), "deck back")
	var chinese: Font = UI.body if UI.body is FontVariation else UI.body.fallbacks[0]
	_check(chinese.has_char("蚀".unicode_at(0)), "Simplified Chinese fallback")
	await _shot("home")
	_press(game.home, "玩法说明")
	game._back()
	await _game("first", 7)
	if not failed:
		await _game("second", 39)
	if not failed:
		_press(game.home, "开始对局")
		_press(game.board, "墓地  0")
		_press(game.panels, "关闭")
		_press(game.board, "代打一步")
		_press(game.board, "菜单")
		_press(game.panels, "认输")
		_press(game.panels, "继续对局")
		_check(not game.state.done, "cancel surrender")
		_press(game.board, "菜单")
		_press(game.panels, "认输")
		_press(game.panels, "确认认输")
		_check(game.state.done and game.state.winner == 1, "surrender")
		_press(game.panels, "再来一局")
		_check(game.state.step == "mulligan", "rematch")
	if FileAccess.file_exists(slot):
		DirAccess.remove_absolute(slot)
	print("OFFLINE UI ", "failed" if failed else "passed", " clicks=", button_count, " phases=", phases.keys())
	quit(1 if failed else 0)
