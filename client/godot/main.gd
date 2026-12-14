extends Node3D

const UI := preload("res://duel_theme.gd")
var net := preload("res://site_session.gd").new()
var front := preload("res://site_front.gd").new()
var play := preload("res://site_play.gd").new()
var market := preload("res://site_market.gd").new()
var sandbox := preload("res://site_sandbox.gd").new()
var board := preload("res://duel_board.gd").new()
var panels := preload("res://duel_panels.gd").new()
var full := preload("res://full_lobby.gd").new()
var library := preload("res://cloud_library.gd").new()
@onready var hud: CanvasLayer = $HUD
var state := {}
var game_id := ""
var quiet := false
var thinking := false
var played_id := 0
var status: Control
var popup: Control
var pending_since := 0
var _resync := false
var _from_sandbox := false

func _ready() -> void:
	UI.fonts()
	add_child(net)
	add_child(play)
	add_child(market)
	for child in [front,full,board,library,sandbox,panels]:
		hud.add_child(child)
		child.hide()
	status = UI.layer(hud)
	popup = UI.layer(hud)
	popup.hide()
	front.setup(net)
	play.setup(net,front)
	market.setup(net,front,full.cards)
	sandbox.setup(net,full.cards)
	library.setup(net,full)
	net.connection.connect(_connection)
	net.event.connect(_event)
	net.expired.connect(_logout)
	front.action.connect(_action)
	play.start_game.connect(_join)
	play.practice.connect(_local)
	play.choose_deck.connect(func(): library.open(""))
	play.sandbox.connect(_sandbox)
	market.inspect.connect(panels.inspect)
	library.inspect.connect(panels.inspect)
	library.selected.connect(_selected)
	sandbox.leave.connect(func(): sandbox.hide(); play.open("practice"))
	sandbox.inspect.connect(panels.inspect)
	sandbox.start_game.connect(_join)
	board.command.connect(_submit)
	board.cinema.finished.connect(_cinema_done)
	board.page_requested.connect(_page)
	board.inspect.connect(panels.inspect)
	panels.z_index = 50
	panels.request.connect(_page)
	full.battle.connect(_present)
	full.problem.connect(panels.problem)
	$Arena.set_lobby(false)
	front.login()
	front.check_registration.call_deferred()

func _logout(message: String) -> void:
	game_id=""
	state={}
	board.hide()
	board.state={}
	if library.visible:
		library.close(true)
	play.reset()
	market.reset()
	sandbox.reset()
	sandbox.hide()
	panels.dismiss()
	popup.hide()
	UI.clear(popup)
	UI.clear(status)
	full.current={}
	full.decklist=[]
	panels.share_code=""
	thinking=false
	played_id=0
	_from_sandbox=false
	front.login(false,message)

func _connection(ready: bool) -> void:
	UI.clear(status)
	if not ready:
		if net.authenticated:
			var label := "网络已断开  ·  本局可继续" if board.visible and not game_id else "正在重连备用站…"
			UI.panel(status,Rect2(540,3,520,50),Color("401812f7"),UI.RED)
			UI.text(status,label,Rect2(546,3,508,50),21,UI.RED,true,true)
		return
	if game_id:
		_sync()
		return
	if board.visible or library.visible or sandbox.visible:
		return
	if not full.prepare(""):
		net.reset("卡库版本不完整，请更新客户端。")
		return
	net.codec=full.engine
	if not front.profile and not front.active:
		var version := await net.api("/api/version")
		if not net.authenticated:
			return
		if version.get("clientProtocol")!="godot-v1" or int(version.get("catalogSize",0))!=full.cards.size():
			net.reset("站点与客户端版本不匹配，请更新后重试。")
			return
	board.faces=full.cards
	panels.faces=full.cards
	if not front.active:
		front.lobby()
		_refresh()
	play.load_deck()

func _refresh() -> void:
	var profile := await net.api("/api/user/profile")
	if not net.authenticated:
		return
	if not profile.has("error"):
		front.profile=profile
	var current := await net.api("/api/games/current")
	if not net.authenticated:
		return
	front.resume_id=str(current.gameId) if current.get("gameId") else ""
	if front.visible and not front.active:
		front.lobby()

func _action(key: String) -> void:
	if key=="back":
		_back()
		return
	if not net.authenticated or market.busy or play.busy:
		return
	if play.room or play.queued:
		front.notice.text="请先离开好友房间或取消匹配。"
		return
	if key=="logout":
		net.reset()
		return
	if not net.online and key!="practice":
		front.notice.text="正在重新连接备用站。"
		return
	match key:
		"battle","practice": play.open(key)
		"library": library.open("",true)
		"store": market.store()
		"square": market.square()
		"resume": _join(front.resume_id)

func _selected(_code: String, _title: String) -> void:
	play.load_deck(library.selected_id)

func _sandbox() -> void:
	if net.authenticated and net.online:
		sandbox.open()

func _event(key: String, data: Variant) -> void:
	match key:
		"gameStateUpdate":
			if game_id and data is Dictionary and data.get("gameId")==game_id and data.has("players"):
				_present(data)
		"gameTimerUpdate":
			if game_id and data.gameId==game_id and state and state.get("step") not in ["rps","first","order"]:
				for player in state.players:
					var left: Variant=data.players.get(player.uid,{}).get("timeRemaining")
					if left!=null:
						player.timeRemaining=left
				board.update_timers(state)
		"friendInvite:received":
			if play.invite and not library.visible and not sandbox.visible:
				_invitation(data)
			else:
				play.answer(false)
		"gameError","error":
			thinking=false
			if game_id and not state:
				_home()
			panels.problem(str(data.get("message","操作失败")) if data is Dictionary else str(data))

func _invitation(data: Dictionary) -> void:
	UI.clear(popup)
	popup.mouse_filter=Control.MOUSE_FILTER_STOP
	popup.show()
	UI.panel(popup,UI.SCREEN,Color("000000a0"))
	var box := UI.panel(popup,Rect2(431,280,738,340),UI.INK,UI.GOLD)
	UI.text(box,"好友约战",Rect2(42,23,650,60),32,UI.GOLD,true,true)
	UI.text(box,str(data.hostName)+" 邀请你加入房间 "+str(data.roomCode),Rect2(42,101,650,76),25,UI.ICE,false,true)
	UI.button(box,"拒绝",Rect2(56,218,303,72),_answer.bind(false))
	UI.button(box,"接受",Rect2(379,218,303,72),_answer.bind(true),UI.GREEN)

func _answer(accept: bool) -> void:
	popup.hide()
	play.answer(accept)

func _join(id: String) -> void:
	if not id or not net.online or game_id==id:
		return
	game_id=id
	state={}
	_from_sandbox=sandbox.visible
	sandbox.hide()
	panels.dismiss()
	if library.visible:
		library.close(true)
	popup.hide()
	front.hide()
	UI.clear(status)
	UI.panel(status,UI.SCREEN,UI.DEEP)
	UI.text(status,"正在同步战场…",Rect2(350,321,900,120),34,UI.ICE,true,true)
	UI.button(status,"返回大厅",Rect2(654,488,292,70),_home)
	_sync()

func _sync() -> void:
	_resync=true
	thinking=true
	pending_since=Time.get_ticks_msec()
	net.send("joinGame",{"gameId":game_id,"seat":"player"})

func _local(request: Dictionary) -> void:
	if not net.authenticated or game_id or thinking:
		return
	state={}
	_from_sandbox=false
	full.start(request)

func _present(view: Dictionary) -> void:
	if not net.authenticated:
		return
	thinking=false
	UI.clear(status)
	var restored := _resync and not state.is_empty()
	var previous := {} if _resync else state
	_resync=false
	if game_id:
		view.remote=game_id
		view.online=true
		view.watching=false
		view.mode=game_id.get_slice("_",0)
		if previous and previous.get("revision")==view.get("revision") and not view.get("error"):
			board.cinema.sync_time(view.get("cinema",{}))
			board.update_timers(view)
			return
		board.deck_title="云端对战"
		panels.share_code=""
	else:
		board.deck_title="简单人机"
		panels.share_code=full.engine.encode_code(PackedStringArray(full.current.deck))
	state=view
	front.hide()
	board.show()
	panels.dismiss()
	board.present(view,previous,quiet,played_id,restored)
	if view.step not in ["query","payment"]:
		played_id=0
	if not board.cinema.active:
		_cinema_done()

func _cinema_done() -> void:
	if not state or not board.visible:
		return
	if state.done:
		panels.outcome(state)
	elif state.get("error"):
		panels.problem(str(state.error))

func _submit(ids: Array) -> void:
	if board.cinema.active or thinking or not net.authenticated or not state or state.done:
		return
	if game_id and not net.online:
		return
	board.stop_motion()
	for item in state.options:
		if item.kind=="play" and item.type=="STORY" and int(item.id) in ids:
			played_id=int(item.cardId)
	thinking=true
	if game_id:
		pending_since=Time.get_ticks_msec()
		thinking=net.send("gameAction",{"gameId":game_id,"action":"CLIENT_COMMAND","payload":{"revision":int(state.revision),"ids":ids}})
		return
	var epoch := net.epoch
	var result := await full.act(int(state.revision),ids)
	if epoch!=net.epoch:
		return
	thinking=false
	if result.has("players"):
		_present(result)
	else:
		panels.problem(str(result.get("error","无法完成操作")))

func _process(_dt: float) -> void:
	if thinking and game_id and net.online and not board.cinema.active and Time.get_ticks_msec()-pending_since>8000:
		# Re-read authority on timeout. Never replay an unacknowledged command.
		_sync()

func _page(key: String) -> void:
	if not state or board.cinema.active:
		return
	board.stop_motion()
	match key:
		"motion":
			quiet=not quiet
			board.quiet=quiet
			$Arena.set_motion(not quiet)
			_page("menu")
		"sound":
			board.cinema.audio.muted=not board.cinema.audio.muted
			_page("menu")
		"menu":
			if game_id:
				var users: Array = state.players.map(func(p):return {"user":p.get("name",p.uid)})
				panels.online_menu({"room":game_id,"seat":0,"mode":state.mode,"players":users},net.user.username,quiet,board.cinema.audio.muted)
			else:
				panels.menu(quiet,board.cinema.audio.muted)
		"catalog":
			if not game_id:
				panels.catalog(board.deck_title,full.decklist,_page.bind("menu"))
		"rules": panels.rules()
		"prompt": panels.instructions(str(state.prompt))
		"history": panels.history(state.events)
		"auto":
			if not game_id and state.suggested:
				_submit(state.suggested)
		"surrender": panels.confirm()
		"concede":
			panels.dismiss()
			_submit([9999])
		"home","leave": _home()
		"again":
			if not game_id:
				_local(full.current)
			else:
				_home()

func _home() -> void:
	if game_id:
		net.send("leaveGame",game_id)
	game_id=""
	thinking=false
	_resync=false
	played_id=0
	state={}
	board.hide()
	panels.dismiss()
	UI.clear(status)
	front.lobby()
	if _from_sandbox:
		_from_sandbox=false
		play.open("practice")
		sandbox.open()
	elif net.online:
		_refresh()

func _back() -> void:
	if board.visible and board.cinema.active:
		return
	if popup.visible:
		_answer(false)
	elif panels.visible:
		panels.back()
	elif not net.authenticated:
		if front.registering and not front.busy:
			front.login()
	elif library.visible:
		library.close()
	elif sandbox.visible:
		sandbox.back()
	elif board.visible:
		if not thinking and not board.back():
			_page("menu")
	elif game_id:
		_home()
	elif not market.back() and not play.back():
		front.lobby()
		_refresh()

func _input(event: InputEvent) -> void:
	if event is InputEventScreenTouch or event is InputEventScreenDrag:
		board.track_touch(event,not board.visible or panels.visible or popup.visible)
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_back()
	elif event is InputEventMouseButton and event.pressed and event.button_index==MOUSE_BUTTON_RIGHT and board.visible:
		get_viewport().set_input_as_handled()
		if panels.visible or not board.inspect_at(event.position):
			_back()

func _notification(what: int) -> void:
	if what==NOTIFICATION_WM_GO_BACK_REQUEST and is_node_ready():
		_back()
