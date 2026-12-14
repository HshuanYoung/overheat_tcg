extends Button

const UI := preload("res://duel_theme.gd")
const Piece := preload("res://duel_piece.gd")
const Icons := preload("res://duel_icons.gd")
static var SLEEVE: Texture2D:
	get: return UI.sleeve
const TITLE := {"deck":"牌库","grave":"墓地","exile":"放逐","item":"道具"}

var zone: String
var seat: int
var cards: Array
var top: Dictionary
var face: Texture2D
var count: int
var orders: Array[int] = []
var actionable := false
var depth := 0.0
var covered := false:
	set(value):
		covered=value
		queue_redraw()

func setup(side: int, key: String, stack: Array, amount: int, pos: Vector2, active: bool, box_size := Vector2(83,111)) -> void:
	seat = side
	zone = key
	cards = stack
	count = amount
	top = stack.back() if stack else {}
	face = SLEEVE if count and (zone == "deck" or (top.get("faceDown",false) or top.get("concealed",false))) else UI.face(top)
	depth = maxf(0.0,(count - 1) * .39)
	actionable = active
	position = pos
	size = box_size
	tooltip_text = "%s · %d" % [TITLE[zone], count]
	set_meta("label", "%s %d" % [TITLE[zone], count])
	flat = true
	disabled = not cards
	focus_mode = FOCUS_NONE
	if not disabled:
		mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	for child in cards:
		for n in child.get("chainOrders",[]):
			orders.append(int(n))
	orders.sort()
	for key_name in ["normal","pressed","hover","disabled"]:
		add_theme_stylebox_override(key_name,StyleBoxEmpty.new())
	mouse_entered.connect(queue_redraw)
	mouse_exited.connect(queue_redraw)

func _draw() -> void:
	var box := Rect2(Vector2.ZERO,size)
	if count:
		draw_style_box(UI.style(Color("03040bad"),Color.TRANSPARENT,7),Rect2(Vector2(-4,depth-1),size+Vector2(8,8)))
		if depth > 0:
			draw_style_box(UI.style(Color("222130"),Color("716658"),5),Rect2(0,depth,size.x,size.y))
			for i in range(1,ceili(depth),2):
				var y := size.y + i - 1
				draw_line(Vector2(2,y),Vector2(size.x-2,y),Color("978678"),1)
	var edge := Color("ac885f") if zone == "deck" else (Color("4f8c84") if zone == "item" else Color("637e92"))
	if actionable:
		edge = Piece.TARGET
	if not disabled and is_hovered():
		edge = edge.lightened(.35)
	draw_style_box(UI.style(Color("070e19a8"),edge if count else Color("90a5c232"),6,3 if actionable else 1),box)
	var zone_tone := Icons.zone_color(zone)
	if face and count and not covered:
		draw_texture_rect(face,box.grow(-3),false)
	else:
		Icons.draw_icon(self,zone,Vector2(size.x*.5,size.y*.39),20.0,Color(zone_tone,.68 if count else .48))
	var strip := Rect2(3,size.y-31,size.x-6,28)
	draw_style_box(UI.style(Color("050914ea"),Color.TRANSPARENT,4),strip)
	Icons.draw_icon(self,zone,strip.position+Vector2(18,14),9.2,zone_tone if count else Color(zone_tone,.45))
	draw_string(UI.bold,strip.position+Vector2(30,20),str(count),
		HORIZONTAL_ALIGNMENT_CENTER,strip.size.x-32,18,UI.ICE if count else UI.PALE)
	Piece.draw_orders(self,orders,seat,Vector2(size.x*.5,14),3)
