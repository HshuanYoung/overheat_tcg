extends SceneTree

# Source-only verification. The default path intercepts both HTTPS and WSS
# before either transport is opened. Live mode is explicitly opt-in.
const Scene := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
var failed := false
var live := "--live" in OS.get_cmdline_user_args()
var use_library := "--library" in OS.get_cmdline_user_args()
var capture := "--capture" in OS.get_cmdline_user_args() and not live
var games := []
var confirmed := 0

class FakeAccount extends "res://cloud_auth.gd":
	var paths := []
	var secure := true
	var respond := 200
	var first_device := ""
	var sample := {}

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
			if action=="library":
				secure = secure and req.body_size_limit==2097152
				reply=sample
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
			secure=secure and msg.token==("b" if not tickets else "c").repeat(64) and not msg.has("session") and msg.get("viewEncoding")=="zlib-v1"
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
	var path := ProjectSettings.globalize_path("res://../../reports/P4-library/verification/")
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

func _check_views() -> void:
	# Independent Node zlib.deflateSync fixture with a Chinese phase label.
	var frame:=Marshalls.base64_to_raw("RgAAAHicq1bKL1CyUirLTC1X0lEqys/PVbJSMjQyNjE1U9KBCFtVKxVkJBanKlkpPV2/8+nGhqftbU+XtCvpKJWUFuUpWRnW1gIALsMZbg==")
	var packet:=FakeLink.decode_packet(frame,false)
	check(packet.view.phase=="对局准备" and packet.room=="123456","independent zlib fixture")
	for length in [0,71,2097153]:
		frame.encode_u32(0,length)
		check(not FakeLink.decode_packet(frame,false),"invalid decompressed size")
	var text:='{"op":"lobby"}'.to_utf8_buffer()
	check(FakeLink.decode_packet(text,true).op=="lobby","old service JSON")
	var header:=PackedByteArray([0,0,0,0])
	header.encode_u32(0,text.size())
	check(not FakeLink.decode_packet(header+text.compress(FileAccess.COMPRESSION_DEFLATE),false),"binary non-view refused")
	print("CLOUD zlib-v1 passed: independent compressed view, legacy text, invalid lengths and non-view packets")

func _read_library(game) -> void:
	var lobby=game.online
	var lib=lobby.library
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return lib.visible and not lib.loading,"library response")
	if failed:
		return
	check(not lib.error and not lib.owned.is_empty(),"nonempty personal inventory")
	var index:int=lib.decks.find_custom(func(row):return not row.refs.is_empty())
	check(index>=0,"at least one usable deck")
	if failed:
		return
	_press(lib,"卡牌库存")
	check(lib.filtered.size()==lib.owned.size(),"inventory contents")
	_press(lib,"网页卡组")
	lib._goto_deck(floori(index/5.0))
	lib._pick(index)
	var expected:String=lib.preview.code
	_press(lib.content,"选用此卡组")
	check(not lib.visible and lobby.code==expected and lobby.deck_field.text==expected and lobby.link.codec.decode_code(expected).size()==50,"deck prepared locally")
	check(not lobby.link.locking_deck and lobby.link.stage=="lobby","selection does not queue")

func _library_mock(game) -> void:
	var lobby=game.online
	var lib=lobby.library
	var net=lobby.link
	var auth=net.cloud
	var stock:={}
	var all_cards:Dictionary=JSON.parse_string(net.codec.dispatch('{"op":"catalog"}'))
	for c in all_cards.cards:
		if not c.uniqueId.ends_with(":adjusted"):
			stock[c.uniqueId]=1+stock.size()%4
	var valid:={"name":"银乐共鸣","code":"GihIjIjYIbNV_aYMVz8mHJLFwSjDyA","count":50,"usable":true,"reason":"","missingCount":3}
	var sample:={"user":"qa-user","decks":[valid,{"name":"未完成的试验卡组","code":"","count":28,"usable":false,"reason":"牌组必须有 50 张卡牌。"},
		{"name":"五色集结","code":lobby.example,"count":50,"usable":true,"reason":""},{"name":"黄蓝绿 · 速攻","count":50,"code":"GihIjIjYAl8uKH2gEywlFmGYAA","usable":true},
		{"name":"五彩应援","count":50,"code":"GihIjIjYAl7ZKu5W5YNmv5ZtoA","usable":true},{"name":"损坏的分享码","code":"broken","count":50,"usable":true}],"inventory":stock}
	check("library" not in auth.paths,"no automatic library call")
	auth.sample=sample
	await _shot("lobby")
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return not lib.loading,"read library")
	check(lib.visible and lib.decks.size()==6 and lib.owned.size()==649 and auth.secure,"library size and headers")
	check(lib.counts[""].copies==1621 and lib.counts[""].kinds==649,"shared inventory and totals")
	for t in ["UNIT","ITEM","STORY"]:
		check(lib.counts[t].copies>0,"category "+t)
	await _shot("decks")
	_press(lib.content,"下一页")
	check(lib.card_page==1,"deck preview page")
	lib._pick(1)
	check(not lib.preview.code,"incomplete blocked")
	await _shot("unusable")
	_press(lib,"下一页")
	check(lib.deck_index==5 and not lib.preview.refs,"local validation blocks malformed share")
	_press(lib,"卡牌库存")
	await _shot("inventory")
	_press(lib.results,"下一页")
	check(lib.card_page==1,"stock page")
	lib._filter("ITEM")
	check(lib.filtered.size()==lib.counts["ITEM"].kinds,"inventory type filter")
	lib._filter("")
	lib.field.text="102050090"
	lib.field.text_changed.emit(lib.field.text)
	check(lib.filtered.size()==1,"adjusted printing counted once")
	await _shot("search")
	for tile in lib.results.get_children():
		if tile.has_meta("printing"):
			tile.pressed.emit()
			break
	check(game.panels.visible,"card inspection")
	game._back()
	game._back()
	check(not lib.visible and lobby.code==lobby.example,"cancel without selection")
	await _read_library(game)
	await _shot("selected")
	check(lobby.code==valid.code,"changed from sample")
	var selected:String=lobby.code
	net._receive({"op":"queued"})
	lib.open(lobby.example)
	check(not lib.visible and lobby.code==selected,"queued lock")
	var room:={"op":"room","room":"123456","mode":"friend","state":"waiting","owner":"qa-user","host":"","seat":0,
		"openHands":false,"listed":false,"players":[{"user":"qa-user","ready":false,"online":true},{"user":"","ready":false,"online":false}],"spectators":[],"remaining":0}
	net._receive(room)
	_press(lobby,"网页卡组 / 库存")
	check(lib.visible,"unready room can import")
	room.players[0].ready=true
	net._receive(room)
	check(not lib.visible and not net.can_select_deck() and lobby.code==selected,"late data cannot replace locked deck")
	await process_frame
	net._receive({"op":"lobby"})
	auth.respond=503
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return not lib.loading,"service error")
	check(lib.error and net.stage=="lobby","library failure preserves session")
	auth.respond=200
	auth.sample={"user":"other","decks":[],"inventory":{}}
	_press(lib,"重新读取")
	await _until(func():return not lib.loading,"owner mismatch")
	check(lib.error and not lib.decks and not lib.owned,"another owner rejected")
	auth.sample={"user":"qa-user","decks":[],"inventory":{}}
	_press(lib,"重新读取")
	await _until(func():return not lib.loading,"empty account")
	check(not lib.error and not lib.decks and not lib.owned,"empty state")
	_press(lib,"卡牌库存")
	_press(lib,"返回")
	check(not lib.visible,"stock closed")
	_press(lobby,"退出登录")
	await _until(func():return net.stage=="login","clear library")
	check(not lobby.chosen_owner and lobby.code==lobby.example,"selected personal deck cleared")
	_login(game,{"username":"sample","password":"offline-fixture"})
	await _until(func():return net.stage=="lobby","login again")
	auth.respond=401
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return net.stage=="login","expired library authorization")
	check(not lib.visible and not auth.has_session(),"expired library account cleared")
	auth.respond=200
	_login(game,{"username":"sample","password":"offline-fixture"})
	await _until(func():return net.stage=="lobby","restore mock")
	print("CLOUD library passed: ownership, 649 inventory printings, filters, independent paging, deck selection, lock, errors and expiry")

func _mock() -> void:
	_check_views()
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
	await _library_mock(game)
	if failed:
		return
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
	if use_library:
		for game in games:
			await _read_library(game)
			if failed:
				return
		print("CLOUD both accounts loaded their own inventory and selected independently validated decks")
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
		print("CLOUD zlib-v1 views received: ",net.compressed_views," / ",peer.compressed_views)
		print("CLOUD LIVE passed: surrender, result agreement and both server logouts")

func _run() -> void:
	UI.fonts(true)
	if live:
		await _real()
	else:
		await _mock()
	if not failed:
		quit()
