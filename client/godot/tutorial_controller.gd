extends Node

const Lessons := preload("res://tutorial_lessons.gd")
const TutorialUI := preload("res://tutorial_ui.gd")
const LocalSession := preload("res://full_lobby.gd")
const Board := preload("res://duel_board.gd")
const Panels := preload("res://duel_panels.gd")
const PRESETS := "res://tutorial_presets.json"

signal returned

var ui := TutorialUI.new()
var board: Board
var panels: Panels
var active := false
var chapter := 0
var index := 0
var completed: Array[int] = []
var _progress_path := ""
var _presets: Dictionary
var _session: LocalSession
var _initial: Array
var _step: Dictionary
var _mode := ""
var _pending := false
var _reading := false

func setup(hud: CanvasLayer, playfield: Board, overlays: Panels) -> void:
	board = playfield
	panels = overlays
	hud.add_child(ui)
	ui.close()
	ui.chapter_requested.connect(start)
	ui.next_requested.connect(advance)
	ui.exit_requested.connect(catalog)
	ui.restart_requested.connect(func(): start(chapter))
	ui.back_requested.connect(leave)
	ui.pause_requested.connect(pause)
	ui.resume_requested.connect(resume)
	board.tutorial_changed.connect(_refresh)

func open(account: String) -> void:
	active = true
	_progress_path = "user://tutorial-" + account.sha256_text() + ".cfg"
	completed.clear()
	var records := ConfigFile.new()
	if records.load(_progress_path) == OK:
		for id in Lessons.STEPS:
			if records.get_value("completed",str(id),false) == true:
				completed.append(id)
	catalog()

func _save_progress() -> bool:
	if chapter in completed:
		return true
	var records := ConfigFile.new()
	for id in completed:
		records.set_value("completed",str(id),true)
	records.set_value("completed",str(chapter),true)
	if records.save(_progress_path) != OK:
		return false
	completed.append(chapter)
	return true

func _clear_lesson() -> void:
	_mode = ""
	_reading = false
	_pending = false
	_step = {}
	_initial = []
	index = 0
	chapter = 0
	panels.dismiss()
	board.hide()
	board.state = {}
	board.set_tutorial("")
	if is_instance_valid(_session):
		_session.queue_free()
		_session = null
	ui.close()

func close() -> void:
	if not active:
		return
	active = false
	_clear_lesson()
	completed.clear()
	_progress_path = ""
	_presets.clear()

func leave() -> void:
	close()
	returned.emit()

func catalog() -> void:
	if active:
		_clear_lesson()
		_mode = "catalog"
		ui.show_catalog(completed)

func _problem(message: String) -> void:
	_mode = "problem"
	_pending = false
	board.set_tutorial("locked")
	ui.show_problem(message)

func start(id: int) -> void:
	if not active or not Lessons.STEPS.has(id):
		return
	_clear_lesson()
	chapter = id
	if _presets.is_empty():
		var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(PRESETS))
		if data is Dictionary:
			_presets = data
	if not _presets.has(str(id)) or not ClassDB.class_exists("OverheatFullSession"):
		_problem("未能读取教学局面，请检查客户端安装是否完整。")
		return
	# Keep native state and pending worker results separate from local matches.
	_session = LocalSession.new()
	add_child(_session)
	_session.engine = ClassDB.instantiate("OverheatFullSession")
	_mode = "lesson"
	_load_position()

func _load_position() -> void:
	var view := _session._request({"op":"resume","save":_presets[str(chapter)]})
	if view.get("error","") or not view.has("players"):
		_problem(str(view.get("error","教学局面载入失败。")))
		return
	_initial = view.players
	board.deck_title = "新手教程"
	board.show()
	_present(view,{})

func _present(view: Dictionary, previous: Dictionary) -> void:
	_pending = true
	ui.hide()
	board.present(view,previous,board.quiet)
	if not board.cinema.active:
		after_cinema()

func after_cinema() -> void:
	if not active or not _pending or _mode != "lesson" or board.cinema.active:
		return
	_pending = false
	_show_step()

func _show_step() -> void:
	var steps: Array = Lessons.STEPS[chapter]
	if index >= steps.size():
		panels.dismiss()
		board.set_tutorial("locked")
		if not _save_progress():
			_problem("本章已通过，但无法写入进度。请检查设备的可用空间。")
			return
		_mode = "complete"
		ui.show_complete(chapter,completed)
		return
	_step = steps[index]
	if _step.has("check") and not Lessons.reached(_step.check,board.state,_initial):
		_problem("这次结算与练习目标不符，请返回目录重新进入本章。")
		return
	if _step.kind not in ["inspect","detail","explain","confirm"] and _command_id() < 0:
		_problem("当前局面中没有教学需要的操作，请返回目录重试。")
		return
	_refresh()

# Resolve every action against this specific native projection. A card can
# have more than one legal command, and menu IDs change after each act.
func _command_id() -> int:
	return board.tutorial_command(_step.kind,_step.get("ref",""))

func _selected() -> bool:
	return board.selected.size() == 1 and board.selected[0] == _command_id()

func _explanation_rect() -> Rect2:
	var anchor: String = _step.get("anchor","")
	if anchor == "goddess":
		var badge := board.find_child("GoddessBadge1",true,false) as Control
		if badge:
			return badge.get_global_rect()
	if anchor in ["deck","grave","own_grave"]:
		for stack in board.stacks:
			if stack.seat == (0 if anchor == "own_grave" else 1) and stack.zone == anchor.trim_prefix("own_"):
				return stack.get_global_rect()
	if _step.has("ref"):
		for piece in board.pieces:
			if piece.card.owner == 0 and piece.card.ref == _step.ref:
				return Rect2(0,0,1600,900).intersection(piece.get_global_transform() * Rect2(Vector2.ZERO,piece.size))
	return Rect2()

func _refresh() -> void:
	if _mode != "lesson" or _pending or _reading or _step.is_empty():
		return
	if board.drawer and not panels.visible:
		ui.hide()
		return
	var kind: String = _step.kind
	var ref: String = _step.get("ref","")
	var message: String = _step.text
	var next := ""
	var rect := Rect2()
	if kind == "detail" and not panels.visible:
		kind = "inspect"
		ref = Lessons.SURVIVOR
		message = "再次打开「日蚀的幸存者」的详情，\n继续认识这张卡。"
	if kind in ["detail","explain"]:
		board.set_tutorial("locked")
		next = "完成本章" if index+1 == Lessons.STEPS[chapter].size() else "继续"
		if _step.has("reload"):
			next = "试试取回"
		rect = panels.tutorial_rect(_step.field) if kind == "detail" else _explanation_rect()
	else:
		if kind in ["tap","recover"] and _selected():
			message = _step.confirm
			kind = "confirm"
			ref = ""
		board.set_tutorial(kind,ref)
		rect = board.tutorial_rect()
		if is_instance_valid(board.action_popup) and board.action_popup.first:
			message = "点击「%s」。" % board.action_popup.first.text
	ui.show_step(chapter,index+1,Lessons.STEPS[chapter].size(),message,rect,next)

func advance() -> void:
	if _mode != "lesson" or _pending or _reading or _step.kind not in ["explain","detail"]:
		return
	if _step.kind == "detail" and not panels.visible:
		return
	index += 1
	if _step.has("reload"):
		_load_position()
	else:
		_show_step()

func inspect(card: Dictionary) -> void:
	if _mode != "lesson" or _pending or panels.visible or not Board.UI.can_inspect(card):
		return
	var teaching: bool = chapter == 1 and card.get("ref") == Lessons.SURVIVOR
	panels.inspect(card,_close_detail,teaching)
	if teaching:
		if _step.kind == "inspect":
			index += 1
		_show_step()
	else:
		_reading = true
		ui.hide()

func _close_detail() -> void:
	panels.dismiss()
	_reading = false
	_refresh()

func _allowed(ids: Array) -> bool:
	if _step.kind in ["inspect","detail","explain"]:
		return false
	if _step.kind == "confirm":
		return board.state.step == "erosion" and ids.is_empty() and board.selected.is_empty()
	var expected := _command_id()
	if expected < 0 or ids != [expected]:
		return false
	return _step.kind not in ["tap","recover"] or _selected()

func submit(ids: Array) -> void:
	if _mode != "lesson" or _pending or panels.visible or board.cinema.active or not _allowed(ids):
		return
	var session := _session
	var previous := board.state
	_pending = true
	ui.hide()
	board.set_tutorial("locked")
	var result := await session.act(int(previous.revision),ids.duplicate())
	if not is_instance_valid(session) or session != _session or not active:
		return
	if result.get("error","") or not result.has("players"):
		_pending = false
		_refresh()
		return
	index += 1
	_present(result,previous)

func blocked() -> bool:
	return _mode != "lesson" or _pending

func pause() -> void:
	if blocked():
		return
	_mode = "pause"
	ui.show_pause(chapter)

func resume() -> void:
	if _mode == "pause":
		_mode = "lesson"
		_refresh()

func back() -> void:
	match _mode:
		"catalog": leave()
		"complete","problem": catalog()
		"pause": resume()
		"lesson":
			if _pending:
				return
			if panels.visible:
				panels.back()
			elif not board.back():
				pause()
