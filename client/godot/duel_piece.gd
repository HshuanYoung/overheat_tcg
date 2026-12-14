extends Button

const UI := preload("res://duel_theme.gd")
const Lane := preload("res://duel_lane.gd")
const TARGET := Color("facc15")
const CHOSEN := Color("f27d26")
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
var pointer_origin := Vector2.ZERO
var dragging := false
var tracking := false

# A tap is the only pointer gesture that can select a card. Keep the
# button's hitbox still while the larger hand preview animates above it.
func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		tracking = event.pressed
		if tracking:
			pointer_origin = event.global_position
			dragging = false
		elif pointer_origin.distance_to(event.global_position) > 14:
			dragging = true
	elif event is InputEventMouseMotion and tracking:
		dragging = dragging or pointer_origin.distance_to(event.global_position) > 14
	elif event is InputEventKey:
		dragging = false

func is_tap() -> bool:
	return not dragging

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
	texture = preload("res://art/default_card_bg.jpg") if card.get("faceDown",false) else UI.face(card)
	legal = can_select
	in_hand = hand
	role = combat
	rest = box.position
	position = rest
	size = box.size
	pivot_offset = size * 0.5
	shown_name = str(card.get("name",""))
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
	var target := rest.y - (16 if in_hand and marked and card.zone == "hand" else 0)
	if animated:
		lift = create_tween().set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_QUAD)
		lift.tween_property(self, "position:y", target, .13)
	else:
		position.y = target
	queue_redraw()

static func draw_orders(canvas: CanvasItem, orders: Array, owner: int, at: Vector2, columns := 3) -> void:
	# Use real digits rather than a finite set of circled Unicode glyphs.
	var tint := Color("185398") if owner == 0 else Color("a6262b")
	for i in orders.size():
		var col := i % columns
		var n := mini(columns,orders.size()-i+col)
		var p := at + Vector2((col-(n-1)*.5)*34, floorf(i/float(columns))*33)
		canvas.draw_circle(p+Vector2(0,2),19,Color("040918ca"),true,-1,true)
		canvas.draw_circle(p,17,Color("ffda9d"),true,-1,true)
		canvas.draw_circle(p,15,tint,true,-1,true)
		canvas.draw_string(UI.bold,p+Vector2(-16,7),str(int(orders[i])),HORIZONTAL_ALIGNMENT_CENTER,32,19,Color.WHITE)

func _draw() -> void:
	if not card:
		return
	var mine := int(card.get("owner",0)) == 0
	var unit: bool = card.zone == "unit"
	var hand: bool = card.zone == "hand"
	var face_down: bool = card.get("faceDown",false)
	var horizontal: bool = card.get("exhausted",false) and not face_down and not hand
	var edge := CHOSEN if marked else (TARGET if legal else (UI.RED if role else Color("7c849260")))
	if not marked and (is_hovered() or hot or has_focus()) and not face_down:
		edge = edge.lightened(.36)
	var box := Rect2(Vector2.ZERO,size)
	if marked or legal:
		draw_style_box(UI.style(Color(edge,.22),Color(edge,.34),10),box.grow(4))
	draw_style_box(UI.style(Color("030711"),edge,6,4 if marked else (3 if legal else 1)),box)
	if texture:
		var turn := (PI*.5 if horizontal else 0.0) + (PI if not mine and not hand else 0.0)
		draw_set_transform(size*.5,turn)
		var dim := Vector2(size.y,size.x) if horizontal else size
		draw_texture_rect(texture,Rect2(-dim*.5,dim).grow(-3 if marked or legal else -1),false)
		draw_set_transform(Vector2.ZERO)
	else:
		draw_string(UI.bold,Vector2(3,size.y*.52),shown_name.left(6),HORIZONTAL_ALIGNMENT_CENTER,size.x-6,17,UI.ICE)
	if face_down:
		if marked:
			draw_circle(size*.5,18,CHOSEN,true,-1,true)
			draw_string(UI.bold,Vector2(0,size.y*.5+7),str(marked),HORIZONTAL_ALIGNMENT_CENTER,size.x,20,UI.DEEP)
		return
	if unit:
		var band := Rect2((size.x-120)*.5,size.y-35 if mine else 4,120,32)
		draw_style_box(UI.style(Color("050c19f2"),Color("8397a584"),5),band)
		var base := band.position + Vector2(1,23)
		draw_string(UI.bold,base,str(int(card.damage)),HORIZONTAL_ALIGNMENT_CENTER,40,21,Color("ff9378"))
		draw_line(band.position+Vector2(40,7),band.position+Vector2(40,25),UI.LINE,1)
		draw_string(UI.bold,base+Vector2(40,0),str(int(card.power)),HORIZONTAL_ALIGNMENT_CENTER,77,21,UI.GREEN if boost else UI.ICE)
		var status := role
		if status.is_empty():
			if card.get("blocked",false):
				status = "禁防"
			elif card.get("rush",false):
				status = "速攻"
			elif card.get("fresh",false):
				status = "入场"
		if role:
			Lane.emblem(self,Vector2(15,12 if mine else size.y-12),role=="防守",22)
		elif status:
			_tag(status,Vector2(3,5 if mine else size.y-30),UI.ICE)
		if UI.is_ohr(card):
			_tag("OHR",Vector2(size.x-58,5 if mine else size.y-30),UI.GOLD)
	elif hand and mine and in_hand:
		var dot := Vector2(13,15)
		draw_circle(dot,19,Color("fff3d2"),true,-1,true)
		draw_circle(dot,16,Color("c22920"),true,-1,true)
		draw_string(UI.bold,dot+Vector2(-16,8),str(int(card.cost)),HORIZONTAL_ALIGNMENT_CENTER,32,21,Color.WHITE)
	elif (card.zone == "play" and not has_meta("response")) or (hand and not mine):
		_tag("出牌" if not hand else "手牌",Vector2(3,size.y-30),UI.ICE)
	var orders: Array = card.get("chainOrders",[])
	var offset := Vector2(size.x*.5,44 if hand and mine else size.y*.5)
	if hand and not mine:
		offset = Vector2(size.x*.5,23)
	draw_orders(self,orders,card.owner,offset,mini(4,maxi(2,int(size.x/34))))
	if marked:
		var p := Vector2(size.x*.5,43 if hand else size.y*.5) if orders.is_empty() else Vector2(size.x-14,14)
		draw_circle(p,21,UI.DEEP,true,-1,true)
		draw_circle(p,19,CHOSEN,true,-1,true)
		draw_string(UI.bold,p+Vector2(-21,8),str(marked),HORIZONTAL_ALIGNMENT_CENTER,42,23,UI.DEEP)

func _tag(words: String, at: Vector2, tone: Color) -> void:
	draw_style_box(UI.style(Color("091424ef"),Color(tone,.55),6),Rect2(at,Vector2(54,26)))
	draw_string(UI.bold,at+Vector2(0,19),words,HORIZONTAL_ALIGNMENT_CENTER,54,16,tone)
