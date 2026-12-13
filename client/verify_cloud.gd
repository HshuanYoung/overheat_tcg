extends SceneTree

# Source-only verification. The default path intercepts both HTTPS and WSS
# before either transport is opened. Live mode is explicitly opt-in.
const Scene := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
var failed := false
var live := "--live" in OS.get_cmdline_user_args()
var capture := "--capture" in OS.get_cmdline_user_args() and not live
var games := []
var confirmed := 0

class FakeAccount extends "res://cloud_auth.gd":
	var paths := []
	var secure := true
	var respond := 200
	var first_device := ""

	func _start(req: HTTPRequest, endpoint: String, headers: PackedStringArray, raw: String) -> Error:
		secure = secure and endpoint.begins_with("https://hsyoung.icu/api/client/") and req.max_redirects==0
		var action := endpoint.get_file()
		var data: Dictionary = JSON.parse_string(raw)
		paths.append(action)
		if not first_device:
			first_device=data.device
		secure = secure and first_device==data.device and data.device.length()==64
		var reply := {"user":"qa-user","token":"b".repeat(64)}
		if action=="login":
			secure = secure and data.get("username")=="sample" and data.get("password")=="offline-fixture"
			secure = secure and headers.size()==2
			reply.session="a".repeat(64)
		else:
			secure = secure and data.size()==1 and ("Authorization: Bearer "+"a".repeat(64)) in headers
			reply.token="c".repeat(64)
		if respond==302:
			reply={"error":"private response text"}
		req.request_completed.emit.call_deferred(HTTPRequest.RESULT_SUCCESS,respond,PackedStringArray(),JSON.stringify(reply).to_utf8_buffer())
		return OK

class FakeLink extends "res://online_link.gd":
	var secure := true
	var tickets := 0
	func _open_wire(endpoint: String) -> void:
		secure = secure and endpoint=="wss://hsyoung.icu/battle/"
		_stage("connecting")
		_authenticate()
	func _send(raw: String) -> bool:
		var msg: Dictionary=JSON.parse_string(raw)
		if msg.op=="login":
			secure=secure and msg.token==("b" if not tickets else "c").repeat(64) and not msg.has("session")
			secure=secure and _ticket=="" and identity=="" and msg.device==device and msg.pack==codec.pack_version()
			tickets+=1
			_receive({"op":"welcome","user":"qa-user","pack":msg.pack})
			_receive({"op":"lobby"})
		return true

func _initialize() -> void:
	call_deferred("_run")

func check(ok: bool, label: String) -> void:
	if not ok and not failed:
		failed=true
		printerr("FAIL: "+label)
		quit(1)

func _until(ready: Callable, label: String) -> void:
	var limit := Time.get_ticks_msec()+25000
	while not failed and not ready.call():
		if Time.get_ticks_msec()>limit:
			check(false,"timeout "+label)
			return
		await create_timer(.025).timeout
	await process_frame

func _press(node, label: String) -> void:
	for child in node.get_children():
		if child is Button and child.visible and not child.disabled and child.text==label:
			child.pressed.emit()
			return
	check(false,"missing button "+label)

func _shot(label: String) -> void:
	if not capture:
		return
	await create_timer(.35).timeout
	await RenderingServer.frame_post_draw
	var path := ProjectSettings.globalize_path("res://../../reports/P4-cloud/verification/")
	DirAccess.make_dir_recursive_absolute(path)
	check(root.get_texture().get_image().save_png(path+"auth-"+label+".png")==OK,"screenshot")

func _new_game():
	var game=Scene.instantiate()
	game.slot="user://qa-cloud-%d-%d"%[OS.get_process_id(),games.size()]
	if not live:
		game.online.link.cloud.free()
		game.online.link.free()
		game.online.link=FakeLink.new()
		game.online.link.cloud.free()
		game.online.link.cloud=FakeAccount.new()
	root.add_child(game)
	games.append(game)
	game.online.link.device=Crypto.new().generate_random_bytes(32).hex_encode()
	game.online.link.cloud.signed_out.connect(func(ok): confirmed+=1 if ok else 0)
	_press(game.home,"联机对战   ↗")
	return game

func _login(game, input: Dictionary) -> void:
	game.online.name_field.text=input.username
	var field: LineEdit=game.online.password_field
	field.text=input.password
	check(field.secret and field.virtual_keyboard_type==LineEdit.KEYBOARD_TYPE_PASSWORD,"masked credentials")
	_press(game.online,"登录备用站")
	check(field.text.is_empty(),"password erased")

func _mock() -> void:
	var game=_new_game()
	var lobby=game.online
	var net=lobby.link
	var auth=net.cloud
	var creds:={"username":"sample","password":"offline-fixture"}
	await _shot("cloud")
	_press(lobby,"本机测试")
	await _shot("local")
	_press(lobby,"备用站账号")
	auth.respond=302
	_login(game,creds)
	await _until(func():return net.stage=="login","redirect")
	check("重定向" in net.feedback and not net.cloud.has_session() and not net.tickets,"redirect rejected")
	auth.respond=401
	_login(game,creds)
	await _until(func():return net.stage=="login","invalid credentials")
	check(not net.cloud.has_session() and "密码" in net.feedback,"failed login")
	auth.respond=200
	_login(game,creds)
	await _until(func():return net.stage=="lobby","mock login")
	check(auth.has_session() and net.tickets==1 and net.secure,"login ticket")
	net._lost("连接已断开，请重新连接。")
	await _shot("reconnect")
	_press(lobby,"重新连接")
	await _until(func():return net.stage=="lobby","refresh ticket")
	check(net.tickets==2 and net.secure,"one-time refresh")
	_press(lobby,"退出登录")
	await _until(func():return net.stage=="login","logout")
	check(not auth.has_session() and confirmed==1 and auth.secure,"sign out")
	check(auth.paths==["login","login","login","ticket","logout"],"API sequence")
	_login(game,creds)
	await _until(func():return net.stage=="lobby","new login")
	net._lost("连接已断开。")
	auth.respond=401
	_press(lobby,"重新连接")
	await _until(func():return net.stage=="login","expired session")
	check(not auth.has_session() and "过期" in net.feedback,"expired session cleared")
	print("CLOUD MOCK passed: login, redirect rejection, password clearing, WSS ticket, refresh, logout and expiry")

func _real() -> void:
	var file := OS.get_environment("OVERHEAT_QA_CREDENTIALS")
	if not file or not FileAccess.file_exists(file):
		check(false,"missing build test credentials")
		return
	var doc := JSON.new()
	if doc.parse(FileAccess.get_file_as_string(file).trim_prefix("\ufeff"))!=OK or not doc.data is Array or doc.data.size()!=2:
		check(false,"expected two test accounts")
		return
	var a=_new_game()
	var b=_new_game()
	var net=a.online.link
	var peer=b.online.link
	for index in range(2):
		var row: Variant = doc.data[index]
		if not row is Dictionary or not row.get("username") is String or not row.get("password") is String:
			check(false,"invalid credential format")
			return
		_login(games[index],row)
	# Avoid keeping user names or passwords beyond the login requests.
	doc=null
	await _until(func():return net.stage=="lobby" and peer.stage=="lobby","two HTTPS and WSS logins")
	if failed:
		return
	check(net.user!=peer.user and net.cloud.has_session() and peer.cloud.has_session(),"distinct sessions")
	print("CLOUD authenticated two distinct test accounts")
	_press(a.online,"公开匹配")
	await _until(func():return net.stage=="queued" or net.stage=="room","first queued")
	if failed or net.stage!="queued":
		check(false,"unexpected public player, stopping")
		return
	_press(b.online,"公开匹配")
	await _until(func():return a.board.visible and b.board.visible,"opponents ready")
	if failed:
		return
	if net.room.room!=peer.room.room or net.room.players[1].user!=peer.user or peer.room.players[0].user!=net.user:
		check(false,"unexpected opponent, stopping")
		return
	for index in range(4):
		var revision:int=net.view.revision
		var actor=a if net.can_act() else b
		_press(actor.board,"代打一步")
		await _until(func():return net.view and peer.view and int(net.view.revision)>revision and net.view.revision==peer.view.revision,"advance")
		if failed:
			return
	print("CLOUD public queue, paired, both acting seats advanced")
	var before:Dictionary=peer.view
	peer.socket.close()
	await _until(func():return peer.stage=="login" and net.room.get("state")=="paused","disconnect")
	if failed:
		return
	_press(b.online,"重新连接")
	await _until(func():return peer.view and peer.room.state=="playing" and net.room.state=="playing","new ticket")
	if failed:
		return
	check(peer.view==before and peer._ticket=="" and not peer.identity,"exact private view after reconnect")
	print("CLOUD reconnect with fresh ticket and identical view")
	_press(b.board,"菜单")
	_press(b.panels,"认输")
	_press(b.panels,"确认认输")
	await _until(func():return net.stage=="finished" and peer.stage=="finished","surrender")
	if failed:
		return
	check(net.result.reason=="SURRENDER" and peer.result.winner==net.result.winner and int(net.result.winner)==int(net.room.seat),"same winner")
	for game in games:
		_press(game.panels,"返回联机大厅")
		_press(game.online,"退出登录")
	await _until(func():return net.stage=="login" and peer.stage=="login","sign out")
	check(confirmed==2 and not net.cloud.has_session() and not peer.cloud.has_session(),"logout confirmation")
	if not failed:
		print("CLOUD LIVE passed: surrender, result agreement and both server logouts")

func _run() -> void:
	UI.fonts(true)
	if live:
		await _real()
	else:
		await _mock()
	if not failed:
		quit()
