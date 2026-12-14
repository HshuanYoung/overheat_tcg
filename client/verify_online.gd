extends SceneTree

# Run only against the temporary loopback service from verify-online.ps1.
# No identity, real clipboard or game saves enter the test logs.
const Scene := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
var games := []
var tickets := {}
var url := ""
var failed := false
var capture := "--capture" in OS.get_cmdline_user_args()

func _initialize() -> void:
	call_deferred("_run")

func check(ok: bool, message: String) -> void:
	if not ok and not failed:
		printerr("FAIL: "+message)
		failed = true
		quit(1)

func _until(callback: Callable, name: String) -> void:
	var deadline := Time.get_ticks_msec()+14000
	while not callback.call() and not failed:
		if Time.get_ticks_msec() > deadline:
			for g in games:
				var n = g.online.link
				print("Seat ",n.user," ",n.stage," ",n.room.get("state","")," ",n.feedback," revision=",n.view.get("revision",0))
			check(false,"timeout "+name)
			return
		await create_timer(.02).timeout
	await process_frame

func _shot(game, label: String) -> void:
	if capture:
		for g in games:
			g.hud.visible = g==game
		await create_timer(.35).timeout
		await RenderingServer.frame_post_draw
		var path := ProjectSettings.globalize_path("res://../../reports/P4-motion/verification/")
		DirAccess.make_dir_recursive_absolute(path)
		check(root.get_texture().get_image().save_png(path+"online-"+label+".png")==OK,"save "+label)

func _press(node, label: String) -> void:
	if failed:
		return
	for child in node.get_children():
		if child is Button and (child.text == label or child.get_meta("label","") == label or child.tooltip_text == label) and child.visible and not child.disabled:
			child.pressed.emit()
			return
	check(false,"button "+label)

func _new(player: int):
	var g = Scene.instantiate()
	g.slot = "user://qa-online-%d-%d" % [OS.get_process_id(),games.size()]
	games.append(g)
	root.add_child(g)
	g.hud.visible=games.size()==1
	_press(g.home,"联机对战   ↗")
	_press(g.online,"本机测试")
	var net=g.online.link
	net.address=url
	net.device=Crypto.new().generate_random_bytes(32).hex_encode()
	g.online.token_field.text=tickets["guest"+str(player)]
	g.online.token_field.text_changed.emit(g.online.token_field.text)
	_press(g.online,"连接")
	return g

func _lobby(g) -> bool:
	return g.online.link.stage=="lobby"

func _ready_pair(a,b) -> void:
	_press(a.online,"准备对战")
	await _until(func():return a.online.link.room.players[0].ready,"ready A")
	_press(b.online,"准备对战")
	await _until(func():return a.board.visible and b.board.visible,"open table")

func _progress(a,b,actions: int) -> void:
	for i in range(actions):
		if failed:
			return
		var net=a.online.link
		var rev:int=net.view.revision
		var actor=a if int(net.view.rawActor)==0 else b
		var idle=b if actor==a else a
		check(actor.online.link.can_act() and not idle.online.link.can_act(),"only actor can act")
		check(not idle.state.options and not idle.state.buttons and not idle.state.suggested,"idle controls hidden")
		idle._submit([9999])
		check(not idle.online.link.sending,"idle click blocked")
		if i<2 and actor.state.step=="mulligan":
			actor.board.primary.pressed.emit()
		else:
			_press(actor.board,"代打一步")
		await _until(func():return int(net.view.get("revision",0))>rev and net.view.revision==b.online.link.view.get("revision",0),"advance "+str(i))

func _surrender(a,b) -> void:
	var idle=b if int(a.online.link.view.rawActor)==0 else a
	_press(idle.board,"菜单")
	_press(idle.panels,"认输")
	_press(idle.panels,"确认认输")
	await _until(func():return a.online.link.stage=="finished" and b.online.link.stage=="finished","surrender")
	check(a.online.link.result.reason=="SURRENDER" and int(a.online.link.result.winner)==(1 if idle==a else 0),"surrender receipt")
	await _shot(idle,"surrender")
	for g in [a,b]:
		_press(g.panels,"返回联机大厅")
		check(_lobby(g),"back to lobby")

func _friend(a,b,c) -> void:
	var host=a.online.link
	var other=b.online.link
	var watch=c.online.link
	_press(a.online,"公开房间")
	_press(a.online,"建房并入座")
	await _until(func():return host.stage=="room","create")
	b.online.number=host.room.room
	_press(b.online,"入座")
	await _until(func():return other.stage=="room" and host.room.players[1].user,"join")
	_press(c.online,"刷新")
	await _until(func():return not watch.listings.is_empty(),"list")
	c.online.number=host.room.room
	_press(c.online,"观战")
	await _until(func():return watch.stage=="room" and host.room.spectators.size()==1,"watch")
	await _shot(a,"friend")
	_press(a.online,"准备对战")
	await _until(func():return host.room.players[0].ready,"confirm readiness before settings")
	_press(a.online,"管理房间")
	await _shot(a,"settings")
	_press(a.online.get_child(-1),"公开手牌")
	await _until(func():return host.room.openHands and not host.room.players[0].ready,"readiness reset")
	_press(a.online,"管理房间")
	_press(a.online.get_child(-1),"隐藏手牌")
	await _until(func():return not host.room.openHands,"private room")
	_press(a.online,"管理房间")
	_press(a.online.get_child(-1),"移出")
	_press(a.online.get_child(-1),"确认移出")
	await _until(func():return _lobby(b),"owner removes player")
	b.online.number=host.room.room
	_press(b.online,"入座")
	await _until(func():return other.stage=="room" and host.room.players[1].user,"rejoin")
	print("OWNER passed: readiness reset, hand policy change, remove and rejoin")
	await _ready_pair(a,b)
	await _until(func():return c.board.visible,"spectator board")
	check(host.room.host==host.user and not other._host and not watch._host,"only host resolves")
	check(not watch.view.players[0].hand and not watch.view.players[1].hand and not watch.can_act(),"private observer")
	check(host.view.players[0].hand.size()==4 and other.view.players[0].hand.size()==4,"own projected hand")
	check(not host.view.players[1].hand and not other.view.players[1].hand,"opponent hand hidden")
	await _shot(c,"private")
	await _shot(a,"actor")
	await _progress(a,b,6)
	var before:Dictionary=host.view
	host.socket.close()
	await _until(func():return host.stage=="login" and other.room.state=="paused","host dropped")
	await _shot(b,"paused")
	_press(a.online,"重新连接")
	await _until(func():return host.view and host.room.state=="playing" and other.room.state=="playing","host replay")
	check(host.view==before,"host recovered exact view")
	await _progress(a,b,2)
	await _surrender(a,b)
	await _until(func():return watch.stage=="finished","observer end")
	_press(c.panels,"返回联机大厅")
	print("FRIEND passed: listed room, private observer, 8 actions, host reconnect and exact replay, out-of-turn surrender")
	_press(c.online,"房主观战")
	_press(c.online,"公开手牌")
	_press(c.online,"建房并观战")
	await _until(func():return watch.stage=="room","create observer owner")
	for g in [a,b]:
		g.online.number=watch.room.room
		_press(g.online,"入座")
		await _until(func():return g.online.link.stage=="room","seat")
	await _ready_pair(a,b)
	await _until(func():return c.board.visible,"open hands")
	check(watch.view.players[0].hand.size()==4 and watch.view.players[1].hand.size()==4 and not watch.can_act(),"public observer")
	check(host.room.host==host.user and not watch._host,"observer owner is not host")
	await _shot(c,"open")
	_press(c.board,"菜单")
	_press(c.panels,"离开观战")
	await _until(func():return _lobby(c),"observer leave")
	await _progress(a,b,2)
	await _surrender(a,b)
	print("WATCH passed: observer owner, visible hands, A hosts and continues after owner leaves")

func _match(a,b) -> void:
	_press(a.online,"公开匹配")
	await _until(func():return a.online.link.stage=="queued","queue")
	_press(a.online,"取消匹配")
	await _until(func():return _lobby(a),"cancel")
	_press(a.online,"公开匹配")
	await _until(func():return a.online.link.stage=="queued","requeue")
	_press(b.online,"公开匹配")
	await _until(func():return a.board.visible and b.board.visible,"public match")
	check(not a.online.link._host and not b.online.link._host and a.online.link.room.mode=="match","server adjudication")
	await _progress(a,b,4)
	var before:Dictionary=b.online.link.view
	var old_socket=b.online.link.socket
	var replacement=_new(2)
	await _until(func():return replacement.board.visible and b.online.link.stage=="login","other device")
	check(replacement.online.link.view==before,"takeover view")
	print("TAKEOVER close code=",old_socket.get_close_code()," reason=",old_socket.get_close_reason())
	check(not b.online.link.identity,"kicked notification "+b.online.link.feedback)
	await _progress(a,replacement,2)
	await _surrender(a,replacement)
	print("MATCH passed: queue, cancel, 6 actions, cross-device takeover, no login loop, surrender")
	_press(a.online,"公开匹配")
	await _until(func():return a.online.link.stage=="queued","full queue")
	_press(replacement.online,"公开匹配")
	await _until(func():return a.board.visible and replacement.board.visible,"full match")
	var count:=0
	for i in range(600):
		if a.online.link.stage=="finished" or failed:
			break
		var chosen=a if int(a.online.link.view.rawActor)==0 else replacement
		var prev:int=a.online.link.view.revision
		_press(chosen.board,"代打一步")
		count+=1
		await _until(func():return a.online.link.stage=="finished" or (int(a.online.link.view.revision)>prev and a.online.link.view.revision==replacement.online.link.view.revision),"complete duel step")
	await _until(func():return a.online.link.stage=="finished" and replacement.online.link.stage=="finished","full end")
	check(a.online.link.result.winner==replacement.online.link.result.winner and int(a.online.link.result.winner)>=0 and a.online.link.result.reason!="SURRENDER","winner agreement")
	await _shot(a,"result")
	print("DUEL passed: real match actions=",count," turn=",a.online.link.view.turn," winner=",a.online.link.result.winner," reason=",a.online.link.result.reason)

func _run() -> void:
	url=OS.get_environment("P4_LOOPBACK")
	if not url.begins_with("ws://127.0.0.1:") or not OS.has_environment("OVERHEAT_TICKETS"):
		check(false,"expected private test service")
		return
	tickets=JSON.parse_string(FileAccess.get_file_as_string(OS.get_environment("OVERHEAT_TICKETS")))
	UI.fonts(true)
	var a=_new(1)
	var b=_new(2)
	var c=_new(3)
	await _until(func():return _lobby(a) and _lobby(b) and _lobby(c),"login")
	if not failed:
		await _shot(a,"lobby")
		await _friend(a,b,c)
	if not failed:
		await _match(a,b)
	if failed:
		return
	for g in games:
		g.online.link.logout()
		g.online.back()
		check(g.home.visible and not g.connected_game and not FileAccess.file_exists(g.checkpoint("full")),"back to offline")
	print("ONLINE zlib-v1 views received: ",a.online.link.compressed_views," / ",b.online.link.compressed_views," / ",c.online.link.compressed_views)
	print("ONLINE UI passed")
	quit()
