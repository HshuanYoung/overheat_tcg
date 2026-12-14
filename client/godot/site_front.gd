extends Control

const UI := preload("res://duel_theme.gd")
const RED := Color("ff6866")
const MENU := [
	["对战模式","匹配对手或邀请好友", "e13f46","battle"],
	["练习模式","简单人机、AI 对手与沙盒", "409cf6","practice"],
	["卡牌商店","开启卡包，收集新卡", "f4ae38","store"],
	["我的收藏","卡牌图鉴与我的卡组", "ae79ed","library"],
	["套牌广场","浏览并复制玩家套牌", "4bd9aa","square"]
]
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

func setup(session: Node) -> void:
	net = session
	size = UI.SCREEN.size
	mouse_filter = Control.MOUSE_FILTER_STOP

func _scene(image: String) -> void:
	UI.clear(self)
	show()
	var bg := UI.picture(self,load("res://art/site/"+image+".jpg"),UI.SCREEN)
	bg.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	var gradient := GradientTexture2D.new()
	gradient.gradient = Gradient.new()
	gradient.gradient.colors = PackedColorArray([Color("06080cf7"),Color("070d16ca"),Color("04070944")])
	gradient.gradient.offsets = PackedFloat32Array([0.0,0.33,1.0])
	UI.picture(self,gradient,UI.SCREEN).stretch_mode = TextureRect.STRETCH_SCALE
	UI.panel(self,Rect2(0,0,1600,94),Color("070a10ac"),Color.TRANSPARENT,0)
	UI.panel(self,Rect2(64,33,9,34),RED,Color.TRANSPARENT,0)
	UI.text(self,"OVERHEAT    /    TCG",Rect2(93,18,495,60),32,UI.ICE,true)
	UI.text(self,"备用站    ·    hsyoung.icu",Rect2(65,832,500,47),19,UI.PALE)
	notice = UI.text(self,"",Rect2(535,823,995,64),22,UI.GOLD,true,true)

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
	notice.text = "正在连接备用站…"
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
	UI.text(self,str(net.user.get("displayName",net.user.username)),Rect2(830,19,261,56),23,UI.ICE,true,true)
	UI.text(self,"金币   "+str(int(profile.get("coins",0))),Rect2(1101,19,218,56),23,UI.GOLD,true,true)
	UI.button(self,"退出登录",Rect2(1350,19,177,55),action.emit.bind("logout"),Color.TRANSPARENT,21)
	var title := ""
	for i in MENU.size():
		var row: Array = MENU[i]
		var shade := Color(row[2])
		var selected: bool = row[3] == page
		if selected:
			title = row[0]
		var tile := UI.button(self,"",Rect2(70,142+i*129,454,106),action.emit.bind(row[3]))
		for style in ["normal","hover","pressed"]:
			var box := UI.style(Color(shade,0.28) if style!="normal" or selected else Color("171b22df"),shade,0)
			box.set_border_width_all(0)
			box.border_width_left = 5
			box.corner_radius_top_right = 53
			box.corner_radius_bottom_right = 53
			tile.add_theme_stylebox_override(style,box)
		UI.text(tile,"0"+str(i+1),Rect2(21,22,64,63),27,shade,true,true)
		UI.text(tile,row[0],Rect2(103,11,306,48),31,UI.ICE,true)
		UI.text(tile,row[1],Rect2(104,58,313,36),19,UI.PALE)
		UI.text(tile,"›",Rect2(388,21,42,58),35,shade,true,true)
		tile.mouse_entered.connect(func(): tile.create_tween().tween_property(tile,"position:x",87.0,.11))
		tile.mouse_exited.connect(func(): tile.create_tween().tween_property(tile,"position:x",70.0,.11))
	if not page:
		if resume_id:
			UI.button(self,"返回未结束的对局",Rect2(1118,708,406,80),action.emit.bind("resume"),UI.GOLD,26)
		return
	panel = UI.panel(self,Rect2(589,138,937,658),Color("0a101bf5"),Color("414b59"))
	UI.text(panel,title,Rect2(40,21,665,65),32,UI.ICE,true)
	UI.button(panel,"返回",Rect2(779,26,121,51),action.emit.bind("back"),Color.TRANSPARENT,21)
	UI.panel(panel,Rect2(40,96,857,1),Color("425363"),Color.TRANSPARENT,0)
	panel.modulate.a = 0.2
	panel.create_tween().tween_property(panel,"modulate:a",1.0,.12)
