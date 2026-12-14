extends Control

const UI := preload("res://duel_theme.gd")
const RED := Color("f6374e")
const MENU := [
	["battle_menu", "对战模式", "匹配对手或邀请好友", ["battle", "friend"]],
	["practice_menu", "练习模式", "人机对战与沙盒练习", ["practice", "sandbox"]],
	["store", "卡牌商店", "开卡包，扩充收藏", []],
	["collection", "我的收藏", "管理卡组、卡牌与外观", ["library", "inventory", "backs", "ray"]],
	["square", "套牌广场", "浏览与复制玩家套牌", []]
]
const TITLES := {
	"battle":"匹配模式", "friend":"好友约战", "practice":"人机对战", "sandbox":"沙盒模式",
	"store":"卡牌商店", "square":"套牌广场", "library":"我的卡组", "inventory":"所有卡牌",
	"backs":"卡背样式", "ray":"雷亚收藏", "resume":"继续对局"
}
# Small monochrome icons, rasterized once at 3x for the desktop and mobile HUD.
const GLYPHS := {
	"battle_menu":"M3 3L8 4 18 14 14 18 4 8Z M13 19L19 13 M16 16L21 21 M4 20L10 14 M4 14L10 20 M14 7L17 4 21 3 20 8 17 11",
	"practice_menu":"M4 8Q4 6 6 6H18Q20 6 20 8V18Q20 20 18 20H6Q4 20 4 18Z M12 6V2H9 M2 11V15 M22 11V15 M9 11V14 M15 11V14 M10 17H14",
	"store":"M4 6H20L21 19Q21 21 19 21H5Q3 21 3 19Z M8 9V6A4 4 0 0 1 16 6V9 M9 13Q12 17 15 13",
	"collection":"M3 4H7V20H3Z M10 4H13V20H10Z M15.5 5L18.5 4 22 19 19 20Z",
	"square":"M6 5H18V19H6Z M2 7V17 M22 7V17 M12 9L14 12 12 15 10 12Z",
	"burger":"M3 5H21 M3 12H21 M3 19H21", "close":"M5 5L19 19 M19 5L5 19",
	"down":"M5 9L12 16 19 9", "right":"M9 5L16 12 9 19", "up":"M5 15L12 8 19 15",
	"back":"M20 12H4 M11 5L4 12 11 19", "resume":"M6 3L20 12 6 21Z",
	"user":"M8 8A4 4 0 1 0 16 8A4 4 0 1 0 8 8 M4 21Q4 15 12 15Q20 15 20 21",
	"coin":"M3 12A9 9 0 1 0 21 12A9 9 0 1 0 3 12 M12 7L15 12 12 17 9 12Z",
	"tick":"M4 12L9 17 20 6", "plus":"M4 12H20 M12 4V20"
}
static var _icons := {}
signal action(key: String)
var net: Node
var notice: Label
var registering := false
var registration_enabled := true
var switch_button: Button
var fields := {}
var busy := false
var panel: Panel
var active := ""
var profile := {}
var resume_id := ""
var expanded := ""
var account_panel: Control
var _home_menu: Control

static func icon(parent: Control, key: String, box: Rect2, tint := Color.WHITE) -> TextureRect:
	if not _icons.has(key):
		var image := Image.new()
		var svg := '<svg width="24" height="24" xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="white" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" d="%s"/></svg>' % GLYPHS[key]
		image.load_svg_from_string(svg, 3.0)
		_icons[key] = ImageTexture.create_from_image(image)
	var layer := UI.picture(parent, _icons[key], box)
	layer.modulate = tint
	return layer

static func button(parent: Control, key: String, title: String, box: Rect2, command: Callable, accent := false, points := 24) -> Button:
	var control := UI.button(parent, title, box, command, Color.TRANSPARENT, points)
	control.set_meta("nav_action",key)
	control.name = key
	control.add_theme_font_override("font",UI.bold)
	for state in ["normal","hover","pressed"]:
		var fill := Color("dc233c") if accent else Color("202128")
		if state == "hover":
			fill = fill.lightened(.13)
		elif state == "pressed":
			fill = fill.darkened(.18)
		control.add_theme_stylebox_override(state,UI.style(fill,Color("ffffff20"),15))
	control.add_theme_stylebox_override("disabled",UI.style(Color("1d1e24"),Color("ffffff0c"),15))
	return control

func setup(session: Node) -> void:
	net = session
	size = UI.SCREEN.size
	mouse_filter = Control.MOUSE_FILTER_STOP

func _scene(image: String) -> void:
	UI.clear(self)
	account_panel = null
	_home_menu = null
	panel = null
	show()
	UI.panel(self, UI.SCREEN, Color("08080d"), Color.TRANSPARENT, 0)
	var home := image != "login" and not active
	var bg := UI.picture(self,load("res://art/site/"+image+".jpg"),Rect2(358,0,1242,900) if home else UI.SCREEN)
	bg.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	if home:
		bg.modulate = Color("d7d1d9")
	elif active:
		bg.modulate = Color("ffffff3f")
	var gradient := GradientTexture2D.new()
	gradient.gradient = Gradient.new()
	gradient.gradient.colors = PackedColorArray([Color("08080d"),Color("08080d"),Color("0f0c16a4"),Color("0c091218")])
	gradient.gradient.offsets = PackedFloat32Array([0.0,0.23,0.44,0.76])
	UI.picture(self,gradient,UI.SCREEN).stretch_mode = TextureRect.STRETCH_SCALE
	var vignette := GradientTexture2D.new()
	vignette.fill_to = Vector2.DOWN
	vignette.gradient = Gradient.new()
	vignette.gradient.colors = PackedColorArray([Color("07070dbc"), Color("07070d00"), Color("07070d00"), Color("07070ddc")])
	vignette.gradient.offsets = PackedFloat32Array([0.0,0.27,0.72,1.0])
	UI.picture(self,vignette,UI.SCREEN).stretch_mode = TextureRect.STRETCH_SCALE
	if not active:
		for i in 3:
			var slash := UI.panel(self,Rect2(77+i*14,44,9,33),RED,Color.TRANSPARENT,0)
			slash.rotation = .33
		var logo := UI.text(self,"OVERHEAT",Rect2(128,21,410,74),44,Color.WHITE,true)
		logo.add_theme_font_override("font",UI.crest)
	notice = UI.text(self,"",Rect2(290,839,1020,60),22,UI.GOLD,true,true)
	notice.add_theme_color_override("font_shadow_color",Color.BLACK)
	notice.add_theme_constant_override("shadow_outline_size",5)

static func field(parent: Control, rect: Rect2, hint: String, secret := false) -> LineEdit:
	var edit := LineEdit.new()
	UI.place(parent,edit,rect)
	edit.placeholder_text = hint
	edit.secret = secret
	edit.max_length = 128
	edit.add_theme_font_override("font",UI.body)
	edit.add_theme_font_size_override("font_size",23)
	for key in ["normal","focus"]:
		var style := UI.style(Color("0e1724ed"),UI.LINE if key=="normal" else UI.GOLD,7)
		style.content_margin_left = 17
		edit.add_theme_stylebox_override(key,style)
	return edit

func login(create := false, message := "") -> void:
	busy = false
	active = ""
	expanded = ""
	profile = {}
	resume_id = ""
	registering = create
	fields.clear()
	_scene("login")
	var frame := UI.panel(self,Rect2(98,151 if create else 215,523,612 if create else 489),Color("0b101aef"),Color("434551"))
	UI.panel(frame,Rect2(0,0,115,5),RED,Color.TRANSPARENT,0)
	UI.text(frame,"注册账号" if create else "账号登录",Rect2(45,27,425,72),38,UI.ICE,true)
	fields.username = field(frame,Rect2(45,118,433,61),"用户名" if create else "用户名或邮箱")
	fields.password = field(frame,Rect2(45,197,433,61),"密码",true)
	var offset := 0
	if create:
		fields.email = field(frame,Rect2(45,276,433,61),"邮箱")
		fields.verificationCode = field(frame,Rect2(45,355,232,61),"验证码")
		UI.button(frame,"发送验证码",Rect2(288,355,190,61),_auth.bind(true),Color.TRANSPARENT,21)
		offset = 152
	var last: LineEdit = fields.verificationCode if create else fields.password
	last.text_submitted.connect(func(_s): _auth(false))
	UI.button(frame,"注册并登录" if create else "登   录",Rect2(45,291+offset,433,65),_auth.bind(false),UI.GOLD,26)
	switch_button=UI.button(frame,"返回登录" if create else "注册新账号",Rect2(45,374+offset,433,57),_switch)
	if not create and not registration_enabled:
		switch_button.text="邮箱注册暂未开放"
		switch_button.disabled=true
	notice = UI.text(self,message,Rect2(72,767,614,61),21,UI.RED,false,true)

func _switch() -> void:
	if not busy and (registering or registration_enabled):
		login(not registering)

func check_registration() -> void:
	var version: Dictionary=await net.api("/api/version")
	if version.get("registrationEnabled",true) or net.token:
		return
	registration_enabled=false
	if registering and not busy:
		login(false,"本站暂时关闭邮箱注册，请使用已有账号登录。")
	elif is_instance_valid(switch_button) and not registering:
		switch_button.text="邮箱注册暂未开放"
		switch_button.disabled=true

func _auth(code: bool) -> void:
	if busy:
		return
	var body := {}
	for key in fields:
		if code and key=="verificationCode":
			continue
		body[key] = fields[key].text if key=="password" else fields[key].text.strip_edges()
		if not body[key]:
			notice.text = "请填写完整信息。"
			return
	busy = true
	notice.text = "正在登录…" if not code else "正在发送…"
	var path := "/api/register/send-code" if code else ("/api/register" if registering else "/api/login")
	var reply: Dictionary = await net.api(path,body)
	if reply.get("token") and reply.get("user") is Dictionary:
		notice.text = "正在同步账号…"
		net.enter(reply)
	else:
		busy = false
		notice.text = reply.get("error",reply.get("message","验证码已发送，请查收。" if code else "登录失败，请稍后重试。"))

func lobby(page := "") -> void:
	if not net.authenticated:
		return
	active = page
	var favorite := str(profile.get("favoriteCardId","fav_card"))
	if favorite not in ["fav_card","fav_card_1","fav_card_2","fav_card_3","fav_card_4","fav_card_5"]:
		favorite = "fav_card"
	_scene(favorite)
	if not page:
		_home_menu = UI.layer(self)
		_menu()
		var burger := button(self, "Account", "", Rect2(1458,26,76,66),_account)
		icon(burger,"burger",Rect2(21,16,34,34))
		return
	var back_button := button(self, "Back", "", Rect2(52,20,68,64), action.emit.bind("back"))
	icon(back_button,"back",Rect2(19,17,30,30))
	UI.text(self,TITLES.get(page,""),Rect2(143,14,560,72),34,Color.WHITE,true)
	panel = UI.panel(self,Rect2(0,100,1600,740),Color.TRANSPARENT)
	panel.modulate.a = 0.3
	panel.create_tween().tween_property(panel,"modulate:a",1.0,.13)

func _menu() -> void:
	UI.clear(_home_menu)
	var resume := not resume_id.is_empty()
	# The two-item menus keep their anchor. Make room for all four collection
	# links even when a pending game adds a sixth main menu entry.
	var compact := expanded=="collection"
	var height := (86 if compact else 96) - (12 if resume else 0)
	var gap := 10 if compact else 18
	var y := 110 if resume else (117 if compact else 162)
	if resume:
		_tile("resume",TITLES.resume,"",[],y,68)
		y += 78
	for row in MENU:
		var key: String = row[0]
		var entries: Array = row[3]
		_tile(key,row[1],row[2],entries,y,height)
		y += height+gap
		if expanded != key:
			continue
		for item in entries:
			var tile := button(_home_menu,item,"",Rect2(117,y,432,54),action.emit.bind(item))
			var skin := UI.style(Color("16161ee8"),Color("b32843"),12)
			skin.corner_radius_top_left = 0
			skin.corner_radius_bottom_left = 0
			skin.set_border_width_all(0)
			skin.border_width_left = 3
			tile.add_theme_stylebox_override("normal",skin)
			tile.add_theme_stylebox_override("hover",UI.style(Color("461c2b"),Color("ba4058"),12))
			UI.text(tile,TITLES[item],Rect2(33,0,305,54),22,Color("f5f4fa"),true)
			icon(tile,"right",Rect2(373,15,24,24),Color("bbbbc6"))
			tile.modulate.a = .15
			tile.create_tween().tween_property(tile,"modulate:a",1.0,.13)
			y += 60

func _tile(key: String, title: String, hint: String, entries: Array, y: int, height: int) -> void:
	var selected := key==expanded
	var resume := key=="resume"
	var accent := UI.GOLD if resume else RED
	var command := action.emit.bind(key) if not entries else _expand.bind(key)
	var tile := button(_home_menu,key,"",Rect2(70,y,502,height),command)
	for state_name in ["normal","hover","pressed","focus"]:
		var fill := Color("1b1b23ed")
		if selected or state_name=="hover":
			fill = Color("441625fa")
		if resume:
			fill = Color("362615f7")
		if state_name=="pressed":
			fill = fill.lightened(.10)
		var box := UI.style(fill,accent,0)
		box.set_border_width_all(0)
		box.border_width_left = 5
		box.corner_radius_top_right = height/2
		box.corner_radius_bottom_right = height/2
		if state_name=="focus":
			box.bg_color = Color.TRANSPARENT
			box.border_color = Color(accent,.5)
			box.set_border_width_all(2)
		tile.add_theme_stylebox_override(state_name,box)
	var cy := int(height*0.5)
	var glyph_bg := accent if selected else Color("0a0a10bd")
	UI.panel(tile,Rect2(24,cy-28,56,56),glyph_bg,Color.TRANSPARENT,28)
	icon(tile,key,Rect2(37,cy-15,30,30),accent if resume else Color.WHITE)
	var compact := resume or height<78
	if compact:
		UI.text(tile,title,Rect2(103,0,325,height),26,UI.GOLD if resume else Color.WHITE,true)
	else:
		UI.text(tile,title,Rect2(103,cy-36,325,44),28,Color.WHITE,true)
		UI.text(tile,hint,Rect2(105,cy+7,325,30),18,Color("adaebc"))
	var arrow := ("up" if selected else "down") if entries else "right"
	icon(tile,arrow,Rect2(442,cy-13,26,26),accent if selected or resume else Color("b4b4c1"))
	tile.mouse_entered.connect(func(): tile.create_tween().tween_property(tile,"position:x",82.0,.11))
	tile.mouse_exited.connect(func(): tile.create_tween().tween_property(tile,"position:x",70.0,.11))

func _expand(key: String) -> void:
	expanded = "" if expanded == key else key
	_menu()

func _account() -> void:
	if account_panel:
		_close_account()
		return
	account_panel = UI.layer(self)
	var dim := UI.button(account_panel,"",UI.SCREEN,_close_account)
	dim.flat = true
	dim.focus_mode = Control.FOCUS_NONE
	dim.mouse_default_cursor_shape = Control.CURSOR_ARROW
	for state_name in ["normal","hover","pressed"]:
		dim.add_theme_stylebox_override(state_name,UI.style(Color("00000066"),Color.TRANSPARENT,0))
	var close_button := button(account_panel,"CloseAccount","",Rect2(1458,26,76,66),_close_account)
	icon(close_button,"close",Rect2(21,16,34,34))
	var body := UI.panel(account_panel,Rect2(1114,105,420,301),Color("16161dfc"),Color("404049"),18)
	body.mouse_filter = Control.MOUSE_FILTER_STOP
	icon(body,"user",Rect2(30,34,28,28),Color("c1c2ca"))
	var account_name := str(net.user.get("displayName",net.user.get("username","")))
	UI.text(body,account_name,Rect2(75,14,315,68),26,Color.WHITE,true)
	UI.panel(body,Rect2(30,96,360,1),Color("383840"),Color.TRANSPARENT,0)
	icon(body,"coin",Rect2(28,130,32,32),UI.GOLD)
	UI.text(body,"金币",Rect2(75,112,116,68),22,Color("d5d5dd"))
	var coins := UI.text(body,str(int(profile.get("coins",0))),Rect2(162,112,226,68),30,UI.GOLD,true)
	coins.name = "CoinBalance"
	coins.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	button(body,"Logout","退出登录",Rect2(28,204,364,68),action.emit.bind("logout"),true)
	body.create_tween().tween_property(body,"position:y",115.0,.12)

func _close_account() -> void:
	if is_instance_valid(account_panel):
		account_panel.hide()
		account_panel.queue_free()
		account_panel = null

func update_home() -> void:
	if active or not visible or not net.authenticated:
		return
	var account_open := is_instance_valid(account_panel)
	lobby()
	if account_open:
		_account()

func back() -> bool:
	if active:
		return false
	if is_instance_valid(account_panel):
		_close_account()
		return true
	if expanded:
		_expand(expanded)
		return true
	return false
