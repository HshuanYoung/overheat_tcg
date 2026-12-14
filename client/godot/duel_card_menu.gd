extends Panel

const UI := preload("res://duel_theme.gd")
const COLORS := {
	"play":Color("facc15"), "activate":Color("22c55e"), "attack":Color("ef4444"),
	"alliance":Color("ef4444"), "defend":Color("3b82f6"), "inspect":Color("9333ea"),
	"discard":Color("dc2626"), "query":Color("f27d26")
}
const VERBS := {
	"play":"出牌", "activate":"发动", "attack":"攻击", "alliance":"联军", "defend":"防御",
	"inspect":"详情", "discard":"弃置", "query":"选择"
}
const WIDTH := 226
const STRIDE := 59
signal choose(option: Dictionary)
signal detail
var first: Button

func open(anchor: Rect2, options: Array, can_pair: bool, reduced: bool) -> void:
	var entries := options.duplicate()
	if can_pair:
		for op in options:
			if op.kind == "attack" and not op.get("noAlliance",false):
				entries.append({"kind":"alliance", "id":op.id})
				break
	entries.append({"kind":"inspect"})
	var area := Rect2(8, 8, 1584, 884)
	size = Vector2(WIDTH, mini(6,entries.size())*STRIDE + 22)
	var x := anchor.end.x + 11
	if x + size.x > area.end.x:
		x = anchor.position.x - size.x - 11
	position = Vector2(clampf(x,8,area.end.x-size.x), clampf(anchor.get_center().y-size.y*.5,area.position.y,area.end.y-size.y))
	add_theme_stylebox_override("panel",UI.style(Color("18181bf8"),Color("ffffff35"),23))
	var buttons: Control = self
	if entries.size() > 6:
		var scroll := ScrollContainer.new()
		UI.place(self,scroll,Rect2(0,8,size.x,size.y-16))
		buttons = Control.new()
		buttons.custom_minimum_size = Vector2(WIDTH-18,entries.size()*STRIDE+18)
		scroll.add_child(buttons)
	var counts := {}
	for action in entries:
		counts[action.kind] = int(counts.get(action.kind,0))+1
	var seen := {}
	for i in entries.size():
		var entry: Dictionary = entries[i]
		var kind := str(entry.kind)
		var tint: Color = COLORS.get(kind, COLORS.query)
		var title := str(VERBS.get(kind,"选择"))
		var has_detail: bool = counts[kind] > 1
		if has_detail:
			seen[kind] = int(seen.get(kind,0))+1
			var suffix := str(entry.get("desc","")).replace("\n"," ")
			if suffix.is_empty():
				suffix = str(entry.get("name",""))
			title += " %d  %s" % [int(seen[kind]), suffix.left(6) + ("…" if suffix.length() > 6 else "")]
		var handler := detail.emit if kind == "inspect" else choose.emit.bind(entry)
		var box := Rect2(13,14+i*STRIDE,WIDTH-(36 if entries.size() > 6 else 26),50)
		var node := UI.button(buttons,title,box,handler,tint,16 if has_detail else 22)
		node.set_meta("kind",kind)
		node.set_meta("choice_id",int(entry.get("id",0)))
		node.tooltip_text = str(entry.get("desc","")) if has_detail else ""
		if i == 0:
			first = node
		var ink := Color("121212") if kind in ["play","query"] else Color.WHITE
		for key in ["font_color","font_pressed_color","font_hover_color","font_focus_color"]:
			node.add_theme_color_override(key,ink)
		for key in ["normal","hover","pressed","focus"]:
			var bg := tint.lightened(.10) if key == "hover" else (tint.darkened(.18) if key == "pressed" else tint)
			if key == "focus":
				bg = Color.TRANSPARENT
			node.add_theme_stylebox_override(key,UI.style(bg, Color("ffffff45"),25))
	if not reduced:
		modulate.a = 0
		var entry_motion := create_tween().set_parallel().set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
		entry_motion.tween_property(self,"modulate:a",1.0,.12)
		entry_motion.tween_property(self,"position:y",position.y,.15).from(position.y+12)
