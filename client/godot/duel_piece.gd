extends Button

const UI := preload("res://duel_theme.gd")
const Lane := preload("res://duel_lane.gd")
const Icons := preload("res://duel_icons.gd")
const TARGET := Color("facc15")
const CHOSEN := Color("f27d26")
const TONES := {"BLUE":Color("84c5ff"), "GREEN":Color("7be6b8"), "YELLOW":Color("ffdc7b"),
	"RED":Color("ff9586"), "WHITE":Color("ecedff")}
var card: Dictionary
var printed_info: Dictionary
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
	printed_info = printed
	boost = bonus(info, printed)
	texture = UI.sleeve if card.get("faceDown",false) else UI.face(card)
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

func _has_keyword(field: String, marker: String) -> bool:
	if card.has(field):
		return bool(card.get(field,false))
	if printed_info.get(field,false):
		return true
	if marker in str(card.get("desc","")):
		return true
	for effect in card.get("influences",[]):
		if marker in str(effect.get("description","")):
			return true
	return false

func _keywords() -> Array[Dictionary]:
	var badges: Array[Dictionary] = []
	if card.get("faceDown",false):
		return badges
	if _has_keyword("rush","【速攻】"):
		badges.append({"text":"速","bg":Color("4a0d4af0"),"edge":Color("e9d5ff")})
	if _has_keyword("annihilation","【歼灭】"):
		badges.append({"text":"歼","bg":Color("4a0d4af0"),"edge":Color("e9d5ff")})
	if _has_keyword("shenyi","【神依】"):
		badges.append({"text":"神","bg":Color("4a0d4af0"),"edge":Color("e9d5ff")})
	if _has_keyword("heroic","【英勇】"):
		badges.append({"text":"勇","bg":Color("4a0d4af0"),"edge":Color("e9d5ff")})
	if card.get("zone") == "unit" and card.get("blocked",false):
		badges.append({"text":"禁","bg":Color("7f1d1df2"),"edge":Color("fca5a5")})
	return badges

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
		var stat_y := size.y-30.0 if mine else 4.0
		var dmg_box := Rect2(3.0,stat_y,36.0,26.0)
		draw_style_box(UI.style(Color("050c19eb"),Color("ef4444a8"),6),dmg_box)
		draw_string(UI.bold,dmg_box.position+Vector2(0,19.0),str(int(card.damage)),HORIZONTAL_ALIGNMENT_CENTER,dmg_box.size.x,18,Color("ff9378"))
		var pwr_w := 56.0 if size.x >= 145.0 else 48.0
		var pwr_box := Rect2(size.x-pwr_w-3.0,stat_y,pwr_w,26.0)
		draw_style_box(UI.style(Color("050c19eb"),Color("7be6b8aa") if boost else Color("60a5faa8"),6),pwr_box)
		var pwr_text := str(int(card.power))
		var pwr_pts := 14 if pwr_text.length() >= 5 else 17
		draw_string(UI.bold,pwr_box.position+Vector2(0,19.0 if pwr_pts >= 16 else 18.0),pwr_text,HORIZONTAL_ALIGNMENT_CENTER,pwr_box.size.x,pwr_pts,UI.GREEN if boost else UI.ICE)
		if role:
			Lane.emblem(self,Vector2(15,14 if mine else size.y-14),role=="防守",20)
	elif hand and mine and in_hand:
		var dot := Vector2(13,15)
		draw_circle(dot,19,Color("fff3d2"),true,-1,true)
		draw_circle(dot,16,Color("c22920"),true,-1,true)
		draw_string(UI.bold,dot+Vector2(-16,8),str(int(card.cost)),HORIZONTAL_ALIGNMENT_CENTER,32,21,Color.WHITE)
	if card.get("godMark",false):
		var mark_r := minf(10.5,size.x*0.13)
		var mark_y := (mark_r + 4.5) if (not mine and not hand) else (size.y - mark_r - 4.5)
		Icons.draw_god_mark(self,Vector2(size.x*.5,mark_y),mark_r)
	if size.x >= 60.0:
		var badges := _keywords()
		var badge_size := 22.0
		for i in badges.size():
			var item := badges[i]
			var bx := size.x - badge_size - 3.0
			var by := (size.y - badge_size - 4.0 - i * (badge_size + 3.0)) if (unit and not mine) else (4.0 + i * (badge_size + 3.0))
			var b_rect := Rect2(bx,by,badge_size,badge_size)
			draw_style_box(UI.style(item.bg,item.edge,5,1),b_rect)
			draw_string(UI.bold,b_rect.position+Vector2(0,16.5),str(item.text),HORIZONTAL_ALIGNMENT_CENTER,badge_size,14,Color.WHITE)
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
