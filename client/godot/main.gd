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
var library := preload("res://site_library.gd").new()
var custom := preload("res://site_custom.gd").new()
var tutorial := preload("res://tutorial_controller.gd").new()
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
var _watching := false
var _watch_generation := 0
var _from_sandbox := false
var _pending_concede := false
var _refresh_generation := 0
var _local_match := false
var _local_strategy := "AUTO"
var _local_clocks := [300000, 300000]
var _local_clock_owner := -1
var _local_clock_tick := 0

func _ready() -> void:
	UI.fonts()
	add_child(net)
	add_child(play)
	add_child(market)
	for child in [front,full,board,library,custom,sandbox,panels]:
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
	custom.setup(net,front)
	net.connection.connect(_connection)
	net.event.connect(_event)
	net.expired.connect(_logout)
	front.action.connect(_action)
	play.start_game.connect(_join)
	play.watch_game.connect(_join.bind(true))
	play.practice.connect(_local)
	market.inspect.connect(panels.inspect)
	library.inspect.connect(panels.inspect)
	library.tab_requested.connect(_action)
	library.decks_changed.connect(play.reload_changed_decks)
	library.closed.connect(_collection_closed)
	sandbox.leave.connect(_return_to_lobby)
	sandbox.inspect.connect(panels.inspect)
	sandbox.start_game.connect(_join)
	board.command.connect(_submit)
	board.cinema.finished.connect(_cinema_done)
	board.page_requested.connect(_page)
	board.inspect.connect(_inspect_card)
	panels.z_index = 50
	panels.request.connect(_page)
	add_child(tutorial)
	tutorial.setup(hud,board,panels)
	tutorial.returned.connect(_return_to_lobby)
	full.battle.connect(_present)
	full.problem.connect(panels.problem)
	$Arena.set_lobby(false)
	front.login(false, "", true)
	front.check_registration.call_deferred()

func _logout(message: String) -> void:
	_refresh_generation+=1
	_clear_observer()
	tutorial.close()
	UI.use_back("default")
	custom.close()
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
	_pending_concede=false
	_local_match=false
	_reset_local_hud()
	front.login(false,message)

func _connection(ready: bool) -> void:
	UI.clear(status)
	if tutorial.active:
		return
	if not ready:
		_watch_generation+=1
		if net.authenticated:
			var label := "网络已断开  ·  本局可继续" if board.visible and not game_id else "正在重新连接…"
			UI.panel(status,Rect2(540,3,520,50),Color("401812f7"),UI.RED)
			UI.text(status,label,Rect2(546,3,508,50),21,UI.RED,true,true)
		return
	if game_id:
		if _watching:
			_restore_observer()
		else:
			_sync()
		return
	if play.room.get("mySeat")=="spectator":
		play.reconnect_waiting_spectator()
		return
	if board.visible or library.visible or custom.visible or sandbox.visible:
		return
	if not full.prepare(""):
		net.reset("卡库版本不完整，请更新客户端。")
		return
	net.codec=full.engine
	var initial := not front.profile and not front.active
	if initial:
		var epoch := net.epoch
		var version := await net.api("/api/version")
		if not net.authenticated or epoch!=net.epoch:
			return
		if version.get("clientProtocol")!="godot-v1" or not full.select_site_catalog(int(version.get("catalogSize",0))):
			net.reset("站点与客户端版本不匹配，请更新后重试。")
			return
		sandbox.codec.load_catalog(full.cards)
		library.metadata_loaded=false
		# The first visit to the shop and collection must already have the
		# authenticated profile, even if the player opens them immediately.
		var profile := await net.api("/api/user/profile")
		if not net.authenticated or epoch!=net.epoch:
			return
		if profile.has("error"):
			net.reset(str(profile.error))
			return
		front.profile=profile
		UI.use_back(str(front.profile.get("favoriteBackId","default")))
	board.faces=full.cards
	panels.faces=full.cards
	if not front.active:
		front.lobby()
		_refresh(not initial)
	play.load_deck()

func _refresh(reload_profile := true) -> void:
	_refresh_generation+=1
	var generation := _refresh_generation
	if reload_profile:
		var profile := await net.api("/api/user/profile")
		if not net.authenticated or generation!=_refresh_generation:
			return
		if not profile.has("error"):
			front.profile=profile
			UI.use_back(str(front.profile.get("favoriteBackId","default")))
	if front.active or not front.visible:
		return
	var current := await net.api("/api/games/current")
	if not net.authenticated or generation!=_refresh_generation:
		return
	if not current.has("error"):
		front.resume_id=str(current.gameId) if current.get("gameId") else ""
	front.update_home()

func _action(key: String) -> void:
	if key=="back":
		_back()
		return
	if tutorial.active or not net.authenticated or market.busy or play.busy or custom.busy:
		return
	if play.room or play.queued:
		front.notice.text="请先离开好友房间或取消匹配。"
		return
	if key=="logout":
		net.reset()
		return
	if not net.online and key not in ["practice","tutorial"]:
		if not front.visible:
			_collection_closed()
		front.notice.text="正在重新连接。"
		return
	# Ignore responses started before navigating away (e.g. stale coins after a purchase).
	_refresh_generation+=1
	if custom.visible:
		custom.close()
	match key:
		"tutorial":
			front.hide()
			UI.clear(status)
			board.quiet=quiet
			tutorial.open(net.account)
		"battle","friend","practice":
			play.open(key)
			if net.online:
				play.load_deck()
		"sandbox": _sandbox()
		"library","inventory":
			library.open("",key=="inventory")
			if library.visible:
				front.hide()
			else:
				_collection_closed()
		"backs","ray","pets":
			front.hide()
			custom.open(key)
		"store":
			market.store()
			market.refresh_balance()
		"square": market.square()
		"resume": _join(front.resume_id)

func _return_to_lobby() -> void:
	if not net.authenticated:
		return
	front.lobby()
	if net.online:
		_refresh()

func _collection_closed() -> void:
	if not net.authenticated:
		return
	if custom.visible:
		custom.close()
	if front.active in ["battle","practice"]:
		play.open(front.active)
		if net.online:
			_refresh()
	else:
		_return_to_lobby()
	if net.online:
		play.load_deck()

func _sandbox() -> void:
	if net.authenticated and net.online:
		front.hide()
		sandbox.open()

func _event(key: String, data: Variant) -> void:
	if tutorial.active:
		if key=="friendInvite:received":
			play.answer(false)
		return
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
			if play.invite and not library.visible and not custom.visible and not sandbox.visible and not market.busy and not market.packs:
				_invitation(data)
			else:
				play.answer(false)
		"gameError","error":
			thinking=false
			if _pending_concede and board.cinema.active:
				return
			_pending_concede=false
			if game_id and (not state or _watching):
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

func _join(id: String, watching := false) -> void:
	if tutorial.active or not id or not net.online or game_id==id:
		return
	game_id=id
	_watching=watching
	panels.watching=watching
	_local_match=false
	_refresh_generation+=1
	state={}
	_pending_concede=false
	_from_sandbox=sandbox.visible
	sandbox.hide()
	panels.dismiss()
	if library.visible:
		library.close(true)
	custom.close()
	popup.hide()
	front.hide()
	UI.clear(status)
	UI.panel(status,UI.SCREEN,UI.DEEP)
	UI.text(status,"正在同步战场…",Rect2(350,321,900,120),34,UI.ICE,true,true)
	UI.button(status,"返回大厅",Rect2(654,488,292,70),_home)
	_sync()

func _clear_observer() -> void:
	_watch_generation+=1
	_watching=false
	panels.watching=false

func _restore_observer() -> void:
	# A disconnect removes the watcher from the room. Recheck the seat via
	# HTTP first, and never fall back to joining as either active player.
	_watch_generation+=1
	var ticket := _watch_generation
	thinking=false
	var room := await net.api("/api/games/friend/join",{"roomCode":game_id.trim_prefix("friend_"),"seat":"spectator"})
	if ticket!=_watch_generation or not _watching or not net.online:
		return
	if room.get("gameId")!=game_id or room.get("mySeat")!="spectator" or not room.get("started"):
		_home()
		panels.problem(str(room.get("error","无法恢复观战，请重新加入好友房。")))
		return
	_sync()

func _sync() -> void:
	_resync=true
	thinking=true
	pending_since=Time.get_ticks_msec()
	net.send("joinGame",{"gameId":game_id,"seat":"spectator" if _watching else "player"})

func _reset_local_hud() -> void:
	_local_clocks=[300000,300000]
	_local_clock_owner=-1
	_local_clock_tick=0

func _tick_local_clock() -> void:
	if _local_clock_owner in [0,1] and _local_clock_tick>0 and not board.cinema.active:
		var elapsed := maxi(0,Time.get_ticks_msec()-_local_clock_tick)
		_local_clocks[_local_clock_owner]=maxi(0,_local_clocks[_local_clock_owner]-elapsed)
	_local_clock_tick=Time.get_ticks_msec()

func _local(request: Dictionary) -> void:
	if not net.authenticated or game_id or thinking:
		return
	state={}
	_pending_concede=false
	_from_sandbox=false
	_local_match=true
	_reset_local_hud()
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
		if bool(view.get("watching",false))!=_watching:
			_home()
			panels.problem("房间席位已变更，请重新加入。")
			return
		view.remote=game_id
		view.online=true
		view.watching=_watching
		view.mode=game_id.get_slice("_",0)
		if previous and previous.get("revision")==view.get("revision") and not view.get("error"):
			board.cinema.sync_time(view.get("cinema",{}))
			board.update_timers(view)
			return
		board.deck_title="好友房观战" if _watching else "云端对战"
		panels.share_code=""
	else:
		board.deck_title="简单人机"
		panels.share_code=full.encode_code(PackedStringArray(full.current.deck))
		if _local_match and not view.has("remote") and not view.get("online",false):
			_tick_local_clock()
			if view.get("players",[]).size()==2:
				view.players[0].petId=custom.selected_pet()
				view.players[1].petId="truth"
				var nickname: Variant = net.user.get("displayName")
				if not nickname:
					nickname=net.user.get("username")
				if nickname:
					view.players[0].displayName=nickname
			if not view.has("strategy"):
				view.strategy=_local_strategy
			if view.get("players",[]).size()==2 and not view.players[0].has("timeRemaining"):
				view.players[0].timeRemaining=_local_clocks[0]
				view.players[1].timeRemaining=_local_clocks[1]
				var active_clock := -1 if view.get("done",false) or view.get("step","") in ["waiting","order","first","rps","mulligan"] else int(view.get("actor",0))
				view.timerOwner=active_clock
				_local_clock_owner=active_clock
				_local_clock_tick=Time.get_ticks_msec()
	state=view
	if view.get("done",false):
		_pending_concede=false
	front.hide()
	board.show()
	if previous.is_empty() or view.get("done",false) or not panels.is_persistent_overlay():
		panels.dismiss()
	board.present(view,previous,quiet,played_id,restored)
	if view.step not in ["query","payment"]:
		played_id=0
	if _pending_concede and not game_id and not view.get("done",false):
		_send_concede()
		return
	if not board.cinema.active:
		_cinema_done()

func _maybe_auto_pass_local() -> void:
	if not _local_match or game_id or not state or state.get("done",false) or thinking or board.cinema.active:
		return
	if state.get("step","")!="counter" and state.get("phaseKey","")!="BATTLE_FREE":
		return
	if not state.get("buttons",[]).any(func(b): return int(b.get("id",0))==1007):
		return
	if _local_strategy=="OFF" or (_local_strategy=="AUTO" and state.get("options",[]).is_empty()):
		_submit.call_deferred([1007])

func _cinema_done() -> void:
	if tutorial.active:
		tutorial.after_cinema()
		return
	if not state or not board.visible:
		return
	if state.done:
		_pending_concede=false
		panels.outcome(state,quiet)
	elif _pending_concede:
		_send_concede()
	elif state.get("error"):
		panels.problem(str(state.error))
	else:
		_maybe_auto_pass_local()

func _submit(ids: Array) -> void:
	if _watching:
		return
	if tutorial.active:
		tutorial.submit(ids)
		return
	if board.cinema.active or thinking or not net.authenticated or not state or state.done:
		return
	if game_id and not net.online:
		return
	if not game_id and ids.size()==1 and int(ids[0]) in [1013,1014,1015]:
		_local_strategy=["ON","AUTO","OFF"][int(ids[0])-1013]
		state.strategy=_local_strategy
		_tick_local_clock()
		if state.get("players",[]).size()==2:
			state.players[0].timeRemaining=_local_clocks[0]
			state.players[1].timeRemaining=_local_clocks[1]
		board.present(state,state,true,played_id,false)
		_maybe_auto_pass_local()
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

func _send_concede() -> void:
	if _watching or not net.authenticated or not state or state.get("done",false):
		_pending_concede=false
		return
	if game_id:
		_pending_concede=true
		if not net.online:
			return
		net.send("gameAction",{"gameId":game_id,"action":"CLIENT_COMMAND","payload":{"revision":int(state.revision),"ids":[9999]}})
		return
	if board.cinema.active:
		board.cinema.skip()
	if thinking:
		_pending_concede=true
		return
	_pending_concede=false
	_submit([9999])

func _inspect_card(card: Dictionary) -> void:
	if tutorial.active:
		tutorial.inspect(card)
	else:
		panels.inspect(card)

func _page(key: String) -> void:
	if tutorial.active:
		if key=="menu":
			tutorial.pause()
		return
	if not state:
		return
	if _watching and key in ["surrender","concede","auto","again"]:
		return
	if board.cinema.active and key not in ["menu","surrender","concede","leave","home","rules","history","catalog","prompt"]:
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
				var users: Array = state.players.map(func(p):return {"user":p.get("displayName",p.get("name",p.get("uid","")))})
				panels.online_menu({"room":game_id,"seat":2 if _watching else 0,"mode":state.mode,"players":users},net.user.username,quiet,board.cinema.audio.muted)
			else:
				var players_list: Array = state.get("players", [])
				var p0_name := str(players_list[0].get("displayName", players_list[0].get("name", net.user.get("displayName", net.user.get("username", "我方"))))) if players_list.size() > 0 else "我方"
				var p1_name := str(players_list[1].get("displayName", players_list[1].get("name", "简单人机"))) if players_list.size() > 1 else "简单人机"
				panels.menu(quiet,board.cinema.audio.muted,[p0_name,p1_name])
		"catalog":
			if not game_id:
				panels.catalog(board.deck_title,full.decklist,_page.bind("menu"))
		"rules": panels.rules(_page.bind("menu") if panels.visible and panels.page_kind == "menu" else Callable())
		"prompt": panels.instructions(str(state.prompt))
		"history": panels.history(state.events)
		"auto":
			if not game_id and state.suggested:
				_submit(state.suggested)
		"surrender": panels.confirm()
		"concede":
			panels.dismiss()
			_send_concede()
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
	_clear_observer()
	thinking=false
	_resync=false
	_pending_concede=false
	_local_match=false
	_reset_local_hud()
	played_id=0
	state={}
	board.hide()
	panels.dismiss()
	UI.clear(status)
	if _from_sandbox:
		_from_sandbox=false
		sandbox.open()
	else:
		_return_to_lobby()

func _back() -> void:
	if tutorial.active:
		tutorial.back()
	elif popup.visible:
		_answer(false)
	elif panels.visible:
		panels.back()
	elif board.visible and board.cinema.active:
		return
	elif not net.authenticated:
		if front.registering and not front.busy:
			front.login()
	elif library.visible:
		library.close()
	elif custom.visible:
		if not custom.busy:
			_collection_closed()
	elif sandbox.visible:
		sandbox.back()
	elif board.visible:
		if not thinking and not board.back():
			_page("menu")
	elif game_id:
		_home()
	elif not market.back() and not play.back() and not front.back():
		if front.active:
			if front.active in ["store","square"] and net.online:
				play.load_deck()
			_return_to_lobby()

func _input(event: InputEvent) -> void:
	if event is InputEventScreenTouch or event is InputEventScreenDrag:
		var blocked := not board.visible or panels.visible or popup.visible
		if tutorial.active:
			var hovered := get_viewport().gui_get_hovered_control()
			blocked = blocked or tutorial.blocked() or (hovered != null and tutorial.ui.is_ancestor_of(hovered))
		board.track_touch(event,blocked)
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_back()
	elif event is InputEventMouseButton and event.pressed and event.button_index==MOUSE_BUTTON_RIGHT and board.visible:
		get_viewport().set_input_as_handled()
		if panels.visible or (tutorial.active and tutorial.blocked()) or not board.inspect_at(event.position):
			_back()

func _notification(what: int) -> void:
	if what==NOTIFICATION_WM_GO_BACK_REQUEST and is_node_ready():
		_back()
	if what==NOTIFICATION_APPLICATION_FOCUS_IN and is_node_ready() and net.online and not game_id and not board.visible:
		if library.visible:
			library.refresh_visible()
		elif front.visible:
			if front.active=="store":
				market.refresh_balance()
			elif front.active in ["battle","practice","friend"] and not play.queued and not play.busy:
				play.load_deck()
			elif not front.active:
				_refresh()
