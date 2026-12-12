extends Node3D

const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Panels := preload("res://duel_panels.gd")
const Training := preload("res://table.tscn")
var slot := "user://offline-p2.save"
var session: Object
var state: Dictionary
var order := "first"
var quiet := false
var save_error := ""
var home: Control
var board := Board.new()
var panels := Panels.new()
var training: Node3D
@onready var hud: CanvasLayer = $HUD

func _ready() -> void:
	UI.fonts()
	home = UI.layer(hud)
	hud.add_child(board)
	hud.add_child(panels)
	board.command.connect(_submit)
	board.page_requested.connect(_page)
	board.inspect.connect(panels.inspect)
	board.pile.connect(panels.pile)
	panels.request.connect(_page)
	if not ClassDB.class_exists("OverheatSession"):
		UI.text(home, "未能加载对战内核，请检查安装包。", UI.SCREEN, 32, UI.RED, true, true)
		push_error("Missing OverheatSession extension")
		return
	session = ClassDB.instantiate("OverheatSession")
	if FileAccess.file_exists(slot):
		if session.restore(FileAccess.get_file_as_string(slot)):
			var data: Dictionary = JSON.parse_string(session.view())
			if data.scenario == "offline" and not data.done:
				state = data
		else:
			save_error = "上次的存档无法读取。新对局将覆盖旧档。"
	_home()

func _save() -> void:
	save_error = ""
	if state.done:
		if FileAccess.file_exists(slot) and DirAccess.remove_absolute(slot) != OK:
			save_error = "旧存档清理失败。请检查应用存储空间。"
		return
	# Only persist the core's confirmed actions, never a partially selected hand.
	var temp := slot + ".tmp"
	var file := FileAccess.open(temp, FileAccess.WRITE)
	if file:
		var written := file.store_string(session.save())
		file.flush()
		var ok := written and file.get_error() == OK
		file.close()
		if ok and DirAccess.rename_absolute(temp, slot) == OK:
			return
	save_error = "未能保存进度，请检查应用存储空间。"

func _home() -> void:
	panels.dismiss()
	board.hide()
	home.show()
	$Arena.set_lobby(true)
	UI.clear(home)
	UI.picture(home, preload("res://mark.svg"), Rect2(102,79,67,67))
	UI.text(home, "OVERHEAT", Rect2(184,71,470,82), 46, UI.GOLD, true).add_theme_font_override("font", UI.crest)
	UI.text(home, "离线对战", Rect2(103,216,670,130), 84, UI.ICE, true)
	UI.text(home, "人机对局     /     黄蓝绿预组     /     50 张", Rect2(108,356,641,55), 26, UI.GREEN)
	if state and not state.done:
		var progress := "第 %d 回合     ·     %s" % [int(state.turn), state.phase]
		UI.text(home, progress, Rect2(108,446,562,81), 30, UI.PALE)
		UI.button(home, "继续对局", Rect2(108,566,537,90), _resume, UI.GOLD, 32)
	else:
		for i in range(2):
			var choice := "first" if i == 0 else "second"
			var fill := UI.GREEN if order == choice else Color.TRANSPARENT
			UI.button(home, "我方先手" if i == 0 else "我方后手", Rect2(108+i*277,450,260,68), _choose.bind(choice), fill, 25)
		UI.text(home, "先手首回合不抽牌，也不能攻击。", Rect2(109,517,547,42), 20, UI.PALE)
		UI.button(home, "开始对局", Rect2(108,566,537,90), _new_game, UI.GOLD, 32)
	UI.button(home, "战术演练", Rect2(108,677,260,70), _practice, Color.TRANSPARENT, 25)
	UI.button(home, "玩法说明", Rect2(385,677,260,70), _page.bind("rules"), Color.TRANSPARENT, 25)
	var note := save_error if save_error else "每步自动保存到本机"
	UI.text(home, note, Rect2(109,786,640,46), 20, UI.RED if save_error else UI.PALE)
	if FileAccess.file_exists("res://NOTICES.txt"):
		UI.button(home, "第三方许可", Rect2(1374,788,163,61), panels.notices, Color.TRANSPARENT, 19)

func _choose(value: String) -> void:
	order = value
	_home()

func _new_game(seed_value := 0) -> void:
	if not seed_value:
		seed_value = randi_range(1, 2147483647)
	var data: Variant = JSON.parse_string(session.start("offline", seed_value))
	if not data is Dictionary or data.get("step") != "order":
		panels.problem("无法创建离线对局，请检查对战内核版本。")
		return
	state = data
	for option in state.buttons:
		if option.kind == order:
			_submit([option.id])
			return
	_resume()

func _resume(previous: Dictionary = {}) -> void:
	panels.dismiss()
	home.hide()
	$Arena.set_lobby(false)
	board.show()
	board.present(state, previous, quiet)
	if state.done:
		panels.outcome(state)
	if save_error:
		panels.problem(save_error)

func _submit(ids: Array) -> void:
	var encoded := PackedInt64Array()
	for id in ids:
		encoded.append(int(id))
	var result: Variant = JSON.parse_string(session.apply(int(state.revision), encoded))
	if not result is Dictionary or not result.has("players"):
		panels.problem("内核未返回有效局面。请重新打开对局。")
		return
	var previous := state
	state = result
	if not state.error:
		_save()
	_resume(previous)

func _page(page: String) -> void:
	match page:
		"auto":
			if not state.done:
				_submit(state.suggested)
		"rules": panels.rules()
		"history": panels.history(state.events)
		"menu": panels.menu(quiet)
		"practice": _practice()
		"motion":
			quiet = not quiet
			$Arena.set_motion(not quiet)
			board.quiet = quiet
			panels.menu(quiet)
		"surrender": panels.confirm()
		"concede": _submit([9999])
		"home": _home()
		"again": _new_game()

func _practice() -> void:
	panels.dismiss()
	$Arena.hide()
	hud.hide()
	training = Training.instantiate()
	training.exit_training.connect(_return)
	add_child(training)

func _return() -> void:
	training.hide()
	training.get_node("HUD").hide()
	training.queue_free()
	training = null
	$Arena.show()
	$Arena.camera.current = true
	hud.show()

func _back() -> void:
	if training:
		_return()
	elif panels.visible:
		panels.back()
	elif board.visible:
		_page("menu")
	elif OS.has_feature("android"):
		get_tree().quit()

func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_back()

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_GO_BACK_REQUEST and is_node_ready():
		_back()
