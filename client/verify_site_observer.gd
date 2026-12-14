extends SceneTree

# Exercise the production session wiring, including a reconnect race, without
# registering a real account or making any requests outside this fixture.
const Main := preload("res://main.tscn")
const GAME := "friend_01234567"

class Session extends "res://site_session.gd":
	var sent := []
	var joins := []
	var admit := true
	func api(path: String, data: Variant=null, _verb:="") -> Dictionary:
		if path=="/api/games/friend/join":
			joins.append(data)
			await get_tree().process_frame
			if not admit:
				return {"error":"房间已关闭","statusCode":404}
			return {"gameId":GAME,"roomCode":"01234567","started":true,"playerIds":["A","B"],
				"mySeat":"spectator","spectatorIds":[account]}
		if path=="/api/user/client-library":
			return {"decks":[]}
		if path=="/api/user/profile":
			return {"coins":108,"packsSinceSR":5,"packsSinceUR":14}
		return {}
	func send(key: String, data: Variant={}) -> bool:
		sent.append([key,data])
		return true

var failures := 0

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, what: String) -> void:
	if not ok:
		printerr("FAIL: "+what)
		failures+=1

func _view() -> Dictionary:
	var players:=[]
	for id in ["A","B"]:
		players.append({"uid":id,"displayName":id,"hand":[],"hand_count":5,"units":[],"items":[],
			"front":[],"back_count":0,"grave":[],"grave_count":0,"exile":[],"goddess":false,
			"deck_count":45,"timeRemaining":300000})
	return {"gameId":GAME,"watching":true,"scenario":"full","phase":"主要阶段","turn":1,
		"active":0,"revision":7,"step":"waiting","options":[],"buttons":[],"players":players,
		"events":[],"pending":null,"done":false,"attackers":[],"defender":-1,"chain":[],"resolutions":[]}

func _run() -> void:
	var game := Main.instantiate()
	var net := Session.new()
	game.net.free()
	game.net=net
	root.add_child(game)
	await process_frame
	net.user={"username":"viewer"}
	net.account="viewer"
	net.authenticated=true
	net.online=true
	game.front.profile={"coins":1}
	game.front.finish_login_intro()
	game.front.lobby()
	game._action("store")
	_check(game.front.profile.coins==108 and game.market.offers._coins.text=="108","fresh balance on store entry")
	game._back()
	game._action("friend")
	game.play._join("01234567",true)
	await process_frame
	var seat := {"gameId":GAME,"seat":"spectator"}
	var request := {"roomCode":"01234567","seat":"spectator"}
	_check(net.joins==[request] and net.sent==[["joinGame",seat]],"room admission before socket join")
	net.event.emit("gameStateUpdate",_view())
	_check(game.board.visible and game.state.get("watching") and game.panels.watching,"observer board")
	game._submit([9999])
	game._send_concede()
	game._page("surrender")
	_check(net.sent.size()==1 and not game.panels.visible,"no submit, concede or surrender")
	game._page("menu")
	var quit_button: Button
	for button in game.panels.find_children("*","Button",true,false):
		if button.text=="离开观战":
			quit_button=button
		_check(button.text!="认输","observer menu has no surrender")
	_check(quit_button!=null,"leave option")
	game.panels.dismiss()
	net.online=false
	net.connection.emit(false)
	net.online=true
	net.connection.emit(true)
	_check(net.joins==[request,request] and net.sent.size()==1,"reauthorize on reconnect")
	await process_frame
	_check(net.sent.size()==2 and net.sent.back()==["joinGame",seat],"same seat after reconnect")
	net.event.emit("gameStateUpdate",_view())
	net.connection.emit(false)
	net.connection.emit(true)
	game._page("leave")
	await process_frame
	_check(net.sent.size()==3 and net.sent.back()==["leaveGame",GAME],"leave cancels pending rejoin")
	_check(not game.game_id and not game.panels.watching and game.front.visible,"leave clears observer state")
	game.play._join("01234567",true)
	await process_frame
	net.event.emit("gameStateUpdate",_view())
	net.admit=false
	net.connection.emit(false)
	net.connection.emit(true)
	await process_frame
	_check(not game.game_id and not game.panels.watching and game.panels.page_kind=="problem","failed rejoin exits without fallback")
	_check(net.sent.all(func(entry):return entry[0]=="leaveGame" or entry==["joinGame",seat]),"no player command on any path")
	print("SITE OBSERVER failures ",failures)
	quit(int(failures>0))
