extends Button

const UI := preload("res://duel_theme.gd")
const TONES := {"BLUE":Color("84c5ff"), "GREEN":Color("7be6b8"), "YELLOW":Color("ffdc7b"),
	"RED":Color("ff9586"), "WHITE":Color("ecedff")}
var card: Dictionary
var texture: Texture2D
var legal := false
var in_hand := false
var role := ""
var marked := 0
var hot := false
var shown_name := ""
var boost := ""
var rest := Vector2.ZERO
var lift: Tween

static func bonus(info: Dictionary, printed: Dictionary) -> String:
	if printed.is_empty() or info.get("zone") != "unit":
		return ""
	var strength := int(info.power) - int(printed.power)
	var hit := int(info.damage) - int(printed.damage)
	var parts := PackedStringArray()
	if strength:
		parts.append("力量%+d" % strength)
	if hit:
		parts.append("伤害%+d" % hit)
	return "   ".join(parts)

func setup(info: Dictionary, box: Rect2, can_select: bool, combat: String, hand: bool, printed: Dictionary = {}) -> void:
	card = info
	boost = bonus(info, printed)
	texture = UI.face(card)
	legal = can_select
	in_hand = hand
	role = combat
	rest = box.position
	position = rest
	size = box.size
	pivot_offset = size * 0.5
	shown_name = str(card.name)
	if "「" in shown_name:
		shown_name = shown_name.get_slice("「", 1).trim_suffix("」")
		if shown_name.length()>12:
			shown_name = str(card.name).get_slice("「",0)
	flat = true
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	for key in ["normal", "hover", "pressed", "focus", "disabled"]:
		add_theme_stylebox_override(key, StyleBoxEmpty.new())
	mouse_entered.connect(queue_redraw)
	mouse_exited.connect(queue_redraw)
	focus_entered.connect(queue_redraw)
	focus_exited.connect(queue_redraw)

func mark(order: int, preview: bool, animated: bool) -> void:
	if marked == order and preview == hot:
		return
	marked = order
	hot = preview
	if lift:
		lift.kill()
	var target := rest.y - (16 if in_hand and marked else 0)
	if animated:
		lift = create_tween().set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_QUAD)
		lift.tween_property(self, "position:y", target, .13)
	else:
		position.y = target
	queue_redraw()

func _draw() -> void:
	if not card:
		return
	draw_set_transform(Vector2.ZERO, 0, size / Vector2(144, 192))
	var tone: Color = TONES.get(card.color, UI.ICE)
	var edge := UI.GOLD if marked else (UI.GREEN if legal else (UI.RED if role else UI.LINE))
	if is_hovered() or hot or has_focus():
		edge = edge.lightened(0.40)
	var full := Rect2(0, 0, 144, 192)
	if marked or legal:
		draw_style_box(UI.style(Color(edge, .10), Color(edge, .3), 13), full.grow(5))
	draw_style_box(UI.style(Color("06121e"), edge, 9, 3 if marked or legal else 1), full)
	if texture:
		# The compact board uses the art window. A touch opens the full face in the inspector.
		var tex := texture.get_size()
		draw_texture_rect_region(texture, Rect2(5, 5, 134, 123),
				Rect2(tex.x * .071, tex.y * .14, tex.x * .858, tex.y * .564))
	else:
		draw_circle(Vector2(72, 66), 42, Color(tone, .25))
		draw_string(UI.bold, Vector2(7, 84), shown_name.left(1), HORIZONTAL_ALIGNMENT_CENTER, 130, 51, tone)
	if card.exhausted:
		draw_rect(Rect2(5, 5, 134, 123), Color("030a16a8"))
	if card.zone == "unit":
		var colors: Array = card.get("colors", [])
		if colors.size() > 1:
			draw_style_box(UI.style(UI.DEEP), Rect2(6, 7, colors.size()*20+7, 25))
			for index in range(colors.size()):
				draw_circle(Vector2(19+20*index, 19), 8, TONES.get(colors[index], UI.ICE))
		if boost:
			var top := 36 if colors.size() > 1 else 7
			var stamp := boost.replace("力量", "").replace("伤害", "").replace("   ", " / ")
			draw_style_box(UI.style(UI.DEEP, Color(UI.GREEN,.65), 6), Rect2(6, top, 101, 28))
			draw_string(UI.bold, Vector2(6, top+20), stamp, HORIZONTAL_ALIGNMENT_CENTER, 101, 17, UI.GREEN)
		if card.get("blocked", false):
			draw_style_box(UI.style(UI.RED, Color.TRANSPARENT, 5), Rect2(81,66,57,26))
			draw_string(UI.bold, Vector2(81,85), "禁防", HORIZONTAL_ALIGNMENT_CENTER, 57, 16, UI.DEEP)
	var status := role
	if status.is_empty() and card.get("usable", false) and legal:
		status = "能力"
	if status.is_empty() and card.exhausted:
		status = "横置"
	if status.is_empty() and card.fresh and card.zone == "unit":
		status = "速攻" if card.get("rush", false) else "入场"
	if not status.is_empty():
		var back := UI.RED if role else (UI.GREEN if status == "能力" else Color("132538f5"))
		draw_style_box(UI.style(back, Color.TRANSPARENT, 5), Rect2(6, 95, 60, 31))
		draw_string(UI.bold, Vector2(6, 117), status, HORIZONTAL_ALIGNMENT_CENTER, 60, 17, UI.DEEP if role or status == "能力" else UI.ICE)
	if card.zone == "hand":
		draw_circle(Vector2(22, 22), 21, UI.DEEP)
		draw_circle(Vector2(22, 22), 18, tone)
		draw_string(UI.bold, Vector2(1, 30), str(int(card.cost)), HORIZONTAL_ALIGNMENT_CENTER, 42, 22, UI.DEEP)
	if card.feijing:
		draw_style_box(UI.style(UI.DEEP), Rect2(79, 96, 57, 30))
		draw_string(UI.bold, Vector2(79, 118), "菲晶", HORIZONTAL_ALIGNMENT_CENTER, 57, 17, tone)
	elif card.get("rush", false) and status != "速攻":
		draw_style_box(UI.style(UI.DEEP), Rect2(79, 96, 57, 30))
		draw_string(UI.bold, Vector2(79, 118), "速攻", HORIZONTAL_ALIGNMENT_CENTER, 57, 17, tone)
	var font_size := 19
	while font_size > 12 and UI.bold.get_string_size(shown_name, HORIZONTAL_ALIGNMENT_LEFT,-1,font_size).x > 132:
		font_size -= 1
	draw_string(UI.bold, Vector2(5, 151), shown_name, HORIZONTAL_ALIGNMENT_CENTER, 134, font_size, UI.ICE)
	if card.type == "UNIT":
		draw_string(UI.bold, Vector2(0, 179), str(int(card.power)), HORIZONTAL_ALIGNMENT_CENTER, 94, 23, tone)
		draw_line(Vector2(92, 162), Vector2(92, 181), UI.LINE, 2)
		draw_string(UI.bold, Vector2(94, 179), str(int(card.damage)), HORIZONTAL_ALIGNMENT_CENTER, 43, 22, UI.GOLD)
	else:
		draw_string(UI.bold, Vector2(0, 179), "道具" if card.type == "ITEM" else "故事", HORIZONTAL_ALIGNMENT_CENTER, 144, 20, tone)
	if card.get("godMark",false) and not marked:
		# Preserve the selection number and the status labels.
		var seal := Vector2(123,21)
		draw_circle(seal, 17, Color("071329ed"))
		draw_arc(seal, 15.5, 0, TAU, 32, UI.GOLD, 1.3, true)
		draw_circle(seal, 10, Color("ffd886"), true, -1, true)
		draw_circle(seal + Vector2(4,-3), 9, Color("071329"), true, -1, true)
		draw_colored_polygon(PackedVector2Array([seal+Vector2(4,-10),seal+Vector2(7,-3),
			seal+Vector2(4,4),seal+Vector2(1,-3)]), Color("fff5cb"))
	if marked:
		draw_circle(Vector2(125, 19), 22, UI.DEEP)
		draw_circle(Vector2(125, 19), 19, UI.GOLD)
		draw_string(UI.bold, Vector2(104, 27), str(marked), HORIZONTAL_ALIGNMENT_CENTER, 42, 23, UI.DEEP)
