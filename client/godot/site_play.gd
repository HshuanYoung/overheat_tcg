extends Node
const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
signal start_game(id: String)
signal practice(request: Dictionary)
signal sandbox()
signal choose_deck()
var net: Node
var front: Front
var deck := {}
var room := {}
var invite := {}
var members := []
var queued := false
var opponent := "adventurer-guild"
var busy := false
var _next := 0
var _page := 0
var _polling := false
var _serial := 0
var _choosing := false

func setup(session: Node, screen: Front) -> void:
	net = session
	front = screen
	net.event.connect(_event)

func reset() -> void:
	_serial += 1
	deck = {}
	room = {}
	invite = {}
	members = []
	queued = false
	busy = false
	_choosing = false
	_polling = false

func load_deck(id := "") -> void:
	var response: Dictionary = await net.api("/api/user/client-library")
	if not net.authenticated or response.has("error"):
		if net.authenticated:
			front.notice.text = response.error
		return
	var candidate := {}
	for d in response.get("decks",[]):
		if d.get("usable"):
			if d.id==id or (not id and d.id==deck.get("id")):
				candidate=d
				break
			if not candidate:
				candidate=d
	deck=candidate
	if front.active in ["practice","battle"] and not busy and not queued:
		if room and id:
			_room_post("deck",{"deckId":deck.id})
		else:
			open(front.active)

func open(section: String) -> void:
	if busy:
		return
	front.lobby(section)
	var p := front.panel
	var title := "选择或创建一套 50 张卡组"
	if deck:
		title = "出战卡组      "+str(deck.name)+"    ›"
	UI.button(p,title,Rect2(41,119,851,63),choose_deck.emit,Color.TRANSPARENT,22).disabled = queued
	if section=="practice":
		_practice(p)
	elif queued:
		UI.text(p,"正在寻找对手…",Rect2(55,241,828,138),32,UI.ICE,true,true)
		UI.button(p,"取消匹配",Rect2(242,432,447,78),cancel_match,UI.RED,25)
	elif room:
		_room(p)
	else:
		UI.text(p,_replacement(),Rect2(43,190,846,55),20,UI.GOLD)
		UI.button(p,"随机匹配",Rect2(42,253,850,84),_match,UI.RED,27).disabled=not deck
		UI.button(p,"创建好友房间",Rect2(42,365,850,83),_friend.bind("",{"turnTimerLimit":300}),UI.GREEN,26)
		var code := Front.field(p,Rect2(43,480,555,67),"8 位好友房间码")
		code.max_length=8
		UI.button(p,"加入房间",Rect2(614,480,277,67),func(): _join(code.text),UI.GOLD)
		code.text_submitted.connect(_join)
		UI.text(p,"与网页端共享匹配池和好友房间",Rect2(45,567,827,59),20,UI.PALE)

func _replacement() -> String:
	var qty := int(deck.get("ohrReplacementCount",0))
	return "本局将有 %d 张未持有的 OHR 以普通版出战。"%qty if qty else "自由对战   ·   每回合 5 分钟"

func _practice(p: Control) -> void:
	UI.button(p,"简单人机",Rect2(42,220,358,80),_local,UI.GREEN,26).disabled=not deck
	UI.text(p,"进入战场后选择先攻或后攻",Rect2(434,220,456,80),21,UI.PALE,false,true)
	UI.text(p,"本机运行，进入对局后可断网完成。",Rect2(45,303,827,50),20,UI.PALE)
	UI.button(p,"AI 对手",Rect2(42,365,358,80),_ai,UI.GREEN,26).disabled=not deck
	for i in 2:
		var key: String = ["adventurer-guild","pure-yellow-steel"][i]
		UI.button(p,["冒险家公会","纯黄钢兵"][i],Rect2(434+i*234,365,222,80),_opponent.bind(key),UI.GOLD if opponent==key else Color.TRANSPARENT)
	UI.text(p,"云端对战，选择对手套牌后开始。",Rect2(45,449,827,50),20,UI.PALE)
	UI.button(p,"沙盒模式",Rect2(42,515,358,80),sandbox.emit,UI.GREEN,26)
	UI.text(p,"编辑局面、保存或导入文件并进行人机测试",Rect2(436,512,456,87),21,UI.PALE)

func _opponent(value: String) -> void:
	opponent = value
	open("practice")

func _local() -> void:
	if not busy and deck and net.authenticated:
		practice.emit({"op":"start","deck":deck.cards.map(func(c):return c.id),"auto":true})

func _request(path: String, body: Dictionary) -> Dictionary:
	if busy or not net.online:
		front.notice.text = "正在连接，请稍候。"
		return {}
	busy = true
	_serial += 1
	var ticket := _serial
	front.notice.text = "正在连接…"
	var result: Dictionary = await net.api("/api/games/"+path,body)
	if ticket!=_serial or not net.authenticated:
		return {}
	busy = false
	front.notice.text = str(result.get("error",""))
	return {} if result.has("error") else result

func _ai() -> void:
	if not deck:
		return
	var r := await _request("practice",{"deckId":deck.id,"botDeckProfileId":opponent,"turnTimerLimit":300,"botDifficulty":"hard"})
	if r.get("gameId"):
		_enter(r.gameId)

func _match() -> void:
	if not deck or queued:
		return
	var r := await _request("matchmaking",{"deckId":deck.id,"turnTimerLimit":300})
	if not r:
		return
	if r.get("gameId"):
		_enter(r.gameId)
	else:
		queued=true
		open("battle")

func cancel_match() -> void:
	if queued and await _request("matchmaking/cancel",{}):
		queued=false
		open("battle")

func _enter(game_id: String) -> void:
	_serial += 1
	queued=false
	room={}
	invite={}
	_choosing=false
	busy=false
	start_game.emit(game_id)

func _join(code: String) -> void:
	code = code.strip_edges()
	if code.length()!=8:
		front.notice.text="请填写 8 位房间码。"
		return
	_friend("/join",{"roomCode":code})

func _friend(path: String,body: Dictionary) -> void:
	var r := await _request("friend"+path,body)
	if r.get("gameId"):
		_take_room(r)

func _room_post(path: String,body: Dictionary) -> void:
	if room:
		_friend("/"+room.gameId+"/"+path,body)

func _take_room(r: Dictionary) -> void:
	if r.get("started") and net.account in r.playerIds:
		_enter(r.gameId)
		return
	if room==r:
		return
	room = r
	open("battle")

func _room(p: Control) -> void:
	var mine: String = net.account
	var ready := bool(room.friendReady.get(mine,false))
	UI.text(p,"好友房间   "+str(room.roomCode),Rect2(42,194,482,72),29,UI.GOLD,true)
	UI.button(p,"复制房间码",Rect2(539,200,172,59),func(): DisplayServer.clipboard_set(str(room.roomCode)),Color.TRANSPARENT,20)
	UI.button(p,"离开房间",Rect2(723,200,168,59),leave_room,UI.RED,20)
	if _choosing:
		UI.button(p,"返回房间",Rect2(43,279,234,56),_friends.bind(false))
		var list := members.filter(func(m):return m.uid not in room.participantIds)
		_page=clampi(_page,0,maxi(0,ceili(list.size()/4.0)-1))
		UI.button(p,"上一页",Rect2(545,279,166,56),_turn.bind(-1)).disabled=_page==0
		UI.button(p,"下一页",Rect2(724,279,166,56),_turn.bind(1)).disabled=(_page+1)*4>=list.size()
		if not list:
			UI.text(p,"暂无可邀请的在线玩家",Rect2(64,364,801,162),23,UI.PALE,false,true)
		for i in mini(4,list.size()-_page*4):
			var m: Dictionary = list[_page*4+i]
			UI.button(p,"邀请    "+str(m.displayName),Rect2(43,352+i*70,847,61),_send_invite.bind(m.uid))
		return
	for i in 2:
		var uid: Variant = room.playerIds[i] if room.playerIds.size()>i else null
		var nick := str(room.participantNames.get(str(uid),"等待加入"))
		var label := "已准备" if room.friendReady.get(str(uid)) else "未准备"
		UI.text(p,"%d    %s"%[i+1,nick],Rect2(45,278+i*74,542,68),24,UI.ICE,true)
		if not uid:
			UI.button(p,"入座",Rect2(673,278+i*74,217,62),_room_post.bind("seat",{"seat":"player"+str(i+1)}))
		else:
			UI.text(p,label,Rect2(659,278+i*74,230,65),22,UI.GREEN,false,true)
	UI.text(p,_replacement(),Rect2(42,434,847,56),20,UI.GOLD)
	if room.hostUid==mine:
		UI.button(p,"邀请在线玩家",Rect2(42,511,346,85),_friends.bind(true))
	else:
		UI.text(p,"双方准备后自动开局",Rect2(45,511,346,85),21,UI.PALE)
	UI.button(p,"取消准备" if ready else "准备",Rect2(417,511,474,85),_ready_toggle.bind(ready),UI.GREEN,27).disabled=not deck or mine not in room.playerIds

func _ready_toggle(was_ready: bool) -> void:
	if not room or busy:
		return
	if not was_ready and room.friendDeckSelections.get(net.account)!=deck.id:
		var result := await _request("friend/"+room.gameId+"/deck",{"deckId":deck.id})
		if not result:
			return
		room=result
	_room_post("ready",{"ready":not was_ready})

func _turn(delta: int) -> void:
	_page+=delta
	open("battle")

func _friends(value: bool) -> void:
	_choosing=value
	if value:
		net.send("requestOnlinePlayers")
	open("battle")

func _send_invite(uid: String) -> void:
	net.send("friendInvite:send",{"gameId":room.gameId,"targetUid":uid})

func leave_room() -> void:
	if room and await _request("friend/"+room.gameId+"/leave",{}):
		room={}
		_choosing=false
		open("battle")

func answer(accept: bool) -> void:
	if invite:
		net.send("friendInvite:accepted" if accept else "friendInvite:declined",{"inviteId":invite.inviteId})
		invite={}

func _event(key: String,data: Variant) -> void:
	if not data is Dictionary:
		return
	match key:
		"matchFound":
			if queued:
				_enter(data.gameId)
		"onlinePlayers":
			members=data.players
			if _choosing and room and not busy:
				open("battle")
		"friendInvite:received":
			invite=data
			if not front.visible or queued or room or busy:
				answer(false)
		"friendInvite:accepted":
			if not room and front.visible and not queued:
				_friend("/join",{"roomCode":data.roomCode})
			elif room:
				_friends(false)
		"friendInvite:error","friendInvite:declined","friendInvite:sent","friendInvite:expired":
			front.notice.text = data.get("message",data.get("reason","邀请已发出" if key.ends_with("sent") else "邀请已失效"))

func _process(_dt: float) -> void:
	if (not queued and not room) or busy or _polling or not net.online or Time.get_ticks_msec()<_next:
		return
	_next = Time.get_ticks_msec()+1800
	_polling = true
	var ticket := _serial
	var path: String = "matchmaking/status" if queued else "friend/"+room.gameId+"/status"
	var result: Dictionary = await net.api("/api/games/"+path)
	_polling=false
	if ticket!=_serial or not net.authenticated:
		return
	if result.has("error"):
		if result.get("statusCode") in [403,404]:
			room={}
			queued=false
			open("battle")
		front.notice.text=result.error
	elif queued:
		if result.get("gameId"):
			_enter(result.gameId)
		elif result.get("queued")==false:
			queued=false
			open("battle")
	elif room and result.get("gameId")==room.gameId:
		_take_room(result)

func back() -> bool:
	if busy:
		return true
	if queued:
		cancel_match()
	elif _choosing:
		_friends(false)
	elif room:
		leave_room()
	else:
		return false
	return true
