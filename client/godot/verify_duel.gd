extends SceneTree

# Source-only integration test. Use its own save slot in the isolated editor profile.
const Match := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
# Pinned by the Web v1 encoder using the 650-printing catalog and the
# original 50 refs for each preset. Never source expected codes from the DLL.
const SHARES := {
	"offline": "GihIjIjYAl8uKH2gEywlFmGYAA",
	"offline-plain": "GihIjIjYcLKwMxOhiHxBP3KZnuhUhJtbTMh8",
	"offline-resonance": "GihIjIjYIbNV_aYMVz8mHJLFwSjDyA"
}
var copies_to_memory: Array[String] = []
var capture := "--capture" in OS.get_cmdline_user_args()
var images := {}
var failed := false
var game
var slot := "user://qa-p3-%d" % OS.get_process_id()
var phases := {}
var reached := {}
var saved := {}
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
	var path := ProjectSettings.globalize_path("res://../../reports/P3-client/verification/")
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
	game.panels.write_clipboard = _mock_copy
	root.add_child(game)
	await process_frame

func _mock_copy(code: String) -> bool:
	copies_to_memory.append(code)
	return true

func _share(key: String) -> void:
	var expected: String = SHARES[key]
	var before := copies_to_memory.size()
	_press(game.panels, "复制分享码")
	_check(copies_to_memory.size() == before + 1 and copies_to_memory.back() == expected, "Web v1 share " + key)
	var visible := false
	var confirmed := false
	for child in game.panels.get_children():
		if child is Label and child.is_visible_in_tree():
			if child.text == expected:
				visible = child.get_line_count() == 1 and child.get_visible_line_count() == 1
			if child.text.begins_with("已复制"):
				confirmed = true
	_check(visible and confirmed, "share code and copy feedback " + key)
	_labels(game.panels)

func _restart() -> void:
	var original: String = game.session.view()
	var expected_deck: String = game.deck
	var expected_order: String = game.order
	_check(FileAccess.file_exists(game.checkpoint(game.deck)), "checkpoint written")
	game.queue_free()
	await process_frame
	await _open()
	_check(game.deck == expected_deck and game.order == expected_order, "saved choice and order")
	_check(original == game.session.view(), "exact restore after reloading scene")
	_press(game.home, "继续对局")

func _labels(parent: Node) -> void:
	for child in parent.get_children():
		if not child is Control or not child.is_visible_in_tree():
			continue
		if child is Label and child.text:
			_check(child.get_visible_line_count() >= child.get_line_count(), "clipped text " + child.text)
		elif child.get_child_count():
			_labels(child)

func _catalog(key: String, total: int) -> void:
	_press(game.home, game.DECKS[key].title)
	await process_frame
	_labels(game.home)
	_check(game.deck == key and game.catalog.size() == total, "deck " + key)
	for ref in game.DECKS[key].cover:
		_check(UI.art(ref) != null, "home art " + ref)
	if key == "offline-resonance":
		await _shot("resonance-home")
	_press(game.home, "查看牌表   /   50 张")
	var copies := 0
	var seen := {}
	for page in range(ceili(total / 6.0)):
		await process_frame
		_labels(game.panels)
		if page == 0:
			await _shot(key + "-catalog")
			_share(key)
			await _shot(key + "-share")
		var first: Button
		for entry in game.panels.get_children():
			if entry is Button and entry.is_visible_in_tree() and entry.has_meta("face"):
				var ref: String = entry.get_meta("face")
				_check(UI.art(ref) != null and not seen.has(ref), "catalog art " + ref)
				seen[ref] = true
				if not first:
					first = entry
		_check(is_instance_valid(first), "catalog page")
		if not first:
			return
		first.pressed.emit()
		button_count += 1
		_labels(game.panels)
		if key == "offline-resonance" and not page:
			await _shot("resonance-info")
		_press(game.panels, "返回")
		if page == 1:
			_share(key)
		if seen.size() < total:
			_press(game.panels, "下一页")
	for card in game.catalog:
		_check(seen.has(card.ref) and int(card.copies)>0, "catalog missing " + card.ref)
		copies += int(card.copies)
	_check(copies == 50 and seen.size() == total, "deck size")
	_press(game.panels, "上一页")
	_press(game.panels, "关闭")

func _isolate() -> void:
	for key in game.DECKS:
		_press(game.home, game.DECKS[key].title)
		_press(game.home, "我方后手")
		game._new_game(11)
		_check(game.state.scenario == key, "preset starts " + key)
		saved[key] = game.session.view()
		_press(game.board, "菜单")
		_press(game.panels, "本局牌表")
		_share(key)
		_press(game.panels, "返回")
		_press(game.panels, "保存并返回首页")
		await process_frame
	await _restart()
	for key in ["offline-resonance", "offline-plain", "offline"]:
		if key != game.deck:
			_press(game.home, game.DECKS[key].title)
			_press(game.home, "继续对局")
		_check(game.session.view() == saved[key], "independent checkpoint " + key)
		_press(game.board, "菜单")
		_press(game.panels, "认输")
		_press(game.panels, "确认认输")
		_check(not FileAccess.file_exists(game.checkpoint(key)), "clear selected checkpoint")
		_press(game.panels, "再来一局")
		_check(game.state.scenario == key and int(game.state.active) == 1, "same deck and order")
		_press(game.board, "菜单")
		_press(game.panels, "认输")
		_press(game.panels, "确认认输")
		_press(game.panels, "返回首页")
		await process_frame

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

func _confirm(id := 0) -> void:
	if id:
		_click_card(id)
	_check(is_instance_valid(game.board.primary) and not game.board.primary.disabled, "resonance prompt")
	if not failed:
		button_count += 1
		game.board.primary.pressed.emit()
		await process_frame
		_check(not game.state.error and not game.save_error, "confirm #%d" % id)

func _resonance() -> void:
	# Seed 1884 opens [6, 15, 8, 5], then draws 4. Three copies of the same
	# organist must reach distinct zones via payment, exile and echo discard.
	_press(game.home, "银乐共鸣")
	_press(game.home, "我方先手")
	game._new_game(1884)
	await _confirm()
	await _confirm(6)
	await _confirm(5)
	_click_card(6)
	_check(game.board.primary.text == "发动能力", "activate field card")
	await _shot("activate")
	await _confirm()
	_check(game.state.step == "effect" and game.state.options[0].zone == "grave", "grave selection")
	_press(game.board.actions, "取消发动")
	await _confirm(6)
	await _restart()
	_click_card(5)
	await _shot("effect")
	await _confirm()
	_check(game.state.step == "echo", "optional draw")
	_press(game.board, "放逐 1")
	await _shot("exile")
	_press(game.panels, "关闭")
	await _restart()
	await _shot("echo")
	_press(game.board.actions, "抽 1 弃 1")
	await process_frame
	_check(game.state.step == "echo-discard", "discard choice")
	_click_card(4)
	await _shot("echo-discard")
	await _confirm()
	var me: Dictionary = game.state.players[0]
	_check(me.units[0].id == 6 and me.exile[0].id == 5 and me.grave[0].id == 4, "distinct organists")
	await _confirm(8)
	await _confirm()
	await _confirm(8)
	_check(game.state.step == "effect" and game.state.options.is_empty(), "target-free ability")
	var before: Array = game.state.players
	await _shot("hawk")
	await _confirm()
	for i in range(2):
		_check(before[i].deck_count - 1 == game.state.players[i].deck_count, "hawk mill")
	_press(game.board, "菜单")
	_press(game.panels, "认输")
	_press(game.panels, "确认认输")
	_press(game.panels, "返回首页")
	print("RESONANCE payment, exile, echo, discard, two restores and hawk")

func _move() -> void:
	var data: Dictionary = game.state
	_labels(game.board)
	_check(data.players[1].hand.is_empty(), "hidden opponent hand")
	for who in data.players:
		for card in who.hand + who.units + who.front + who.grave + who.get("exile", []):
			_check(UI.art(card.ref) != null, "missing card image " + str(card.ref))
	phases[data.phase] = true
	reached[data.step] = true
	if data.step in ["echo", "echo-discard", "effect"]:
		await _shot(data.step)
	var action: Array = data.suggested
	for op in data.buttons:
		if action.size() == 1 and int(action[0]) == int(op.id):
			_press(game.board.actions, str(op.label))
			return
	for id in action:
		_click_card(int(id))
		if data.step == "main" and game.board.legal[int(id)] == "unit":
			_check(game.board.primary.text == "发动能力", "unit activation")
			await _shot("activate")
	if data.step in ["payment","attack","defense","erosion","counter"] or (data.step == "main" and data.turn >= 3):
		await _shot(data.step)
	_check(is_instance_valid(game.board.primary) and not game.board.primary.disabled, "confirm " + str(data.step))
	if not failed:
		game.board.primary.pressed.emit()
		button_count += 1

func _game(key: String, order: String, seed_value: int) -> void:
	_press(game.home, game.DECKS[key].title)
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
	_check(game.state.done and not FileAccess.file_exists(game.checkpoint(key)), "finish without stale checkpoint")
	if failed:
		return
	await _shot("outcome")
	_press(game.panels, "行动记录")
	await _shot("history")
	_press(game.panels, "返回")
	_press(game.panels, "返回首页")
	print("OFFLINE ", key, " ", order, " seed=", seed_value, " revision=", game.state.revision, " turn=", game.state.turn,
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
	await _catalog("offline", 13)
	await _catalog("offline-plain", 20)
	await _catalog("offline-resonance", 15)
	print("SHARE Web v1 codes verified with in-memory clipboard for ", SHARES.keys())
	if not failed:
		await _isolate()
	if not failed:
		await _resonance()
	for key in game.DECKS:
		if not failed:
			await _game(key, "first", 7)
		if not failed:
			await _game(key, "second", 39)
	if not failed:
		_press(game.home, "开始对局")
		_press(game.board, "墓地 0")
		_press(game.panels, "关闭")
		_press(game.board, "放逐 0")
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
	for path in [game.checkpoint("offline"), game.checkpoint("offline-plain"), game.checkpoint("offline-resonance"), slot+".json"]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
	print("OFFLINE UI ", "failed" if failed else "passed", " clicks=", button_count, " phases=", phases.keys())
	quit(1 if failed else 0)
