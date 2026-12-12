extends Node3D

signal exit_training

const Tile := preload("res://card.gd")
const UI := preload("res://duel_theme.gd")
const MODES := {"mulligan": "起手换牌", "ambush": "异兽急袭", "ambush-counter": "急袭对抗", "celia": "第二王女", "apprentice": "占卜术学徒"}
const GOLD := Color("ffce72")
const AQUA := Color("75ead8")
const WHITE := Color("eaf7ff")
const QUIET := Color("9bbacb")
const NAVY := Color("102333")
var font: Font
var session: Object
var state: Dictionary
var selections := PackedInt64Array()
var snapshots: Array[String] = []
var tiles: Array[Button] = []
var submit: Button
var hint: Label
var seed_value := 7
@onready var hud: CanvasLayer = $HUD

func _ready() -> void:
	UI.fonts()
	font = UI.body
	if not ClassDB.class_exists("OverheatSession"):
		_label("无法加载对战内核，请检查客户端安装。", Rect2(0, 370, 1600, 130), 40, GOLD, true)
		push_error("Missing OverheatSession extension")
		return
	session = ClassDB.instantiate("OverheatSession")
	_start("mulligan")

func _start(mode: String) -> void:
	snapshots.clear()
	_render(session.start(mode, seed_value))

func _undo() -> void:
	if snapshots.is_empty():
		return
	if session.restore(snapshots.back()):
		snapshots.pop_back()
		_render(session.view())

func _notices() -> void:
	var dialog := AcceptDialog.new()
	dialog.title = "第三方许可"
	dialog.ok_button_text = "关闭"
	var copy := TextEdit.new()
	copy.editable = false
	copy.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	copy.text = FileAccess.get_file_as_string("res://NOTICES.txt")
	copy.add_theme_font_size_override("font_size", 20)
	dialog.add_child(copy)
	dialog.visibility_changed.connect(func():
		if not dialog.visible:
			dialog.queue_free())
	add_child(dialog)
	dialog.popup_centered_ratio(0.82)

func _advance() -> void:
	if state.done:
		_start(state.scenario)
		return
	if submit.disabled:
		return
	var previous: String = session.save()
	var next: String = session.apply(int(state.revision), selections)
	var decoded: Variant = JSON.parse_string(next)
	if decoded is Dictionary and decoded.get("error", "") == "":
		snapshots.push_back(previous)
	_render(next)

func _pick(id: int) -> void:
	var index := selections.find(id)
	if index >= 0:
		selections.remove_at(index)
	elif selections.size() < int(state.max):
		selections.append(id)
	elif int(state.max) == 1:
		selections[0] = id
	else:
		hint.text = "已达上限，点选已选卡牌可取消"
		return
	_refresh()

func _refresh() -> void:
	for tile in tiles:
		var id := int(tile.get("data").id)
		tile.call("rank_choice", selections.find(id) + 1)
	var count := selections.size()
	submit.disabled = not state.done and (count < int(state.min) or count > int(state.max))
	if state.done:
		hint.text = "演练完成 · 可撤回上一步或切换场景"
	elif int(state.max) > 0:
		var instruction := "至少选择 %d 张" % int(state.min)
		if int(state.min) == 0:
			instruction = "可全部保留" if state.scenario == "mulligan" else "可跳过"
		elif state.step == "order":
			instruction = "按顺序选完全部卡牌"
		hint.text = "已选 %d / %d    ·    %s" % [count, int(state.max), instruction]
	else:
		hint.text = "确认后继续结算"
	if state.get("error", "") != "":
		hint.text = str(state.error)

func _box(fill: Color, border: Color, radius: int = 12) -> StyleBoxFlat:
	var box := StyleBoxFlat.new()
	box.bg_color = fill
	box.border_color = border
	box.set_border_width_all(1)
	box.set_corner_radius_all(radius)
	return box

func _mount(node: Control, rect: Rect2) -> void:
	node.position = rect.position
	node.size = rect.size
	hud.add_child(node)

func _panel(rect: Rect2, fill: Color, border := Color.TRANSPARENT) -> void:
	var panel := Panel.new()
	panel.add_theme_stylebox_override("panel", _box(fill, border))
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_mount(panel, rect)

func _label(content: String, rect: Rect2, points := 22, color := WHITE, centered := false) -> Label:
	var label := Label.new()
	label.text = content
	label.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
	label.clip_text = true
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	if centered:
		label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.add_theme_font_override("font", font)
	label.add_theme_font_size_override("font_size", points)
	label.add_theme_constant_override("line_spacing", 0)
	label.add_theme_color_override("font_color", color)
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_mount(label, rect)
	while points > 16 and label.get_visible_line_count() < label.get_line_count():
		points -= 1
		label.add_theme_font_size_override("font_size", points)
	return label

func _button(title: String, rect: Rect2, callback: Callable, active := false, primary := false) -> Button:
	var button := Button.new()
	button.text = title
	var fill := GOLD if primary else (Color("18474e") if active else NAVY)
	var edge := GOLD if primary else (AQUA if active else Color("285060"))
	button.add_theme_font_override("font", font)
	button.add_theme_font_size_override("font_size", 29 if primary else 23)
	button.add_theme_color_override("font_disabled_color", QUIET)
	for key in ["font_color", "font_pressed_color", "font_hover_color", "font_focus_color"]:
		button.add_theme_color_override(key, NAVY if primary else (AQUA if active else WHITE))
	button.add_theme_stylebox_override("normal", _box(fill, edge))
	button.add_theme_stylebox_override("hover", _box(fill.lightened(0.1), edge.lightened(0.35)))
	button.add_theme_stylebox_override("pressed", _box(fill.darkened(0.14), edge))
	button.add_theme_stylebox_override("disabled", _box(Color("192f3e"), Color("234658")))
	button.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	button.pressed.connect(callback)
	_mount(button, rect)
	return button

func _render(raw: String) -> void:
	var view: Variant = JSON.parse_string(raw)
	if not view is Dictionary or not view.has("options"):
		push_error("Invalid scenario response")
		return
	state = view
	for child in hud.get_children():
		# Keep the pressed button in the tree until touch dispatch has unwound.
		child.hide()
		child.queue_free()
	selections.clear()
	tiles.clear()
	var options: Array = state.options
	if state.step == "item":
		options = state.inspected
	if state.done:
		options = state.hand if state.scenario == "mulligan" else state.units + state.opposing
		if state.scenario == "apprentice":
			options = state.hand
	$Arena.relic.visible = options.is_empty()

	_panel(Rect2(-12, -12, 1624, 116), Color("071521fa"), Color("264354"))
	if exit_training.get_connections().is_empty():
		_label("OVERHEAT", Rect2(46, 13, 264, 49), 34, GOLD)
		_label("战 术 演 练", Rect2(48, 56, 220, 30), 17, QUIET)
	else:
		_button("退出演练", Rect2(40, 19, 194, 65), exit_training.emit)
	var i := 0
	for key in MODES:
		_button(MODES[key], Rect2(302 + 188 * i, 19, 174, 65), _start.bind(key), state.scenario == key)
		i += 1
	if FileAccess.file_exists("res://NOTICES.txt"):
		_button("许可", Rect2(1264, 19, 96, 65), _notices)
	_button("重新开始", Rect2(1378, 19, 173, 65), _start.bind(state.scenario))

	_label("◆  %s   /   第 %02d 步" % [MODES[state.scenario], snapshots.size() + 1], Rect2(34, 143, 1208, 42), 21, AQUA, true)
	_label(str(state.prompt), Rect2(44, 185, 1188, 102), 35, WHITE, true)
	if not options.is_empty():
		var gap := 21.0
		var width := minf(242, (1160 - gap * (options.size() - 1)) / options.size())
		var span := width * options.size() + gap * (options.size() - 1)
		for n in range(options.size()):
			var tile := Tile.new()
			var pos := Vector2(638 - span / 2 + n * (width + gap), 495 - width * 0.725)
			hud.add_child(tile)
			tile.setup(options[n], font, Rect2(pos, Vector2(width, width * 1.45)))
			if state.done or not state.options.has(options[n]):
				tile.selectable = false
				tile.mouse_filter = Control.MOUSE_FILTER_IGNORE
				tile.focus_mode = Control.FOCUS_NONE
			else:
				tile.pressed.connect(_pick.bind(int(options[n].id)))
			tiles.append(tile)
			tile.modulate.a = 0
			tile.create_tween().tween_property(tile, "modulate:a", 1.0 if tile.selectable or state.done else 0.52, 0.18).set_delay(n * 0.025)
	else:
		_label("演练完成" if state.done else "待结算", Rect2(56, 626, 1165, 60), 26, GOLD, true)

	_panel(Rect2(1265, 139, 303, 717), Color("0b1c2be8"), Color("294956"))
	_label("牌局概览", Rect2(1291, 158, 255, 44), 25)
	var counts := [int(state.deck_count), state.hand.size(), state.units.size(), state.grave.size(), int(state.paid)]
	for n in range(5):
		var caption: String = ["牌库", "手牌", "场上单位", "墓地", "已支付"][n]
		_label(caption, Rect2(1292, 213 + n * 43, 165, 40), 21, QUIET)
		_label(str(counts[n]), Rect2(1460, 213 + n * 43, 70, 40), 26, GOLD if n == 4 else AQUA, true)
	_panel(Rect2(1291, 446, 247, 2), Color("294956"))
	_label("行动记录", Rect2(1291, 463, 253, 43), 24)
	var actions: Array = state.events
	if actions.is_empty():
		_label("本轮尚未行动", Rect2(1292, 516, 240, 59), 20, QUIET)
	for n in range(mini(actions.size(), 4)):
		_label(str(actions[-n - 1]), Rect2(1292, 513 + n * 80, 248, 77), 18, AQUA if n == 0 else QUIET)
	_button("撤回一步", Rect2(113, 753, 191, 78), _undo).disabled = snapshots.is_empty()
	submit = _button("再次演练" if state.done else str(state.action), Rect2(414, 748, 448, 86), _advance, false, true)
	hint = _label("", Rect2(210, 683, 856, 52), 22, AQUA, true)
	if state.step == "item":
		_label("仅自己可见   ·   从左至右为牌顶顺序，亮起的道具可选", Rect2(50, 262, 1178, 44), 21, GOLD, true)
	_refresh()
