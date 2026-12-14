extends SceneTree

# Source-only verification. The default path intercepts both HTTPS and WSS
# before either transport is opened. Live mode is explicitly opt-in.
const Scene := preload("res://duel.tscn")
const UI := preload("res://duel_theme.gd")
var failed := false
var live := "--live" in OS.get_cmdline_user_args()
var use_library := "--library" in OS.get_cmdline_user_args()
var use_editor := "--editor" in OS.get_cmdline_user_args()
const SEED_CODE := "GihIjIjYGTovnjmfgpP_JeoLo_uA"
var capture := "--capture" in OS.get_cmdline_user_args() and not live
var games := []
var confirmed := 0

class FakeAccount extends "res://cloud_auth.gd":
	var paths := []
	var secure := true
	var respond := 200
	var first_device := ""
	var sample := {}
	var writes := []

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
			secure = secure and (action=="save" or data.size()==1) and ("Authorization: Bearer "+"a".repeat(64)) in headers
			reply.token="c".repeat(64)
			if action=="library":
				secure = secure and req.body_size_limit==2097152
				reply=sample
			if action=="save":
				secure=secure and endpoint==API+"deck/save" and data.requestId.length()==32 and data.requestId.is_valid_hex_number()
				writes.append(data)
				if respond==200:
					var id: String=data.get("id","c_"+data.requestId)
					var prior: int=sample.decks.find_custom(func(row):return row.get("id")==id)
					var code: String=sample.decks[0].code if data.cards.size()==50 else ""
					var row:={"name":data.name,"id":id,"revision":"d".repeat(64),"editable":true,
						"cards":data.cards,"count":data.cards.size(),"usable":not code.is_empty(),"code":code}
					if prior>=0:
						sample.decks.remove_at(prior)
					sample.decks.push_front(row)
					reply={"user":"qa-user","deck":row}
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
		if child is Button and child.visible and not child.disabled and (child.text==label or child.get_meta("label","")==label or child.tooltip_text==label):
			child.pressed.emit()
			return
	check(false,"missing button "+label)

func _shot(label: String) -> void:
	if not capture:
		return
	await create_timer(.35).timeout
	await RenderingServer.frame_post_draw
	var path := ProjectSettings.globalize_path("res://../../reports/P4-motion/verification/")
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

func _fill(field: LineEdit, value: String) -> void:
	field.text=value
	field.text_changed.emit(value)

func _tile(node: Control, key: String, ref: String) -> void:
	for child in node.get_children():
		if child is Button and child.visible and not child.disabled and child.get_meta(key,"")==ref:
			child.pressed.emit()
			return
	check(false,"missing "+key+" "+ref)

func _editor_copy(game) -> void:
	# Live mode only calls this path. The original id/revision must not be submitted.
	var lobby=game.online
	var lib=lobby.library
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return not lib.loading,"read seed")
	if failed or lib.error or lib.decks.size()!=1:
		check(false,"expected a dedicated account with one seeded deck")
		return
	var seed:Dictionary=lib.decks[0]
	if not seed.editable or seed.title!="钢铁阵线" or seed.code!=SEED_CODE or seed.cards.size()!=50 or not seed.refs or (
			seed.id.length()!=16 or not seed.id.is_valid_hex_number() or seed.id!=seed.id.to_lower()):
		check(false,"unexpected seed")
		return
	var marker:="p4godot_"+Crypto.new().generate_random_bytes(8).hex_encode()
	_press(lib.content,"编辑卡组")
	_press(lib.editor,"另存为")
	_fill(lib.editor.copy_field,marker)
	if live:
		print("CLOUD editor marker ",marker)
	_press(lib.editor.dialog,"保存副本")
	await _until(func():return not lib.loading and (not lib.editor or not lib.editor.saving),"create QA copy")
	if failed or lib.editor or lib.error or lib.decks.size()!=2:
		check(false,"could not confirm QA copy")
		return
	var copy:Dictionary=lib.preview
	check(copy.title==marker and copy.id!=seed.id and copy.cards==seed.cards and copy.code==seed.code and
		lib.decks.any(func(row):return row.id==seed.id and row.revision==seed.revision and row.cards==seed.cards),"copy and seed verification")
	_press(lib,"返回")
	if not failed:
		print("CLOUD editor copy passed: read back 50 precise entries, source unchanged")

func _tap(x: int, y: int) -> void:
	for down in [true,false]:
		var event:=InputEventMouseButton.new()
		event.position=root.get_final_transform()*Vector2(x,y)
		event.global_position=event.position
		event.button_index=MOUSE_BUTTON_LEFT
		event.pressed=down
		event.button_mask=MOUSE_BUTTON_MASK_LEFT if down else 0
		root.push_input(event,false)
		await process_frame

func _editor_mock(game, stock: Dictionary) -> void:
	var lobby=game.online
	var lib=lobby.library
	var net=lobby.link
	var auth=net.cloud
	var selected:String=lobby.code
	var entries:=Array(net.codec.decode_code(SEED_CODE)).map(func(ref):return {"id":ref})
	entries[0].skinEnabled=true
	var seed:={"name":"钢铁阵线","code":SEED_CODE,"count":50,"usable":true,"id":"0123456789abcdef",
		"editable":true,"revision":"b".repeat(64),"cards":entries}
	auth.sample={"user":"qa-user","decks":[seed],"inventory":stock}
	await _editor_copy(game)
	if failed:
		return
	check(auth.writes.size()==1 and not auth.writes[0].has("id") and not auth.writes[0].has("revision"),"copy is a create request")
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return not lib.loading,"read QA copy")
	_press(lib.content,"编辑卡组")
	var edit=lib.editor
	var copy_id:String=edit.original.id
	check(edit.cards==entries and edit.cards[0].skinEnabled and not edit.dirty(),"snapshot keeps skins")
	_fill(edit.name_field,"钢铁阵线 · 强化")
	await _shot("edit")
	_press(edit.list,"下一页")
	check(edit.list_page==1,"list pagination")
	_press(edit.list,"上一页")
	_fill(edit.name_field,"变更测试")
	_press(edit,"保存卡组")
	await _until(func():return not lib.editor and not lib.loading,"rename")
	check(lib.preview.id==copy_id and lib.preview.title=="变更测试" and lib.preview.cards==entries and
		auth.writes[1].revision=="d".repeat(64),"updated copy and unchanged ordering")
	_press(lib.content,"编辑卡组")
	edit=lib.editor
	_tile(edit.list,"remove",entries[0].id)
	check(edit.cards.size()==49,"one-card deletion")
	auth.respond=409
	_press(edit,"保存草稿")
	await _until(func():return not edit.saving,"conflict")
	check(edit.conflict and edit.cards.size()==49 and edit.save_button.disabled and edit.dialog.visible,"conflict preserves draft")
	await _shot("conflict")
	_press(edit.dialog,"继续编辑")
	game._back()
	check(edit.dialog.visible,"Android back guarded")
	await _shot("discard")
	_press(edit.dialog,"继续编辑")
	_press(edit,"另存为")
	_fill(edit.copy_field,"草稿副本")
	await _shot("copy")
	auth.respond=503
	_press(edit.dialog,"保存副本")
	await _until(func():return not edit.saving,"failure keeps draft")
	var request_id: String=auth.writes.back().requestId
	check(edit.cards.size()==49 and not auth.writes.back().has("id"),"failed create")
	auth.respond=200
	_press(edit,"另存为")
	check(edit.copy_field.text=="草稿副本","retry retains label")
	_press(edit.dialog,"保存副本")
	await _until(func():return not lib.editor and not lib.loading,"retry")
	check(auth.writes.back().requestId==request_id and lib.preview.count==49 and not lib.preview.refs,"same idempotency key and draft blocked")
	await _shot("draft")
	if capture:
		await _tap(487,55)
	else:
		_press(lib,"新建卡组")
	edit=lib.editor
	if not edit:
		check(false,"new deck button through the viewport")
		return
	check(edit.matches.size()==657 and not edit.cards and edit.save_button.disabled,"empty editor")
	_fill(edit.name_field,"我的调整版")
	if capture:
		await _tap(182,474)
		check(edit.cards.size()==1,"add through viewport")
		await _tap(1396,236)
		check(edit.cards.is_empty(),"remove through viewport")
		print("CLOUD editor viewport passed: new, add and remove")
	_press(edit.filters,"稀有度")
	await _shot("rarity")
	_press(edit.dialog,"PR")
	check(edit.matches.size()==52,"exact rarity filter")
	_press(edit.filters,"PR")
	_press(edit.dialog,"全部")
	_fill(edit.search_field,"102050085")
	for ref in ["102050085:PR","102050085:U","102050085:PR","102050085:U","102050085:PR"]:
		_tile(edit.browse,"add",ref)
	check(edit.cards.size()==4 and edit.counts["102050085:PR"]==2 and edit.counts["102050085:U"]==2,"mixed rarities share copy cap")
	while edit.cards:
		edit._change(edit.cards.back().id,-1)
	_fill(edit.search_field,"")
	_press(edit.browse,"下一页")
	check(edit.page==1,"catalog pages independently")
	_press(edit.filters,"道具")
	check(edit.matches.size()==lib.counts.ITEM.kinds,"catalog category")
	_press(edit.filters,"全部")
	_press(edit.filters,"仅神蚀")
	check(edit.matches.size()>=3 and edit.catalog[edit.matches[0]].godMark,"mark filter")
	for i in range(11):
		edit._change(edit.matches[floori(i/4.0)],1)
	check(edit.cards.size()==10 and edit.marks==10,"god mark limit")
	for i in range(10):
		edit._change(edit.cards.back().id,-1)
	_press(edit.filters,"仅神蚀")
	_fill(edit.search_field,"102050090")
	var adjusted:="102050090:SR:adjusted"
	var base:="102050090:SR"
	check(edit.matches.size()==4 and edit._stock(adjusted)==edit._stock(base),"adjusted shares inventory")
	_tile(edit.browse,"add",adjusted)
	_tile(edit.browse,"add",base)
	check(edit.cards==[{"id":adjusted}] and "混用" in edit.status.text,"version conflict")
	await _shot("versions")
	_tile(edit.browse,"printing",adjusted)
	check(game.panels.visible,"inspect exact printing")
	game._back()
	for i in range(4):
		_tile(edit.browse,"add",adjusted)
	check(edit.cards.size()==4 and not edit._why(adjusted).is_empty(),"four-copy limit")
	_tile(edit.browse,"remove",adjusted)
	_press(edit,"保存草稿")
	await _until(func():return not lib.editor and not lib.loading,"save draft")
	check(lib.preview.count==3 and lib.preview.cards[0].id==adjusted and "草稿" in lib._notice,"save feedback")
	_press(lib.content,"编辑卡组")
	edit=lib.editor
	_fill(edit.name_field,"准备锁定中保护的内容")
	net._receive({"op":"queued"})
	check(not lib.visible and not net.can_select_deck() and lobby.code==selected,"lock interrupts editing")
	net._receive({"op":"lobby"})
	_press(lobby,"网页卡组 / 库存")
	await _until(func():return not lib.loading,"recover editor")
	check(lib.editor and lib.editor.title=="准备锁定中保护的内容" and lib.editor.cards.size()==3,"recover named working copy")
	_press(lib.editor,"返回卡库")
	_press(lib.editor.dialog,"放弃修改")
	_press(lib,"返回")
	check(not lib.visible and lobby.code==selected and auth.secure,"editor never replaces ready selection")
	await process_frame
	check(auto_accept_quit,"window close mode restored")
	print("CLOUD editor passed: drafts, rename, skins, retry, conflict, save as, lock recovery, marks, exact versions and counts")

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
	check(lib.visible and lib.decks.size()==6 and lib.owned.size()==655 and auth.secure,"library size and headers")
	check(lib.counts[""].copies==1636 and lib.counts[""].kinds==655,"shared inventory and totals")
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
	check(lib.filtered.size()==2,"adjusted SR and OHR each share their original stock")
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
	await _editor_mock(game,stock)
	if failed:
		return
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
	print("CLOUD library passed: ownership, 655 inventory printings, filters, independent paging, deck selection, lock, errors and expiry")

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
	if use_editor:
		if not net.user.begins_with("p4t_") or not net.user.ends_with("_1") or net.user.length()!=30 or (
				not net.user.substr(4,24).is_valid_hex_number() or peer.user!=net.user.left(29)+"2"):
			check(false,"editor requires a dedicated test pair")
			return
		await _editor_copy(a)
		if failed:
			return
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
