extends Control

const UI := preload("res://duel_theme.gd")
const Tabs := preload("res://collection_tabs.gd")
const C := preload("res://collection_ui.gd")
const Pet := preload("res://duel_pet.gd")

var net: Node
var front: Control
var active := ""
var busy := false
var notice: Label
var _session := 0
var content: Control
var _goddess_preview := false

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
	_goddess_preview = false
	show()
	_render()

func _switch(key: String) -> void:
	if key != active:
		front.action.emit(key)

func _field() -> String:
	if active == "pets":
		return "favoritePetId"
	return "favoriteBackId" if active == "backs" else "favoriteCardId"

func selected_pet() -> String:
	var id := str(front.profile.get("favoritePetId",""))
	return id if Pet.NAMES.has(id) else "truth"

func _render() -> void:
	UI.clear(self)
	content = UI.layer(self)
	UI.panel(content,UI.SCREEN,Color("09090b"),Color.TRANSPARENT,0)
	Tabs.draw_bar(content,active,_switch.bind("back"),_switch)
	notice = UI.text(content,"保存中…" if busy else "",Rect2(1190,14,380,76),20,UI.RED,true,true)
	if active == "pets":
		_pets()
		return
	var backs := active == "backs"
	var choices: Dictionary = UI.BACKS if backs else UI.RAY_CARDS
	var selected := str(front.profile.get(_field(),""))
	if not choices.has(selected):
		selected = choices.keys()[0]
	var i := 0
	for key in choices:
		var box := Rect2(44+305*i,235,290,470) if backs else Rect2(78+489*(i%3),139+361*floori(i/3.0),465,338)
		var art: Texture2D = UI.back_art(key) if backs else load("res://art/site/"+key+".jpg")
		_tile(key,choices[key],box,art,key==selected)
		i += 1

func _pets() -> void:
	var previews: Array[Pet] = []
	var selected := selected_pet()
	for key in Pet.NAMES:
		var x := 78 + 489 * previews.size()
		var tile := UI.panel(content,Rect2(x,216,465,600),C.CARD)
		tile.add_theme_stylebox_override("panel",_tile_style(key==selected,false))
		var stage := UI.panel(tile,Rect2(10,10,445,492),C.BG)
		stage.clip_children = CanvasItem.CLIP_CHILDREN_ONLY
		var glow := GradientTexture2D.new()
		glow.fill = GradientTexture2D.FILL_RADIAL
		glow.fill_from = Vector2(.5,.54)
		glow.fill_to = Vector2(1.18,.54)
		glow.gradient = Gradient.new()
		glow.gradient.colors = PackedColorArray([Color(Pet.ACCENTS[key],.35),Color(Pet.ACCENTS[key],0)])
		UI.picture(stage,glow,Rect2(Vector2.ZERO,stage.size)).stretch_mode = TextureRect.STRETCH_SCALE
		var pet := Pet.new()
		pet.name = "Preview_" + key
		UI.place(stage,pet,Rect2(30,53,385,385))
		pet.setup(key)
		pet.set_goddess(_goddess_preview)
		previews.append(pet)
		C.line(tile,Pet.NAMES[key],Rect2(29,511,190,77),29,Color.WHITE,true)
		var use := C.button(content,"使用中" if key==selected else "使用",Rect2(x+293,736,146,59),_choose.bind(key),C.BUTTON,Color.WHITE,23)
		use.name = "Use_" + key
		if key == selected:
			use.disabled = true
			use.add_theme_stylebox_override("disabled",UI.style(Tabs.ACCENT,Tabs.ACCENT,10))
			use.add_theme_color_override("font_disabled_color",Color.WHITE)
	C.line(content,"轻点桌宠即可互动",Rect2(81,130,540,61),23,Color("c4c4ce"))
	var mode := C.button(content,"恢复普通状态" if _goddess_preview else "预览女神化",Rect2(1146,130,195,61),func():
		_goddess_preview = not _goddess_preview
		for pet in previews:
			pet.set_goddess(_goddess_preview)
	)
	mode.name = "PetMode"
	mode.pressed.connect(func(): mode.text = "恢复普通状态" if _goddess_preview else "预览女神化")
	C.button(content,"预览受击",Rect2(1357,130,164,61),func():
		for pet in previews:
			pet.react("hit",2)
	).name = "PetHit"

func _tile_style(selected: bool, hovered: bool) -> StyleBoxFlat:
	var edge := Tabs.ACCENT if selected else Color("a1a1aa" if hovered else "34343d")
	var style := UI.style(Color("1a1a20"),edge,18,4 if selected else 2)
	if selected:
		style.shadow_color = Color("dc26264a")
		style.shadow_size = 20
	return style

func _tile(key: String, title: String, box: Rect2, art: Texture2D, selected: bool) -> void:
	var tile := UI.button(content,"",box,_choose.bind(key))
	tile.name = "Use_" + key
	tile.disabled = selected or busy
	for state in ["normal","hover","pressed","disabled"]:
		tile.add_theme_stylebox_override(state,_tile_style(selected,state in ["hover","pressed"]))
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
	if field == "favoritePetId" and result.get(field) != id:
		notice.text = "当前服务器暂不支持桌宠设置" if not result.has(field) else "未能确认设置，请重试。"
		return
	front.profile[field] = id
	if field == "favoriteBackId":
		UI.use_back(id)
	_render()
