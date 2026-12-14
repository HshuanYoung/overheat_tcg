extends Control

# The open panel is a seat and a category, never a saved list of effects.
# When the board receives a new projection, refresh both counts and rows.
const UI := preload("res://duel_theme.gd")
const RULE := Color("d7c0ff")
const COIN := Color("ffda89")
const WIDTH := 884
signal opening

var viewing_side := -1
var wealth := false
var players: Array = []
var seats: Array = []
var modal: Control
var list: ScrollContainer
var controls: Control
var bounds := Rect2()

func _ready() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	size = UI.SCREEN.size
	controls = UI.layer(self)

func refresh(data: Dictionary, labels: Array) -> void:
	var previous: Dictionary = players[viewing_side].get("status",{}) if viewing_side >= 0 else {}
	players = data.players
	seats = labels
	UI.clear(controls)
	if data.done or data.step in ["order","first","rps","mulligan"]:
		close()
		return
	for side in 2:
		var value: Dictionary = players[side].get("status",{})
		if value.is_empty():
			continue
		var rules := int(value.get("rules",[]).size())
		var coins := int(value.get("wealth",0))
		var center := Vector2(88,738) if side == 0 else Vector2(1520,116)
		_badge(side,false,rules,center - Vector2(36,0))
		_badge(side,true,coins,center + Vector2(36,0))
	if viewing_side >= 0 and previous != players[viewing_side].get("status",{}):
		_render()

func _badge(side: int, money: bool, count: int, center: Vector2) -> void:
	var box := Rect2(center - Vector2(34,28),Vector2(68,56))
	var key := UI.button(controls,"",box,show_for.bind(side,money))
	if count == 0:
		key.modulate = Color("cbd4dfbb")
	key.name = ("Wealth" if money else "Rules") + str(side)
	key.tooltip_text = str(seats[side]) + ("财富指示物" if money else "全局影响") + " · " + str(count)
	var color := COIN if money else RULE
	var bg := Color("3d2a12") if money else Color("292040")
	key.add_theme_stylebox_override("normal",UI.style(bg,Color(color,.68),11))
	key.add_theme_stylebox_override("hover",UI.style(bg.lightened(.13),color,11,2))
	key.add_theme_stylebox_override("pressed",UI.style(bg.darkened(.22),color,11,2))
	var icon := Control.new()
	icon.mouse_filter = MOUSE_FILTER_IGNORE
	UI.place(key,icon,Rect2(6,14,28,28))
	icon.draw.connect(_draw_icon.bind(icon,money))
	UI.text(key,str(count),Rect2(33,0,32,56),23 if count < 100 else 16,color,true,true)

func _draw_icon(icon: Control, money: bool) -> void:
	var c := Vector2(14,14)
	if money:
		for y in [18,13,8]:
			icon.draw_set_transform(Vector2(14,y),0,Vector2(1,.45))
			icon.draw_circle(Vector2.ZERO,11,Color("624116"))
			icon.draw_circle(Vector2.ZERO,11,COIN,false,2.4,true)
		icon.draw_set_transform(Vector2.ZERO)
		for x in [3,25]:
			icon.draw_line(Vector2(x,8),Vector2(x,18),COIN,1.8,true)
	else:
		icon.draw_circle(c,12,RULE,false,2.0,true)
		icon.draw_line(c-Vector2(12,0),c+Vector2(12,0),RULE,1.8,true)
		icon.draw_set_transform(c,0,Vector2(.47,1))
		icon.draw_circle(Vector2.ZERO,12,RULE,false,2.5,true)
		icon.draw_set_transform(Vector2.ZERO)

func close() -> void:
	viewing_side = -1
	if is_instance_valid(modal):
		modal.hide()
		modal.queue_free()
	modal = null
	list = null

func show_for(side: int, money: bool) -> void:
	opening.emit()
	close()
	viewing_side = side
	wealth = money
	_render()

func _line(parent: Control, words: String, color: Color, points: int, strong := false) -> void:
	var label := Label.new()
	label.text = words
	label.size_flags_horizontal = SIZE_EXPAND_FILL
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.add_theme_font_override("font",UI.bold if strong else UI.body)
	label.add_theme_font_size_override("font_size",points)
	label.add_theme_color_override("font_color",color)
	label.add_theme_constant_override("line_spacing",4)
	parent.add_child(label)

func _render() -> void:
	var offset := 0
	if is_instance_valid(modal):
		offset = list.scroll_vertical
		modal.hide()
		modal.queue_free()
	modal = UI.layer(self)
	modal.mouse_filter = MOUSE_FILTER_STOP
	modal.z_index = 32
	modal.gui_input.connect(_outside)
	UI.panel(modal,UI.SCREEN,Color("030817ad"),Color.TRANSPARENT,0)
	var status: Dictionary = players[viewing_side].get("status",{})
	var rows: Array = status.get("contributions" if wealth else "rules",[])
	var color := COIN if wealth else RULE
	bounds = Rect2(358,147,WIDTH,606)
	var panel := UI.panel(modal,bounds,Color("101c2d"),Color(color,.58),21)
	UI.text(panel,seats[viewing_side],Rect2(39,21,114,70),27,UI.ICE,true)
	var rules := "全局影响  %d"%status.get("rules",[]).size()
	var coins := "财富指示物  %d"%int(status.get("wealth",0))
	UI.button(panel,rules,Rect2(166,24,219,62),show_for.bind(viewing_side,false),Color.TRANSPARENT if wealth else RULE,22)
	UI.button(panel,coins,Rect2(399,24,233,62),show_for.bind(viewing_side,true),COIN if wealth else Color.TRANSPARENT,22)
	UI.button(panel,"关闭",Rect2(721,24,125,62),close,Color.TRANSPARENT,22)
	UI.panel(panel,Rect2(35,105,814,1),Color(color,.34))
	list = ScrollContainer.new()
	list.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	list.scroll_deadzone = 8
	UI.place(panel,list,Rect2(38,126,810,452))
	var column := VBoxContainer.new()
	column.size_flags_horizontal = SIZE_EXPAND_FILL
	column.add_theme_constant_override("separation",13)
	list.add_child(column)
	if rows.is_empty():
		_line(column,"当前没有财富指示物" if wealth else "当前没有生效的玩家规则",UI.PALE,23)
	for entry in rows:
		if wealth:
			var who := str(entry.name)
			if entry.get("target",""):
				who += "  →  " + str(entry.target)
			_line(column,who+"    +%d"%int(entry.value),COIN,25,true)
			if entry.get("location",""):
				_line(column,str(entry.location),UI.PALE,21)
		else:
			_line(column,str(entry.description),UI.ICE,24,true)
			for source in entry.sources:
				var seat: String = seats[viewing_side if source.own else 1-viewing_side]
				var where := str(source.get("location",""))
				var suffix := "  ·  " + where if where else ""
				_line(column,seat+"  ·  "+str(source.name)+suffix,RULE,21)
		var sep := HSeparator.new()
		sep.add_theme_stylebox_override("separator",UI.style(Color("314459"),Color.TRANSPARENT,0))
		sep.custom_minimum_size.y = 3
		column.add_child(sep)
	column.minimum_size_changed.connect(_fit.bind(panel,column))
	_fit.call_deferred(panel,column)
	list.set_deferred("scroll_vertical",offset)

func _fit(panel: Panel, column: VBoxContainer) -> void:
	if not is_instance_valid(panel) or not modal or panel.get_parent() != modal:
		return
	var height := clampf(column.get_combined_minimum_size().y + 12,106,452)
	list.size.y = height
	bounds.size.y = height + 154
	bounds.position.y = floorf((900 - bounds.size.y) / 2)
	panel.position = bounds.position
	panel.size = bounds.size

func _outside(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT and event.pressed and not bounds.has_point(event.position):
		modal.accept_event()
		close()
