extends Control

const UI := preload("res://duel_theme.gd")
const Tabs := preload("res://collection_tabs.gd")

var net: Node
var front: Control
var active := ""
var busy := false
var notice: Label
var _session := 0
var content: Control

func setup(session: Node, lobby: Control) -> void:
	net = session
	front = lobby
	size = UI.SCREEN.size
	mouse_filter = Control.MOUSE_FILTER_STOP
	hide()

func close() -> void:
	_session += 1
	busy = false
	active = ""
	hide()
	UI.clear(self)

func open(key: String) -> void:
	active = key
	show()
	_render()

func _switch(key: String) -> void:
	if key != active:
		front.action.emit(key)

func _field() -> String:
	return "favoriteBackId" if active == "backs" else "favoriteCardId"

func _render() -> void:
	UI.clear(self)
	content = UI.layer(self)
	UI.panel(content,UI.SCREEN,Color("09090b"),Color.TRANSPARENT,0)
	Tabs.draw_bar(content,active,_switch.bind("back"),_switch)
	var backs := active == "backs"
	var choices: Dictionary = UI.BACKS if backs else UI.RAY_CARDS
	var selected := str(front.profile.get(_field(),""))
	if not choices.has(selected):
		selected = choices.keys()[0]
	notice = UI.text(content,"保存中…" if busy else "",Rect2(1190,14,380,76),20,UI.RED,true,true)
	var i := 0
	for key in choices:
		var box := Rect2(44+305*i,235,290,470) if backs else Rect2(78+489*(i%3),139+361*floori(i/3.0),465,338)
		var art: Texture2D = UI.back_art(key) if backs else load("res://art/site/"+key+".jpg")
		_tile(key,choices[key],box,art,key==selected)
		i += 1

func _tile(key: String, title: String, box: Rect2, art: Texture2D, selected: bool) -> void:
	var tile := UI.button(content,"",box,_choose.bind(key))
	tile.name = "Use_" + key
	tile.disabled = selected or busy
	for state in ["normal","hover","pressed","disabled"]:
		var edge := Tabs.ACCENT if selected else Color("34343d" if state in ["normal","disabled"] else "a1a1aa")
		var style := UI.style(Color("1a1a20"),edge,18,4 if selected else 2)
		if selected:
			style.shadow_color = Color("dc26264a")
			style.shadow_size = 20
		tile.add_theme_stylebox_override(state,style)
	var w := box.size.x
	var h := box.size.y
	var art_box := Rect2(10,10,w-20,h-88)
	var clip := UI.panel(tile,art_box,Color("0e0e10"),Color.TRANSPARENT,11)
	clip.clip_children = CanvasItem.CLIP_CHILDREN_ONLY
	var pic := UI.picture(clip,art,Rect2(Vector2.ZERO,art_box.size))
	pic.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	if not selected:
		pic.modulate = Color("ceced3")
		tile.mouse_entered.connect(func(): pic.modulate = Color.WHITE)
		tile.mouse_exited.connect(func(): pic.modulate = Color("ceced3"))
	UI.text(tile,title,Rect2(20,h-74,w-143,67),25,Color.WHITE,true)
	UI.panel(tile,Rect2(w-120,h-62,101,44),Tabs.ACCENT if selected else Color("33333b"),Color.TRANSPARENT,11)
	UI.text(tile,"使用中" if selected else "使用",Rect2(w-120,h-62,101,44),21,Color.WHITE,true,true)

func _choose(id: String) -> void:
	if busy or not visible:
		return
	var field := _field()
	var generation := _session
	var owner := str(net.account)
	busy = true
	notice.text = "保存中…"
	var result: Dictionary = await net.api("/api/user/profile",{field:id},"PUT")
	if generation != _session or not net.authenticated or str(net.account) != owner:
		return
	busy = false
	if not result.get("success",false):
		notice.text = str(result.get("error","未能确认设置，请重试。"))
		return
	front.profile[field] = id
	if field == "favoriteBackId":
		UI.use_back(id)
	_render()
