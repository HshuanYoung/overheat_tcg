extends SceneTree

# Offline navigation test. Route physical button presses through the viewport,
# while serving deterministic room/deck responses without opening any sockets.
const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
const Play := preload("res://site_play.gd")

class Session extends Node:
	signal event(key: String, data: Variant)
	var account := "player"
	var user := {"username":"Young"}
	var authenticated := true
	var online := true
	var fail := false
	var submitted := ""
	var all := [
		{"name":"真理与风花","id":"first","usable":true,"cards":[{"id":"105110115:SR"},{"id":"102050090:SR"},{"id":"101100096:OHR"}]},
		{"name":"未完成的卡组","id":"draft","usable":false,"reason":"49 / 50 张"},
		{"name":"冒险家公会","id":"second","usable":true,"cards":[{"id":"101100096:OHR"}]}
	]
	var room := {"gameId":"friend_local","participantIds":["player"],"participantNames":{"player":"Young"},"roomCode":"12345678","playerIds":["player"],"friendDeckSelections":{},"friendReady":{},"hostUid":"player"}
	func api(path: String,data: Dictionary={}) -> Dictionary:
		await get_tree().process_frame
		match path:
			"/api/user/client-library": return {"error":"网络繁忙"} if fail else {"decks":all.duplicate(true)}
			"/api/games/matchmaking":
				submitted = data.deckId
				return {"queued":true}
			"/api/games/matchmaking/status": return {"queued":true}
			"/api/games/matchmaking/cancel": return {"ok":true}
			"/api/games/friend","/api/games/friend/friend_local/status": return room.duplicate(true)
			"/api/games/friend/join":
				if data.get("roomCode")!="01234567" or data.get("seat")!="spectator":
					return {"error":"需要观战席"}
				room.merge({"roomCode":"01234567","playerIds":["host",null],"hostUid":"host","mySeat":"spectator","spectatorIds":[account]},true)
				return room.duplicate(true)
			"/api/games/friend/friend_local/visibility":
				room.openHands=data.openHands
				room.friendReady={}
				return room.duplicate(true)
			"/api/games/friend/friend_local/deck":
				if fail: return {"error":"切换失败"}
				room.friendDeckSelections[account] = data.deckId
				room.friendReady[account] = false
				return room.duplicate(true)
			"/api/games/friend/friend_local/ready":
				room.friendReady[account] = data.ready
				return room.duplicate(true)
			"/api/games/friend/friend_local/leave": return {"ok":true}
		return {"error":"未知请求 "+path}

var net := Session.new()
var front := Front.new()
var play := Play.new()
var failures := 0
var target := ""
var watching := ""
var shots := ""

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, label: String) -> void:
	if not ok:
		printerr("FAIL: "+label)
		failures+=1

func _capture(label: String) -> void:
	if not shots: return
	await create_timer(.3).timeout
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(label+".png"))==OK,label)

func _route(key: String) -> void:
	target = key
	if key=="back":
		if not play.back() and not front.back():
			front.lobby()
	elif key in ["battle","practice","friend"]:
		play.open(key)

func _control(key: String) -> Control:
	for node in front.find_children("*","Control",true,false):
		if node.is_visible_in_tree() and (node.name==key or node.get_meta("nav_action","")==key): return node
	return null

func _tap(key: String,touch:=false) -> void:
	await process_frame
	var control := _control(key)
	if not control:
		_check(false,"missing button "+key)
		return
	# Input uses window coordinates, including the black bars on 20:9 screens.
	var pos := root.get_final_transform()*control.get_global_rect().get_center()
	for down in [true,false]:
		if touch:
			var event := InputEventScreenTouch.new()
			event.position = pos
			event.pressed = down
			Input.parse_input_event(event)
		else:
			var mouse := InputEventMouseButton.new()
			mouse.position=pos
			mouse.global_position=pos
			mouse.button_index=MOUSE_BUTTON_LEFT
			mouse.pressed=down
			mouse.button_mask=MOUSE_BUTTON_MASK_LEFT if down else 0
			root.push_input(mouse,false)
		await process_frame
	await process_frame
	await process_frame

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="): shots=arg.trim_prefix("--capture=")
	UI.fonts()
	root.add_child(net)
	root.add_child(front)
	root.add_child(play)
	front.setup(net)
	front.action.connect(_route)
	play.setup(net,front)
	play.watch_game.connect(func(id:String):watching=id)
	front.profile={"coins":1680,"favoriteCardId":"fav_card_2"}
	front.lobby()
	await play.load_deck()
	await _capture("home")
	_check(_control("CoinBalance")==null and _control("Logout")==null, "account folded")
	await _tap("Account",true)
	_check(front.account_panel!=null and _control("CoinBalance")!=null,"touch opens account")
	await _capture("account")
	front.profile.coins=1600
	front.update_home()
	await process_frame
	var coins := _control("CoinBalance") as Label
	_check(coins!=null and coins.text=="1600","refresh balance in open account menu")
	_route("back")
	_check(front.account_panel==null,"close account before leaving")
	await _tap("battle_menu")
	_check(front.expanded=="battle_menu" and not front.active and _control("friend")!=null,"battle menu opens in place")
	await _capture("home-battle")
	await _tap("battle")
	_check(front.active=="battle" and _control("friend")==null and _control("battle_menu")==null,"standalone matchmaking")
	await _capture("match")
	await _tap("ChooseDeck")
	await play.load_deck()
	_check(_control("Deck0")!=null,"refresh keeps picker open")
	await _tap("Back")
	_check(_control("Deck0")==null and front.active=="battle","dismiss picker before leaving")
	await _tap("ChooseDeck",true)
	_check(_control("Deck1")!=null and (_control("Deck1") as Button).disabled,"draft disabled")
	await _capture("choose-deck")
	await _tap("Deck2")
	_check(play.deck.get("id")=="second" and not net.submitted and front.active=="battle","select without matchmaking")
	await _tap("StartMatch")
	_check(play.queued and net.submitted=="second","explicit matchmaking")
	await _tap("Back")
	_check(not play.queued and front.active=="battle","cancel before leaving matchmaking")
	await _tap("Back")
	await _tap("friend")
	_check(front.active=="friend" and _control("StartMatch")==null,"standalone friend room")
	await _capture("friend-entry")
	await _tap("CreateRoom")
	await _tap("ChooseDeck")
	net.fail=true
	await _tap("Deck0")
	_check(play.deck.get("id")=="second" and play.room.get("friendDeckSelections",{}).is_empty(),"failed room selection kept prior deck")
	net.fail=false
	await _tap("Deck0")
	_check(play.deck.get("id")=="first" and play.room.get("friendDeckSelections",{}).get("player")=="first" and not play.room.friendReady.get("player"),"server confirmed deck without ready")
	await _capture("friend-room")
	await _tap("ToggleReady")
	_check(play.room.friendReady.get("player")==true,"explicit ready")
	await _tap("ToggleHands",true)
	_check(play.room.get("openHands")==true and not play.room.friendReady.get("player"),"host can open hands and reset ready")
	await _tap("ToggleHands")
	_check(play.room.get("openHands")==false,"host can hide hands")
	await _tap("ToggleReady")
	await _tap("ChooseDeck")
	await _tap("Deck2")
	_check(play.deck.get("id")=="second" and not play.room.friendReady.get("player"),"switch clears ready")
	await _tap("ChooseDeck")
	await _tap("Deck0")
	await _tap("Back")
	_check(not play.room and front.active=="friend","leave room before returning")
	(_control("RoomCode") as LineEdit).text="1234567x"
	await _tap("WatchRoom")
	_check(not play.room and front.notice.text.contains("8 位"),"reject a malformed observer code")
	(_control("RoomCode") as LineEdit).text="01234567"
	await _tap("WatchRoom",true)
	_check(play.room.get("mySeat")=="spectator" and _control("ToggleHands")==null and _control("ChooseDeck")==null and _control("ToggleReady")==null,"observer takes no player seat or control")
	await _capture("friend-wait")
	await _tap("LeaveWatch")
	_check(not play.room and not watching,"observer may leave before start")
	net.room.started=true
	(_control("RoomCode") as LineEdit).text="01234567"
	await _tap("WatchRoom")
	_check(not play.room and watching=="friend_local","observe in-progress room without a deck")
	play.open("friend")
	await _tap("Back")
	await _tap("practice_menu",true)
	var tutorial := _control("tutorial")
	_check(tutorial!=null and tutorial.get_global_rect().end.y<=_control("practice").get_global_rect().position.y,"tutorial above practice")
	await _tap("tutorial",true)
	_check(target=="tutorial","touch opens tutorial directly")
	await _tap("practice",true)
	_check(front.active=="practice" and _control("sandbox")==null,"touch opens separate practice page")
	await _tap("Hard")
	await _tap("Opponent1")
	_check(play.opponent=="pure-yellow-steel","select cloud opponent")
	await _capture("practice")
	net.fail=true
	play.reload_changed_decks()
	_check(not play.deck and not play.decks,"discard stale deck before refresh")
	await process_frame
	_check(not play.deck,"failed refresh cannot revive deleted deck")
	net.fail=false
	net.all.remove_at(0)
	await play.load_deck()
	_check(not play.deck and (_control("StartPractice") as Button).disabled,"no fallback on deleted selection")
	await _tap("Back")
	await _tap("sandbox")
	_check(target=="sandbox","sandbox routed directly")
	front.resume_id="match_local"
	front.update_home()
	await _tap("collection")
	await _capture("home-collection")
	var square := _control("square")
	_check(square!=null and square.get_global_rect().end.y<=front.notice.position.y,"all collection entries fit above notice")
	for id in ["library","inventory","backs","ray","pets","store","square","resume"]:
		await _tap(id)
		_check(target==id,"route "+id)
	_route("back")
	_check(not front.expanded,"menu collapsed")
	play.reset()
	_check(ProjectSettings.get_setting("application/boot_splash/show_image", true) == false, "disable godot boot splash icon")
	front.login(false, "", true)
	_check(front._login_bg != null and front._login_bg.scale.x > 1.3 and front._login_frame != null and not front._login_frame.visible, "startup login intro zooms from zoomed-in bg")
	front.finish_login_intro()
	var login_center := front._login_frame.position + front._login_frame.size * 0.5
	_check(front._login_bg.scale == Vector2.ONE and front._login_frame.visible and login_center.distance_to(Vector2(800, 450)) <= 1.0, "centered login panel after intro")
	front.login(true)
	front.finish_login_intro()
	var reg_center := front._login_frame.position + front._login_frame.size * 0.5
	_check(front._login_frame.visible and reg_center.distance_to(Vector2(800, 450)) <= 1.0, "centered register panel")
	front.login()
	_check(not front.profile and not front.expanded and not play.deck and not play.decks,"logout reset")
	print("NAVIGATION failures ",failures)
	quit(int(failures>0))
