extends SceneTree

# Run against the actual extension. Never read or mutate the system clipboard
# or use any of the player's save slots.
const Match := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
const CODE := "GihIjIjYcLKwMxOhiHxBP3KZnuhUhJtbTMh8"
var slot := "user://qa-full-%d" % OS.get_process_id()
var game
var full
var failed := false
var capture := "--capture" in OS.get_cmdline_user_args()
var phases := {}
var steps := 0

func _initialize() -> void:
	call_deferred("_run")

func check(ok: bool, text: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL: ",text)

func _shot(label: String) -> void:
	if not capture:
		return
	await create_timer(.35).timeout
	await RenderingServer.frame_post_draw
	var path := ProjectSettings.globalize_path("res://../../reports/P4-motion/verification/")
	DirAccess.make_dir_recursive_absolute(path)
	check(root.get_texture().get_image().save_png(path+"full-"+label+".png")==OK, "save "+label)

func _press(node: Node, label: String) -> void:
	for child in node.get_children():
		if child is Button and (child.text == label or child.get_meta("label","") == label or child.tooltip_text == label) and child.is_visible_in_tree() and not child.disabled:
			child.pressed.emit()
			return
	check(false,"button "+label)

func _select(id: int) -> void:
	var board = game.board
	var width := 5 if board.options_row else 7
	for index in range(maxi(1, ceili(board.row_cards.size() / float(width)))):
		if board.page != index:
			board._show_page(index)
		for tile in board.option_tiles:
			if tile.get_meta("choice_id") == id:
				tile.pressed.emit()
				return
		for tile in board.pieces:
			if tile.legal and int(tile.card.id) == id:
				tile.pressed.emit()
				return
	check(false,"unreachable option #%d in %s" % [id,game.state.step])

func _wait() -> void:
	while game.thinking:
		await process_frame
	await process_frame
	check(not game.save_error and not game.state.error,"save or action "+game.save_error+str(game.state.error))
	check(not game.state.players[1].hand,"opponent hand hidden")

func _act(ids: Array, label := "") -> void:
	if failed:
		return
	var s: Dictionary = game.state
	phases[s.step] = true
	var direct := false
	for op in s.buttons:
		if ids.size() == 1 and int(op.id) == int(ids[0]):
			_press(game.board.actions,op.label)
			direct = true
			break
	if not direct:
		for id in ids:
			_select(int(id))
		check(game.board.selected.size()==ids.size(),"number selected")
		if label:
			await _shot(label)
		check(is_instance_valid(game.board.primary) and not game.board.primary.disabled,"submit "+s.step)
		if failed:
			return
		game.board.primary.pressed.emit()
	await _wait()
	check(int(game.state.revision) > int(s.revision),"advance "+s.step)
	steps += 1

func _open() -> void:
	game=Match.instantiate()
	game.slot=slot
	game.full.read_clipboard = func(): return CODE
	game.panels.write_clipboard = func(_text): return true
	root.add_child(game)
	await process_frame
	full = game.full
	full.problem.connect(func(msg): check(false,"unexpected problem "+msg))
	game._open_full()
	check(full.visible and full.cards.size() == 657,"catalog")
	await process_frame

func _restore() -> void:
	var before: Dictionary = game.state
	check(FileAccess.file_exists(full.checkpoint),"checkpoint")
	game.queue_free()
	await process_frame
	await _open()
	_press(full,"继续上局")
	await process_frame
	check(game.state==before,"restore identical view in "+before.step)

func _type(input: String) -> void:
	full.field.text=input
	full.field.text_changed.emit(input)

func _catalog() -> void:
	await _shot("library")
	_press(full.grid,"下一页")
	check(full.page==1,"page forward")
	_press(full.grid,"上一页")
	_press(full,"道具")
	_press(full,"蓝色")
	check(full.filtered.size() > 0 and full.filtered.all(func(c): return c.type=="ITEM" and c.color=="BLUE"),"filters")
	_press(full,"全部颜色")
	_press(full,"全部")
	_type("102050090")
	check(full.filtered.size()==4,"SR and OHR with adjusted entries")
	full._choose(full.filtered[1])
	check(full.preview.uniqueId.ends_with(":adjusted"),"adjusted face")
	await _shot("adjusted")
	_press(full.detail,"查看完整牌面")
	check(game.panels.visible,"card inspector")
	game._back()
	var seen := {}
	for card in full.cards.values():
		var ref: String = card.uniqueId
		var refs: Array = full._practice_deck(card)
		var code: String = full.engine.encode_code(PackedStringArray(refs))
		check(not code.is_empty() and full.engine.decode_code(code).has(ref),"legal trial "+ref)
		var face := UI.face(card)
		check(face!=null,"missing art "+ref)
		if face:
			seen[face.resource_path]=true
	check(seen.size()==655 and UI.cache.size()<=32,"655 distinct images and bounded cache")
	var mixed: Array = full.starter.duplicate()
	mixed[0]="102050090:SR"
	mixed[1]="102050090:SR:adjusted"
	check(full.engine.encode_code(PackedStringArray(mixed))=="" and full.engine.last_error()=="versions","mixed versions rejected")
	print("CATALOG 657 legal practice decks, 655 images, alternate printings, filters and versions")

func _retire() -> void:
	if failed:
		return
	_press(game.board,"菜单")
	_press(game.panels,"认输")
	_press(game.panels,"确认认输")
	await _wait()
	check(game.state.done and not FileAccess.file_exists(full.checkpoint),"retire")
	_press(game.panels,"返回首页")
	game._open_full()
	check(full.visible and not game.playing_full,"return to lobby")
	await process_frame

func _trial(ref: String) -> void:
	_type(ref)
	check(full.preview.uniqueId==ref,"lookup "+ref)
	var config := {"op":"start","order":"first","deck":full._practice_deck(full.preview),"opponent":full.starter,
		"practice":ref,"seed":7,"auto":true}
	full._enter(config,full._request(config))
	check(game.playing_full and game.state.players[0].hand[0].uniqueId==ref,"practice opening "+ref)
	await _act([])
	await _act([1])

func _pages() -> void:
	# Test renderer paging without submitting synthetic IDs to the engine.
	var view: Dictionary = game.state.duplicate(true)
	view.options = []
	view.max = 3
	for i in range(13):
		var choice: Dictionary = game.state.options.front().duplicate()
		choice.id = 10000+i
		view.options.append(choice)
	for i in range(4):
		view.buttons.append({"id":20000+i,"kind":"test","label":str(i)})
	game.board.present(view,{},true)
	_select(10000)
	_select(10012)
	_select(10006)
	check(game.board.selected==[10000,10012,10006],"selection order across three pages")
	_press(game.board.actions,"下页")
	check(game.board.button_page==1,"more actions")
	game.board.present(game.state,{},true)
	print("UI renderer preserved selections across pages and reached extra buttons")

func _special() -> void:
	_press(full.detail,"单卡试用")
	check(game.state.practice=="102050090:SR:adjusted" and game.state.players[0].hand[0].uniqueId==game.state.practice,"start adjusted trial")
	await _shot("trial")
	await _retire()
	await _trial("102000093:C")
	check(game.state.step=="payment","unit payment")
	await _restore()
	await _act([],"payment")
	check(game.state.step=="query" and game.board.options_row,"unit query")
	await _restore()
	_pages()
	var strength := int(game.state.players[0].units[0].power)
	await _act([1],"query")
	check(int(game.state.players[0].units[0].power)==strength+500,"target resolution")
	await _retire()
	await _trial("303000052:R")
	await _act([])
	check(game.state.players[0].items.size()==1,"item enters")
	_press(game.board,"道具 1")
	check(game.board.drawer != null,"item zone")
	await _shot("item")
	game._back()
	await _retire()
	await _trial("201000114:PR")
	check(game.state.step=="query" and game.state.options[0].type=="CHOICE","story mode")
	await _restore()
	await _act([10000],"choice")
	check(game.state.step=="query" and game.state.options.size()==3,"story discard")
	await _act([2],"discard")
	check(game.state.step=="main" and game.state.players[0].hand_count==2,"mode and extra cost")
	await _retire()
	await _trial("105000324:R")
	while game.state.step=="payment" and not failed:
		await _act([])
	await _act([1],"ability")
	check(game.state.step=="query","activated ability")
	await _act([2])
	check(game.state.players[0].units[0].colors.size()==3,"temporary color")
	await _retire()
	print("TRIAL adjusted card, unit, item, story, choice, discard, activation, payment and three cold restores")

func _import_game() -> void:
	_press(full,"导入牌组")
	_type("invalid-code")
	_press(full,"读取")
	check(full.imported.is_empty(),"invalid share")
	await _shot("invalid")
	_press(full,"粘贴")
	check(full.code==CODE and full.imported.size()==50,"read share")
	await _shot("import")
	_press(full,"我方后手")
	_press(full.detail,"开始对局")
	check(game.state.step=="mulligan" and game.state.active==1 and not game.state.practice,"ordinary second")
	await _retire()
	var config := {"op":"start","order":"first","deck":full.imported,"seed":7,"auto":true}
	full._enter(config,full._request(config))
	check(game.playing_full and not game.state.practice,"ordinary first")
	await _restore()
	for i in range(180):
		if game.state.done or failed:
			break
		await _act(game.state.suggested)
	check(game.state.done and not FileAccess.file_exists(full.checkpoint),"full duel")
	if not failed:
		print("DUEL imported seed=7 revision=",game.state.revision," winner=",game.state.winner," turn=",game.state.turn)
		await _shot("outcome")
		_press(game.panels,"再来一局")
		check(game.state.step=="mulligan" and not game.state.practice,"rematch")
		await _retire()

func _run() -> void:
	UI.fonts("--bundled" in OS.get_cmdline_user_args())
	await _open()
	if not failed:
		await _catalog()
	if not failed:
		await _special()
	if not failed:
		await _import_game()
	for path in [game.checkpoint("full"),slot+".json"]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
	print("FULL UI ", "failed" if failed else "passed", " submissions=",steps," phases=",phases.keys())
	quit(1 if failed else 0)
