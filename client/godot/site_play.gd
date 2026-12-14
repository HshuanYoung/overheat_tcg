extends Node
const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
signal start_game(id: String)
signal watch_game(id: String)
signal practice(request: Dictionary)
var net: Node
var front: Front
var deck := {}
var decks := []
var _preferred := ""
var _deck_request := 0
var _picker: Control
var _hard := false
var _search_since := 0
var _counter: Label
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
	_deck_request += 1
	_close_picker()
	decks = []
	deck = {}
	_preferred = ""
	_counter = null
	_hard = false
	opponent = "adventurer-guild"
	room = {}
	invite = {}
	members = []
	queued = false
	busy = false
	_choosing = false
	_polling = false

func reload_changed_decks() -> void:
	# Keep the preferred id, but never start offline practice with an outdated list.
	deck = {}
	decks = []
	load_deck()

func load_deck(id := "") -> void:
	_deck_request += 1
	var ticket := _deck_request
	var response: Dictionary = await net.api("/api/user/client-library")
	if ticket != _deck_request or not net.authenticated:
		return
	if response.has("error"):
		front.notice.text = response.error
		return
	decks = response.get("decks",[])
	if id:
		_preferred = id
	# A saved draft or deleted selection must not silently switch the player's deck.
	deck = {}
	for entry in decks:
		if entry.get("usable") and (not _preferred or entry.id == _preferred):
			deck = entry
			_preferred = entry.id
			break
	if front.visible and (front.active in ["practice","battle"] or room) and not busy and not queued:
		var reopen_picker := is_instance_valid(_picker)
		open(front.active)
		if reopen_picker:
			_show_picker()

func open(section: String) -> void:
	if busy or not net.authenticated:
		return
	_close_picker()
	_counter = null
	front.lobby(section)
	var p := UI.panel(front.panel,Rect2(333,31,934,658),Color("111117f6"),Color("3e3e48"),25)
	if queued:
		_search(p)
	elif section=="friend" and not room:
		_friend_setup(p)
	elif room and room.get("mySeat")=="spectator":
		UI.text(p,"观战席",Rect2(43,28,848,61),29,UI.GOLD,true,true)
		UI.text(p,"等待双方准备，开局后自动进入观战。",Rect2(43,94,848,57),23,UI.PALE,false,true)
		_room(p)
	else:
		UI.text(p,"出战卡组",Rect2(45,23,478,47),23,Color("cbcad4"),true)
		var deck_button := Front.button(p,"ChooseDeck","",Rect2(42,80,850,95),_choose_deck)
		deck_button.disabled = not room.is_empty() and net.account not in room.playerIds
		var title := str(deck.name) if deck else ("原卡组已失效，请重新选择" if _preferred else "请选择卡组")
		_deck_row(deck_button,title, "50 张卡牌" if deck else "",true)
		Front.icon(deck_button,"down",Rect2(778,33,30,30))
		if room:
			_room(p)
		elif section=="practice":
			_practice(p)
		else:
			_battle(p)

func _deck_row(row: Button, title: String, detail: String, usable: bool) -> void:
	var height := row.size.y
	var name := UI.text(row,title,Rect2(29,0,700,height-30 if detail else height),24,Color.WHITE if usable else Color("96969e"),true)
	name.autowrap_mode = TextServer.AUTOWRAP_OFF
	name.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	if detail:
		UI.text(row,detail,Rect2(30,height-45,704,34),18,Color("a3a3ad") if usable else Color("f5979d"))

func _close_picker() -> void:
	if is_instance_valid(_picker):
		_picker.hide()
		_picker.queue_free()
	_picker = null

func _choose_deck() -> void:
	# The web manager may have saved or deleted a deck since this page opened.
	_show_picker()
	if net.online and not busy and not queued:
		load_deck()

func _show_picker() -> void:
	if busy or queued:
		return
	_close_picker()
	_picker = UI.layer(front.panel)
	# The dropdown captures outside taps, not the Back button in the page header.
	_picker.size = front.panel.size
	var dismiss := UI.button(_picker,"",Rect2(Vector2.ZERO,_picker.size),_close_picker)
	dismiss.focus_mode = Control.FOCUS_NONE
	dismiss.flat = true
	for state in ["normal","hover","pressed"]:
		dismiss.add_theme_stylebox_override(state,UI.style(Color("00000052"),Color.TRANSPARENT,0))
	var has_manage := room.is_empty()
	var list_height := mini(389,maxi(76,decks.size()*87))
	var frame := UI.panel(_picker,Rect2(374,216,852,list_height+22+(72 if has_manage else 0)),Color("101016"),Color("5c5259"),16)
	frame.mouse_filter = Control.MOUSE_FILTER_STOP
	var scroll := ScrollContainer.new()
	UI.place(frame,scroll,Rect2(10,11,832,list_height))
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	var list := VBoxContainer.new()
	list.add_theme_constant_override("separation",7)
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	if decks.is_empty():
		UI.text(list,"暂无卡组",Rect2(0,0,799,74),22,UI.PALE,false,true).custom_minimum_size.y = 72
	for i in decks.size():
		var entry: Dictionary = decks[i]
		var selected: bool = entry.id==deck.get("id")
		var usable := bool(entry.get("usable"))
		var row := Front.button(list,"Deck%d"%i,"",Rect2(0,0,810,80),_select.bind(entry))
		row.custom_minimum_size.y = 80
		row.disabled = not usable
		_deck_row(row,entry.name, "50 张卡牌" if usable else str(entry.get("reason","不可出战")),usable)
		if selected:
			Front.icon(row,"tick",Rect2(756,26,30,30),Front.RED)
	if has_manage:
		Front.button(frame,"ManageDecks","我的卡组" if decks else "去创建卡组",Rect2(10,list_height+18,832,63),_manage,not decks,21)
	frame.modulate.a = 0.3
	frame.create_tween().tween_property(frame,"modulate:a",1.0,.11)

func _manage() -> void:
	_close_picker()
	front.action.emit("library")

func _select(entry: Dictionary) -> void:
	if busy or queued or not entry.get("usable") or not net.authenticated:
		return
	# In a friend room the server clears ready on deck changes. Commit the choice
	# only after it confirms both the room and this seat's deck.
	if room and not await _send_room_deck(entry.id):
		return
	deck = entry
	_preferred = entry.id
	open(front.active)

func _send_room_deck(id: String) -> bool:
	if net.account not in room.playerIds:
		return false
	var result := await _request("friend/"+room.gameId+"/deck",{"deckId":id})
	if not result:
		return false
	if result.get("gameId")!=room.get("gameId") or result.get("friendDeckSelections",{}).get(net.account)!=id:
		front.notice.text = "房间卡组尚未更新，请重新选择。"
		return false
	room = result
	return true

func _battle(p: Control) -> void:
	var refs := []
	for card in deck.get("cards",[]):
		var id := str(card.id)
		if id not in refs:
			refs.append(id)
		if refs.size()==5:
			break
	for i in refs.size():
		var offset := i-(refs.size()-1)*.5
		var pic := UI.picture(p,UI.art(refs[i]),Rect2(390+offset*104,223+offset*offset*6,154,218))
		pic.pivot_offset = pic.size*.5
		pic.rotation = offset*.116
	if not deck:
		Front.button(p,"ManageDecks","前往我的卡组",Rect2(277,298,380,75),_manage)
	UI.text(p,_replacement(),Rect2(43,464,846,55),20,UI.GOLD,false,true)
	Front.button(p,"StartMatch","开始匹配",Rect2(183,536,568,80),_match,true,27).disabled = not deck

func _replacement() -> String:
	var qty := int(deck.get("ohrReplacementCount",0))
	if qty:
		return "联机时将有 %d 张未持有的 OHR 以普通版出战"%qty
	return "每回合 %d 秒"%int(room.get("turnTimerLimit",300))

func _search(p: Control) -> void:
	UI.panel(p,Rect2(409,91,116,116),Color("431724"),Color("852135"),58)
	Front.icon(p,"battle_menu",Rect2(437,119,60,60),Front.RED)
	UI.text(p,"正在寻找对手",Rect2(55,226,824,72),36,Color.WHITE,true,true)
	_counter = UI.text(p,"00:00",Rect2(55,304,824,64),28,UI.PALE,true,true)
	UI.text(p,deck.get("name",""),Rect2(55,378,824,48),22,Color("b3b3bc"),false,true)
	Front.button(p,"CancelMatch","取消匹配",Rect2(227,474,480,80),cancel_match)

func _friend_setup(p: Control) -> void:
	Front.icon(p,"user",Rect2(436,55,62,62),Front.RED)
	UI.text(p,"好友房间",Rect2(42,123,850,67),34,Color.WHITE,true,true)
	Front.button(p,"CreateRoom","创建房间",Rect2(119,220,696,84),_friend.bind("",{"turnTimerLimit":300}),true,26)
	UI.panel(p,Rect2(119,367,696,1),Color("393942"),Color.TRANSPARENT,0)
	UI.text(p,"加入已有房间",Rect2(119,413,694,61),23,Color("cdccd4"),true)
	var code := Front.field(p,Rect2(119,488,318,78),"8 位房间码")
	code.name = "RoomCode"
	code.max_length = 8
	Front.button(p,"JoinRoom","加入房间",Rect2(451,488,182,78),func(): _join(code.text))
	Front.button(p,"WatchRoom","观战",Rect2(647,488,168,78),func(): _join(code.text,true))
	code.text_submitted.connect(_join)

func _practice(p: Control) -> void:
	UI.text(p,"人机难度",Rect2(45,196,446,54),22,Color("cbcad4"),true)
	Front.button(p,"Simple","简单人机",Rect2(42,257,415,75),_difficulty.bind(false),not _hard)
	Front.button(p,"Hard","困难人机",Rect2(477,257,415,75),_difficulty.bind(true),_hard)
	if _hard:
		UI.text(p,"对手卡组",Rect2(45,351,446,54),22,Color("cbcad4"),true)
		for i in 2:
			var key: String = ["adventurer-guild","pure-yellow-steel"][i]
			Front.button(p,"Opponent%d"%i,["冒险家公会","纯黄钢兵"][i],Rect2(42+i*435,415,415,69),_opponent.bind(key),opponent==key,22)
		UI.text(p,_replacement(),Rect2(43,486,846,45),19,UI.GOLD,false,true)
	else:
		UI.text(p,"镜像卡组  ·  本机对战",Rect2(45,374,843,76),22,Color("c8c8d1"),false,true)
	Front.button(p,"StartPractice","开始练习",Rect2(183,536,568,80),_ai if _hard else _local,true,27).disabled=not deck

func _difficulty(value: bool) -> void:
	_hard = value
	open("practice")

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
		_search_since = Time.get_ticks_msec()
		open("battle")

func cancel_match() -> void:
	if queued and await _request("matchmaking/cancel",{}):
		queued=false
		open("battle")

func _enter(game_id: String, watching := false) -> void:
	_serial += 1
	_deck_request += 1
	queued=false
	room={}
	invite={}
	_choosing=false
	_close_picker()
	busy=false
	if watching:
		watch_game.emit(game_id)
	else:
		start_game.emit(game_id)

func _join(code: String, watching := false) -> void:
	code = code.strip_edges()
	if code.length()!=8 or not code.is_valid_int() or code[0] not in "0123456789":
		front.notice.text="请填写 8 位房间码。"
		return
	if watching:
		_rejoin_spectator(code)
	else:
		_friend("/join",{"roomCode":code})

func _rejoin_spectator(code: String) -> void:
	var response := await _request("friend/join",{"roomCode":code,"seat":"spectator"})
	if not response:
		return
	if response.get("mySeat")!="spectator" or response.get("roomCode")!=code:
		front.notice.text="无法进入观战席。"
		return
	_take_room(response)

func reconnect_waiting_spectator() -> void:
	if room.get("mySeat")=="spectator":
		_rejoin_spectator(str(room.roomCode))

func _friend(path: String,body: Dictionary) -> void:
	var r := await _request("friend"+path,body)
	if r.get("gameId"):
		_take_room(r)

func _room_post(path: String,body: Dictionary) -> void:
	if room:
		_friend("/"+room.gameId+"/"+path,body)

func _take_room(r: Dictionary) -> void:
	var watching: bool = r.get("mySeat")=="spectator" and net.account in r.get("spectatorIds",[])
	if r.get("started") and (watching or net.account in r.playerIds):
		_enter(r.gameId,watching)
		return
	if room==r:
		return
	room = r
	var selected := str(room.get("friendDeckSelections",{}).get(net.account,""))
	if selected and selected!=_preferred:
		_preferred = selected
		deck = {}
		for entry in decks:
			if entry.id==selected and entry.usable:
				deck=entry
				break
	open("friend")

func _room(p: Control) -> void:
	var mine: String = net.account
	var watching: bool = room.get("mySeat")=="spectator"
	var ready := bool(room.friendReady.get(mine,false))
	UI.text(p,"好友房间   "+str(room.roomCode),Rect2(42,194,482,72),29,UI.GOLD,true)
	Front.button(p,"CopyRoom","复制房间码",Rect2(539,200,172,59),func(): DisplayServer.clipboard_set(str(room.roomCode)),false,20)
	Front.button(p,"LeaveRoom","离开房间",Rect2(723,200,168,59),leave_room,false,20)
	if _choosing:
		Front.button(p,"ReturnRoom","返回房间",Rect2(43,279,234,56),_friends.bind(false))
		var list := members.filter(func(m):return m.uid not in room.participantIds)
		_page=clampi(_page,0,maxi(0,ceili(list.size()/4.0)-1))
		Front.button(p,"PreviousPage","上一页",Rect2(545,279,166,56),_turn.bind(-1)).disabled=_page==0
		Front.button(p,"NextPage","下一页",Rect2(724,279,166,56),_turn.bind(1)).disabled=(_page+1)*4>=list.size()
		if not list:
			UI.text(p,"暂无可邀请的在线玩家",Rect2(64,364,801,162),23,UI.PALE,false,true)
		for i in mini(4,list.size()-_page*4):
			var m: Dictionary = list[_page*4+i]
			Front.button(p,"Invite%d"%i,"邀请    "+str(m.displayName),Rect2(43,352+i*70,847,61),_send_invite.bind(m.uid))
		return
	for i in 2:
		var uid: Variant = room.playerIds[i] if room.playerIds.size()>i else null
		var nick := str(room.participantNames.get(str(uid),"等待加入"))
		var label := "已准备" if room.friendReady.get(str(uid)) else "未准备"
		UI.text(p,"%d    %s"%[i+1,nick],Rect2(45,278+i*74,542,68),24,UI.ICE,true)
		if not uid:
			Front.button(p,"Seat%d"%i,"入座",Rect2(673,278+i*74,217,62),_room_post.bind("seat",{"seat":"player"+str(i+1)}))
		else:
			UI.text(p,label,Rect2(659,278+i*74,230,65),22,UI.GREEN if room.friendReady.get(str(uid)) else Color("aaaab4"),false,true)
	var observers: Array = room.get("spectatorIds",[])
	var detail := "观战 %d 人"%observers.size()
	if not watching:
		detail += "    "+_replacement()
	UI.text(p,detail,Rect2(42,425,532,66),19,UI.GOLD)
	var hands := bool(room.get("openHands",false))
	var visibility := "观众可见双方手牌" if hands else "观众看不到隐藏手牌"
	if room.hostUid==mine:
		Front.button(p,"ToggleHands","关闭手牌公开" if hands else "向观众公开手牌",Rect2(590,428,301,62),_room_post.bind("visibility",{"openHands":not hands}),hands,21)
		Front.button(p,"ChoosePlayer","邀请在线玩家",Rect2(42,511,346,85),_friends.bind(true))
		UI.text(p,visibility+"，更改后双方需要重新准备。",Rect2(42,604,852,41),18,UI.PALE,false,true)
	else:
		UI.text(p,visibility,Rect2(543,425,348,66),21,UI.GOLD if hands else UI.PALE,true,true)
	if watching:
		if room.hostUid!=mine:
			UI.text(p,"观战无需选择卡组",Rect2(45,511,346,85),21,UI.PALE)
		Front.button(p,"LeaveWatch","退出观战",Rect2(417,511,474,85),leave_room)
		return
	if room.hostUid!=mine:
		UI.text(p,"双方准备后自动开局",Rect2(45,511,346,85),21,UI.PALE)
	Front.button(p,"ToggleReady","取消准备" if ready else "准备",Rect2(417,511,474,85),_ready_toggle.bind(ready),not ready,27).disabled=not deck or mine not in room.playerIds

func _ready_toggle(was_ready: bool) -> void:
	if not room or busy or not deck or net.account not in room.playerIds:
		return
	if not was_ready and room.friendDeckSelections.get(net.account)!=deck.id:
		if not await _send_room_deck(deck.id):
			return
	_room_post("ready",{"ready":not was_ready})

func _turn(delta: int) -> void:
	_page+=delta
	open("friend")

func _friends(value: bool) -> void:
	_choosing=value
	if value:
		net.send("requestOnlinePlayers")
	open("friend")

func _send_invite(uid: String) -> void:
	net.send("friendInvite:send",{"gameId":room.gameId,"targetUid":uid})

func leave_room() -> void:
	if room and await _request("friend/"+room.gameId+"/leave",{}):
		room={}
		_choosing=false
		open("friend")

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
				open("friend")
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
	if queued and is_instance_valid(_counter):
		var seconds := int((Time.get_ticks_msec()-_search_since)/1000.0)
		_counter.text = "%02d:%02d"%[floori(seconds/60.0),seconds%60]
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
			var section := "battle" if queued else "friend"
			room={}
			queued=false
			_choosing=false
			open(section)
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
	if is_instance_valid(_picker):
		_close_picker()
	elif queued:
		cancel_match()
	elif _choosing:
		_friends(false)
	elif room:
		leave_room()
	else:
		return false
	return true
