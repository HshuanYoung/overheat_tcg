extends RefCounted

const UI := preload("res://duel_theme.gd")
const BG := Color("09090b")
const CARD := Color("18181b")
const BUTTON := Color("27272a")
const EDGE := Color("35353b")
const MUTED := Color("a1a1aa")
const RED := Color("dc2626")
const CYAN := Color("67e8f9")
const ERROR := Color("fda4af")
const GLYPHS := {
	"新建":"M4 12H20 M12 4V20",
	"重命名":"M4 16L16 4Q18 2 20 4Q22 6 20 8L8 20L3 21Z M14 6L18 10 M12 21H21",
	"保存":"M4 3H16L21 8V20Q21 21 20 21H4Q3 21 3 20V4Q3 3 4 3Z M7 3V9H16V3 M7 21V14H17V21",
	"清空":"M4 12L13 3L21 11L12 20H8L3 15Q2 14 4 12Z M8 8L16 16 M12 20H21",
	"删除":"M3 6H21 M9 6V3H15V6 M5 6L6 20Q6 21 7 21H17Q18 21 18 20L19 6 M10 10V17 M14 10V17",
	"打乱":"M3 5H5Q8 5 10 9 M14 15Q16 19 19 19H21 M18 16L21 19 18 22 M3 19H5C11 19 12 5 19 5H21 M18 2L21 5 18 8",
	"排序":"M3 5H20 M3 12H13 M3 19H8 M18 10V21 M14 17L18 21 22 17",
	"导入":"M3 15V19Q3 21 5 21H19Q21 21 21 19V15 M12 3V15 M7 10L12 15 17 10",
	"分享":"M8 10L16 6 M8 14L16 18 M2 12A3 3 0 1 0 8 12A3 3 0 1 0 2 12 M16 5A3 3 0 1 0 22 5A3 3 0 1 0 16 5 M16 19A3 3 0 1 0 22 19A3 3 0 1 0 16 19",
	"发布":"M3 15V19Q3 21 5 21H19Q21 21 21 19V15 M12 3V15 M7 8L12 3 17 8"
}
static var glyphs := {}

static func action_icon(parent: Control, action: String, box: Rect2, color: Color) -> void:
	if not glyphs.has(action):
		var image:=Image.new()
		var svg:='<svg width="24" height="24" xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="white" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" d="%s"/></svg>'%GLYPHS[action]
		image.load_svg_from_string(svg,3.0)
		glyphs[action]=ImageTexture.create_from_image(image)
	UI.picture(parent,glyphs[action],box).modulate=color

static func button(parent: Control, label: String, box: Rect2, action: Callable, fill := BUTTON, ink := Color.WHITE, font_size := 21) -> Button:
	var b := UI.button(parent,label,box,action,fill,font_size)
	for state in ["font_color","font_hover_color","font_pressed_color","font_focus_color"]:
		b.add_theme_color_override(state,ink)
	b.add_theme_color_override("font_disabled_color",Color("77777f"))
	b.add_theme_stylebox_override("normal",UI.style(fill,fill.lightened(.06),10))
	b.add_theme_stylebox_override("hover",UI.style(fill.lightened(.12),fill.lightened(.28),10))
	b.add_theme_stylebox_override("pressed",UI.style(fill.darkened(.12),fill,10))
	b.add_theme_stylebox_override("disabled",UI.style(Color("202023"),EDGE,10))
	return b

static func line(parent: Control, label: String, box: Rect2, font_size := 20, ink := Color.WHITE, strong := false, center := false) -> Label:
	var node := UI.text(parent,"",box,font_size,ink,strong,center)
	node.autowrap_mode = TextServer.AUTOWRAP_OFF
	node.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	node.text = label
	return node

static func field(parent: Control, box: Rect2, hint: String, value := "", limit := 80) -> LineEdit:
	var edit := LineEdit.new()
	edit.text = value
	edit.placeholder_text = hint
	edit.max_length = limit
	edit.clear_button_enabled = true
	edit.add_theme_font_override("font",UI.body)
	edit.add_theme_font_size_override("font_size",20)
	for state in ["normal","focus"]:
		var style := UI.style(BG,RED if state=="focus" else EDGE,9)
		style.content_margin_left = 12
		style.content_margin_right = 10
		edit.add_theme_stylebox_override(state,style)
	edit.text_submitted.connect(func(_text):edit.release_focus())
	UI.place(parent,edit,box)
	return edit

static func selector(parent: Control, box: Rect2, options: Dictionary, active: String, changed: Callable) -> OptionButton:
	var node := OptionButton.new()
	node.fit_to_longest_item = false
	node.clip_text = true
	node.alignment = HORIZONTAL_ALIGNMENT_LEFT
	node.add_theme_font_override("font",UI.bold)
	node.add_theme_font_size_override("font_size",19)
	var popup := node.get_popup()
	popup.add_theme_font_override("font",UI.body)
	popup.add_theme_font_size_override("font_size",21)
	popup.add_theme_constant_override("v_separation",16)
	popup.add_theme_stylebox_override("panel",UI.style(CARD,EDGE,8))
	for key in ["normal","hover","pressed"]:
		var style := UI.style(BG if key=="normal" else BUTTON,EDGE,8)
		style.content_margin_left = 12
		style.content_margin_right = 12
		node.add_theme_stylebox_override(key,style)
	var keys := options.keys()
	for key in keys:
		node.add_item(options[key])
	node.select(maxi(0,keys.find(active)))
	node.item_selected.connect(func(index): changed.call(keys[index]))
	UI.place(parent,node,box)
	return node

static func scroll(parent: Control, box: Rect2, height: int) -> ScrollContainer:
	var view := ScrollContainer.new()
	view.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	view.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_RESERVE
	view.scroll_deadzone = 9
	view.get_v_scroll_bar().custom_minimum_size.x = 14
	UI.place(parent,view,box)
	var canvas := Control.new()
	canvas.mouse_filter = Control.MOUSE_FILTER_PASS
	canvas.custom_minimum_size = Vector2(box.size.x-18,height)
	view.add_child(canvas)
	return view

static func shade(parent: Control) -> Control:
	var overlay := UI.layer(parent)
	overlay.mouse_filter = Control.MOUSE_FILTER_STOP
	UI.panel(overlay,UI.SCREEN,Color("000000dc"),Color.TRANSPARENT,0)
	return overlay

static func toast(parent: Control, message: String, color := Color.WHITE) -> void:
	if message.is_empty():
		return
	for child in parent.get_children():
		if child.has_meta("collection_notice"):
			child.hide()
			child.queue_free()
	var width := clampf(UI.bold.get_string_size(message,HORIZONTAL_ALIGNMENT_LEFT,-1,21).x+62,230,1300)
	var note := UI.panel(parent,Rect2((1600-width)/2,791,width,68),Color("232329f9"),color.darkened(.47),14)
	note.set_meta("collection_notice",true)
	note.z_index=5
	line(note,message,Rect2(18,0,width-36,68),21,color,true,true)
	var tween := note.create_tween()
	tween.tween_interval(2.2)
	tween.tween_property(note,"modulate:a",0.0,.18)
	tween.tween_callback(note.queue_free)
