extends Control

const UI := preload("res://duel_theme.gd")
const Link := preload("res://online_link.gd")
const Library := preload("res://cloud_library.gd")
signal leave
signal play
signal notice(text: String)
var link := Link.new()
var library := Library.new()
var chosen_title := ""
var chosen_owner := ""
var code := ""
var example := ""
var number := ""
var host_watch := false
var show_hands := false
var listed := false
var list_page := 0
var status: Label
var deck_field: LineEdit
var deck_label: Label
var token_field: LineEdit
var name_field: LineEdit
var password_field: LineEdit
var cloud_mode := true
var room_field: LineEdit
var managing := false
var _countdown: Label
var _expires := 0

func _ready() -> void:
	size = UI.SCREEN.size
	hide()
	link.changed.connect(_changed)
	link.problem.connect(_error)
	library.selected.connect(_import_deck)

func open(starter: String) -> void:
	example = starter
	if not code:
		code = starter
	_screen()

func _changed() -> void:
	if library.visible and not library.current():
		library.close(true)
	if chosen_owner and chosen_owner!=link.cloud.account:
		_edit_code(example)
	if link.stage == "room" and link.room.state == "playing" and link.view and not link.view.done:
		if visible:
			play.emit()
	else:
		_screen()

func _error(text: String) -> void:
	if is_visible_in_tree() and is_instance_valid(status):
		status.text = text
		status.add_theme_color_override("font_color",UI.RED)
	else:
		notice.emit(text)

func back() -> void:
	if library.visible:
		library.close()
		return
	if managing:
		_screen()
		return
	match link.stage:
		"login":
			if link.cloud.has_session():
				link.logout()
				return
			link.identity = ""
			hide()
			UI.clear(self)
			leave.emit()
		"queued":
			link.send({"op":"cancel"})
		"room":
			if link.room.state=="waiting" or int(link.room.seat)==2:
				link.send({"op":"leave"})
		_:
			link.logout()

func _input_box(box: Rect2, text: String, hint: String, update: Callable, limit:=100, secret:=false) -> LineEdit:
	var edit := LineEdit.new()
	edit.add_theme_font_override("font",UI.body)
	edit.add_theme_font_size_override("font_size",23)
	for kind in ["normal","focus"]:
		var shape := UI.style(Color("0b1927"),UI.GREEN if kind=="focus" else UI.LINE,10,2)
		shape.content_margin_left = 15
		shape.content_margin_right = 14
		edit.add_theme_stylebox_override(kind,shape)
	edit.max_length = limit
	edit.placeholder_text = hint
	edit.secret = secret
	edit.text = text
	edit.clear_button_enabled = true
	if update.is_valid():
		edit.text_changed.connect(update)
	UI.place(self,edit,box)
	return edit

func _paste(edit: LineEdit) -> void:
	var value := DisplayServer.clipboard_get().strip_edges()
	if not value or value.length() > edit.max_length:
		_error("没有可粘贴的内容，或输入过长。")
		return
	edit.text = value
	edit.text_changed.emit(value)

func _screen() -> void:
	UI.clear(self)
	managing = false
	_countdown = null
	show()
	UI.panel(self,UI.SCREEN.grow(4),Color("061420f8"))
	UI.picture(self,preload("res://mark.svg"),Rect2(54,31,53,53))
	UI.text(self,"联机对战",Rect2(127,21,245,73),40,UI.ICE,true)
	var subtitle := "备用站测试" if cloud_mode else "本机测试"
	if link.user:
		subtitle += "    /    " + link.user
	UI.text(self,subtitle,Rect2(376,24,612,71),23,UI.GREEN,true)
	var exit_label := "退出登录" if link.user else ("首页" if link.stage=="login" else "取消连接")
	if link.stage=="login" and link.cloud.has_session():
		exit_label="退出登录"
	if link.stage == "queued":
		exit_label = "取消匹配"
	if link.stage == "room":
		exit_label = "离开房间"
	var back_button := UI.button(self,exit_label,Rect2(1332,27,202,63),back)
	if link.stage=="signing_out":
		back_button.hide()
	if link.stage == "room" and int(link.room.seat) < 2 and link.room.state != "waiting":
		back_button.hide()
	status = UI.text(self,"",Rect2(67,791,1470,81),24,UI.PALE,false,true)
	match link.stage:
		"login","requesting","connecting","authenticating","signing_out": _login()
		"lobby": _lobby()
		"queued": _queue()
		"room": _room()

func _login() -> void:
	UI.panel(self,Rect2(62,133,985,598),UI.INK,UI.LINE,23)
	var locked := link.stage!="login" or link.cloud.has_session()
	for i in range(2):
		var active := cloud_mode == (i==0)
		var action := UI.button(self,"备用站账号" if i==0 else "本机测试",Rect2(107+455*i,173,437,72),
			_switch_login.bind(i==0),UI.GREEN if active else Color.TRANSPARENT,26)
		action.disabled = locked and not active
	UI.picture(self,UI.art("103090327"),Rect2(1123,125,359,497))
	if cloud_mode:
		_cloud_login()
	else:
		_local_login()
	if link.feedback:
		_error(link.feedback)

func _switch_login(value: bool) -> void:
	if cloud_mode==value or link.stage!="login" or link.cloud.has_session():
		return
	cloud_mode = value
	link.identity = ""
	link.feedback = ""
	_screen()

func _cloud_login() -> void:
	UI.text(self,"hsyoung.icu\n备用站测试环境",Rect2(1062,636,480,110),23,UI.ICE,true,true)
	status.text = "请使用备用站测试账号。正式站账号暂不通用。"
	if link.stage!="login" or link.cloud.has_session():
		var tip := "登录状态已保留，可重新连接。" if link.cloud.has_session() else "正在验证备用站账号…"
		if link.stage=="signing_out":
			tip="正在退出登录…"
		elif link.stage in ["connecting","authenticating","requesting"] and link.cloud.has_session():
			tip="正在连接对战服务器…"
		UI.text(self,tip,Rect2(109,321,886,130),31,UI.ICE,true,true)
		if link.stage=="login":
			UI.button(self,"重新连接",Rect2(107,565,892,84),link.account_login.bind("",""),UI.GOLD,30)
		return
	UI.text(self,"备用站测试账号",Rect2(109,272,840,45),22,UI.PALE)
	name_field = _input_box(Rect2(107,318,892,70),"","请输入备用站用户名或邮箱",Callable(),255)
	UI.text(self,"密码",Rect2(109,409,840,45),22,UI.PALE)
	password_field = _input_box(Rect2(107,458,892,70),"","密码仅用于本次登录",Callable(),256,true)
	password_field.virtual_keyboard_type = LineEdit.KEYBOARD_TYPE_PASSWORD
	name_field.text_submitted.connect(func(_t): password_field.grab_focus())
	password_field.text_submitted.connect(func(_t): _submit_login())
	UI.button(self,"登录备用站",Rect2(107,592,892,84),_submit_login,UI.GOLD,30)

func _submit_login() -> void:
	var username := name_field.text.strip_edges()
	var password := password_field.text
	password_field.clear()
	password_field.release_focus()
	link.account_login(username,password)

func _local_login() -> void:
	UI.text(self,"服务地址",Rect2(109,275,840,45),22,UI.PALE)
	var url := _input_box(Rect2(107,326,892,70),link.address,"ws://127.0.0.1:19771",func(t): link.address=t.strip_edges(),240)
	UI.text(self,"测试令牌",Rect2(109,419,850,48),22,UI.PALE)
	token_field = _input_box(Rect2(107,474,734,70),link.identity,"输入服务器分配的 64 位令牌",func(t): link.identity=t.strip_edges(),80,true)
	var paste := UI.button(self,"粘贴",Rect2(854,474,145,70),_paste.bind(token_field))
	var busy := link.stage!="login"
	url.editable = not busy
	token_field.editable = not busy
	paste.disabled = busy
	token_field.text_submitted.connect(func(_t): link.login())
	var label := "重新连接" if link.identity else "连接"
	UI.button(self,"正在连接…" if busy else label,Rect2(107,597,892,84),link.login,UI.GOLD,30).disabled = busy
	UI.text(self,"使用原测试身份重新连接，\n可恢复尚未结束的对局。",Rect2(1062,635,480,112),23,UI.ICE,false,true)
	status.text = "仅使用测试令牌。局域网 ws 连接未加密，请在可信网络测试。"

func _deck(box: Rect2) -> void:
	var x := box.position.x
	var y := box.position.y
	var title := "出战牌组" if not chosen_title else "下次 · "+chosen_title.left(19)
	deck_label=UI.text(self,title,Rect2(box.position,Vector2(300,59)),26,UI.ICE,true)
	if link.can_select_deck():
		UI.button(self,"网页卡组 / 库存",Rect2(x+313,y,282,59),library.open.bind(example),UI.GREEN,22)
	deck_field = _input_box(Rect2(x,y+75,482,66),code,"输入网页分享码",_edit_code)
	UI.button(self,"粘贴",Rect2(x+495,y+75,101,66),_paste.bind(deck_field),Color.TRANSPARENT,20)
	UI.button(self,"使用示例 · 五色集结",Rect2(x,y+157,595,63),_example,Color.TRANSPARENT,21)

func _edit_code(value: String) -> void:
	if chosen_title and is_instance_valid(deck_label):
		deck_label.text="出战牌组"
	code=value.strip_edges()
	chosen_title=""
	chosen_owner=""

func _import_deck(value: String, title: String) -> void:
	if not link.can_select_deck():
		return
	chosen_owner=link.user
	chosen_title=title
	code=value
	_screen()
	status.text="已选「%s」，下次准备或匹配时使用。网页卡组未更改。" % title.left(27)
	status.add_theme_color_override("font_color",UI.GREEN)

func _example() -> void:
	_edit_code(example)
	_screen()
	status.text = "已选择五色集结，共 50 张。"
	status.add_theme_color_override("font_color",UI.GREEN)

func _with_code(op: String) -> void:
	if link.locking_deck or library.visible:
		return
	if link.codec.decode_code(code).size() != 50:
		_error("牌组校验未通过，请检查分享码，或选择示例牌组。")
		return
	link.locking_deck = true
	link.send({"op":op,"code":code})

func _lobby() -> void:
	UI.panel(self,Rect2(55,126,673,652),UI.INK,UI.LINE,19)
	_deck(Rect2(94,149,595,230))
	UI.button(self,"公开匹配",Rect2(94,399,595,78),_with_code.bind("queue"),UI.GOLD,28)
	UI.text(self,"加入好友房",Rect2(94,508,325,55),27,UI.ICE,true)
	room_field = _input_box(Rect2(94,575,595,65),number,"输入 6 位房间号",func(t): number=t.strip_edges(),6)
	room_field.virtual_keyboard_type = LineEdit.KEYBOARD_TYPE_NUMBER
	UI.button(self,"入座",Rect2(94,659,285,74),_join.bind(false),UI.GREEN,25)
	UI.button(self,"观战",Rect2(396,659,293,74),_join.bind(true),Color.TRANSPARENT,25)
	UI.panel(self,Rect2(754,126,788,652),UI.INK,UI.LINE,19)
	UI.text(self,"创建好友房",Rect2(791,149,397,57),29,UI.ICE,true)
	var toggles := ["房主观战","公开手牌","公开房间"]
	for i in range(toggles.size()):
		var on: bool = [host_watch,show_hands,listed][i]
		UI.button(self,("✓  " if on else "")+toggles[i],Rect2(790+239*i,221,229,62),_toggle.bind(i),UI.GREEN if on else Color.TRANSPARENT,22)
	UI.text(self,"公开手牌时，观战者可见双方手牌。" if show_hands else "默认隐藏手牌，仅凭房间号即可加入。",Rect2(791,289,706,52),20,UI.PALE)
	UI.button(self,"建房并观战" if host_watch else "建房并入座",Rect2(790,349,707,69),_create,UI.GREEN,25)
	UI.text(self,"公开好友房",Rect2(791,434,273,61),25,UI.ICE,true)
	UI.button(self,"刷新",Rect2(1371,440,126,57),_refresh_list,Color.TRANSPARENT,20)
	var pages := maxi(1,ceili(link.listings.size()/3.0))
	list_page = clampi(list_page,0,pages-1)
	if pages>1:
		UI.button(self,"上页",Rect2(1063,440,95,57),_go.bind(-1),Color.TRANSPARENT,18).disabled=list_page==0
		UI.text(self,"%d/%d"%[list_page+1,pages],Rect2(1158,440,96,57),18,UI.PALE,false,true)
		UI.button(self,"下页",Rect2(1254,440,95,57),_go.bind(1),Color.TRANSPARENT,18).disabled=list_page+1>=pages
	if link.listings.is_empty():
		UI.text(self,"暂无公开房间",Rect2(791,549,706,129),24,UI.PALE,false,true)
	for i in range(mini(3,link.listings.size()-3*list_page)):
		var row: Dictionary = link.listings[3*list_page+i]
		var y := 520+i*78
		var text := "%s    %d/2    %s" % [row.room,int(row.players),"明牌" if row.openHands else "暗牌"]
		UI.text(self,text,Rect2(791,y,414,63),22,UI.ICE,true)
		UI.button(self,"入座",Rect2(1222,y,128,63),_join.bind(false,row.room),Color.TRANSPARENT,21).disabled=int(row.players)>=2
		UI.button(self,"观战",Rect2(1365,y,132,63),_join.bind(true,row.room),Color.TRANSPARENT,21)
	status.text="公开匹配由服务器裁决。好友房由一位参战玩家托管，托管设备掌握双方牌组，请与可信好友对战。"

func _toggle(index: int) -> void:
	match index:
		0: host_watch = not host_watch
		1: show_hands = not show_hands
		2: listed = not listed
	_screen()

func _go(direction: int) -> void:
	list_page+=direction
	_screen()

func _refresh_list() -> void:
	link.send({"op":"list"})

func _create() -> void:
	link.send({"op":"create","watch":host_watch,"listed":listed,"openHands":show_hands})

func _join(watch: bool, target := "") -> void:
	var id := target if target else number
	if id.length()!=6 or not id.is_valid_int() or id[0] in ["+","-"]:
		_error("请输入 6 位数字房间号。")
		return
	link.send({"op":"join","room":id,"watch":watch})

func _queue() -> void:
	UI.picture(self,UI.art("103090076"),Rect2(660,140,280,390))
	UI.text(self,"正在寻找对手…",Rect2(240,562,1120,96),44,UI.ICE,true,true)
	UI.text(self,"匹配成功后将自动开局",Rect2(240,665,1120,57),24,UI.PALE,false,true)

func _room() -> void:
	var info := link.room
	var seat := int(info.seat)
	var friend: bool = info.mode == "friend"
	if info.state=="waiting" and info.owner==link.user:
		UI.button(self,"管理房间",Rect2(1113,27,202,63),_manage,UI.GREEN)
	var title := ("好友房" if friend else "公开匹配") + "    /    " + str(info.room)
	UI.text(self,title,Rect2(69,112,917,93),47,UI.ICE,true)
	var extra := "观战手牌公开" if info.openHands else "观战手牌隐藏"
	if friend:
		extra = "房主 "+str(info.owner)+"    ·    "+extra
	UI.text(self,extra,Rect2(926,116,606,84),22,UI.PALE,false,true)
	for i in range(2):
		var p: Dictionary=info.players[i]
		var x := 63+751*i
		var mine := seat==i
		UI.panel(self,Rect2(x,229,719,203),UI.INK,UI.GREEN if mine else UI.LINE,17)
		var role := ("A 席" if i==0 else "B 席")+("   /   你" if mine else "")
		if p.user and p.user==info.host:
			role+="    ·    托管"
		UI.text(self,role,Rect2(x+29,248,508,52),24,UI.GREEN if mine else UI.PALE,true)
		UI.text(self,str(p.user) if p.user else "等待入座",Rect2(x+29,317,476,88),34,UI.ICE if p.user else UI.PALE,true)
		if p.user:
			var ready := "已准备" if p.ready else "未准备"
			UI.text(self,ready if p.online else "断线",Rect2(x+506,313,193,87),26,UI.GREEN if p.ready and p.online else UI.RED,true,true)
	UI.text(self,"观战   /   "+ ("、".join(info.spectators) if info.spectators else "暂无观众"),Rect2(66,451,1460,58),23,UI.PALE)
	if info.state=="waiting" and seat < 2:
		var ready := bool(info.players[seat].ready)
		if not ready:
			_deck(Rect2(65,539,595,224))
		else:
			UI.text(self,"已锁定牌组",Rect2(65,623,595,85),33,UI.GREEN,true)
		var fn := _with_code.bind("ready")
		if ready:
			fn = link.send.bind({"op":"unready"})
		UI.button(self,"取消准备" if ready else "准备对战",Rect2(899,604,612,93),fn,UI.GOLD,32)
		status.text = "双方准备后自动开局。托管玩家请保持游戏在前台。"
	else:
		var text := "你正在观战，等待双方准备。" if seat==2 else "正在建立对局…"
		if info.state=="paused":
			text="对局暂停，等待玩家重新连接"
		elif info.state=="playing":
			text="正在同步牌桌…"
		UI.text(self,text,Rect2(70,542,1460,97),36,UI.ICE,true,true)
		if info.state=="paused":
			_expires = Time.get_ticks_msec()+1000*int(info.remaining)
			_countdown = UI.text(self,"",Rect2(65,661,1460,71),27,UI.GOLD,true,true)

func _manage(first:=0, target:="") -> void:
	_screen()
	managing = true
	var info := link.room
	var box := UI.layer(self)
	box.mouse_filter = Control.MOUSE_FILTER_STOP
	UI.panel(box,UI.SCREEN,Color("020914db"))
	UI.panel(box,Rect2(320,75,960,755),UI.INK,UI.LINE,20)
	UI.text(box,"管理房间  /  "+str(info.room),Rect2(368,103,584,71),32,UI.ICE,true)
	UI.button(box,"返回",Rect2(1060,105,167,61),_screen)
	UI.button(box,"隐藏手牌" if info.openHands else "公开手牌",Rect2(368,192,416,70),link.send.bind(
		{"op":"settings","room":info.room,"listed":info.listed,"openHands":not info.openHands}))
	UI.button(box,"取消公开房间" if info.listed else "公开房间",Rect2(806,192,421,70),link.send.bind(
		{"op":"settings","room":info.room,"listed":not info.listed,"openHands":info.openHands}))
	UI.text(box,"更改设置后，双方需要重新准备。",Rect2(368,279,860,52),22,UI.GOLD)
	var names: Array = []
	for p in info.players:
		if p.user and p.user!=link.user:
			names.append(p.user)
	for name_tag in info.spectators:
		if name_tag!=link.user:
			names.append(name_tag)
	if not names:
		UI.text(box,"暂无其他成员",Rect2(370,399,859,136),27,UI.PALE,false,true)
	for i in range(mini(names.size()-first,4)):
		var member: String = names[first+i]
		var y := 348+i*88
		var role := "观众   /   " if member in info.spectators else "玩家   /   "
		UI.text(box,role+member,Rect2(370,y,590,66),24,UI.ICE)
		if target==member:
			UI.button(box,"确认移出",Rect2(994,y,233,66),link.send.bind({"op":"kick","room":info.room,"user":member}),UI.RED)
		else:
			UI.button(box,"移出",Rect2(994,y,233,66),_manage.bind(first,member))
	if names.size()>4:
		UI.button(box,"上一页",Rect2(369,718,409,64),_manage.bind(first-4)).disabled=first==0
		UI.button(box,"下一页",Rect2(806,718,421,64),_manage.bind(first+4)).disabled=first+4>=names.size()

func _process(_delta: float) -> void:
	if _countdown:
		_countdown.text="剩余 %d 秒" % maxi(0,ceili((_expires-Time.get_ticks_msec())/1000.0))
