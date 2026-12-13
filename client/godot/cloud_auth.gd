extends Node

# This origin is not derived from the editable local test URL. A session is
# only ever sent as an HTTPS bearer credential. Only tickets cross the WSS.
const API := "https://hsyoung.icu/api/client/"
const BATTLE := "wss://hsyoung.icu/battle/"

signal authorized(ticket: String)
signal failed(text: String)
signal signed_out(confirmed: bool)
signal library_ready(data: Dictionary)
signal library_error(message: String)
signal deck_saved(deck: Dictionary)
signal deck_error(code: int, message: String)

var account := ""
var _session := ""
var _pending: HTTPRequest

func has_session() -> bool:
	return not _session.is_empty()

func login(username: String, password: String, device: String) -> void:
	_post("login", {"username":username, "password":password, "device":device})

func refresh(device: String) -> void:
	_post("ticket", {"device":device})

func library(device: String) -> void:
	if has_session() and not is_instance_valid(_pending):
		_post("library", {"device":device})

func save_deck(device: String, draft: Dictionary) -> void:
	if not has_session() or is_instance_valid(_pending):
		deck_error.emit(0,"暂时无法提交，请稍后重试。")
		return
	var body := draft.duplicate()
	body.device = device
	_post("deck/save",body)

func cancel() -> void:
	if is_instance_valid(_pending):
		_pending.cancel_request()
		_pending.queue_free()
		_pending = null

func forget() -> void:
	cancel()
	_session = ""
	account = ""

func logout(device: String) -> void:
	cancel()
	if not has_session():
		signed_out.emit(true)
		return
	_post("logout", {"device":device})
	_session = ""
	account = ""

func _post(action: String, body: Dictionary) -> void:
	cancel()
	var request := HTTPRequest.new()
	add_child(request)
	_pending = request
	request.timeout = 12.0
	request.body_size_limit = 2097152 if action=="library" else 16384
	request.max_redirects = 0
	request.set_tls_options(TLSOptions.client())
	request.request_completed.connect(_completed.bind(action,request),CONNECT_ONE_SHOT)
	var headers := PackedStringArray(["Content-Type: application/json","Accept: application/json"])
	if action!="login":
		headers.append("Authorization: Bearer "+_session)
	var error := _start(request,API+action,headers,JSON.stringify(body))
	if error != OK:
		_completed(HTTPRequest.RESULT_CANT_CONNECT,0,[],PackedByteArray(),action,request)

func _start(request: HTTPRequest, endpoint: String, headers: PackedStringArray, body: String) -> Error:
	return request.request(endpoint,headers,HTTPClient.METHOD_POST,body)

static func _valid_key(value: Variant) -> bool:
	if not value is String or value.length()!=64:
		return false
	for c in value:
		if c not in "0123456789abcdef":
			return false
	return true

func _completed(result: int, code: int, _headers: PackedStringArray, bytes: PackedByteArray,
		action: String, request: HTTPRequest) -> void:
	if _pending != request:
		return
	_pending = null
	request.queue_free()
	var ok := result == HTTPRequest.RESULT_SUCCESS and code >= 200 and code < 300
	if action=="logout":
		signed_out.emit(ok)
		return
	if action=="deck/save":
		if code in [401,403]:
			forget()
			failed.emit("登录已失效。重新登录同一账号，打开卡库可继续编辑。")
			return
		if not ok:
			var messages := {400:"名称或构筑不符合要求，请检查并重试。",404:"网页卡组已删除。",
				409:"网页卡组已被修改。",429:"保存过于频繁，请稍后重试。"}
			deck_error.emit(code,messages.get(code,"未确认保存结果。请保持内容不变，再试一次。"))
			return
		var reply := JSON.new()
		if reply.parse(bytes.get_string_from_utf8())!=OK or not reply.data is Dictionary or reply.data.get("user")!=account or not reply.data.get("deck") is Dictionary:
			deck_error.emit(0,"保存结果无法核对，当前编辑内容已保留。")
			return
		deck_saved.emit(reply.data.deck)
		return
	if action=="library":
		# A failed read must not disconnect an otherwise usable lobby.
		if code in [401,403]:
			forget()
			failed.emit("登录已失效，请重新登录备用站。")
			return
		var doc := JSON.new()
		if not ok:
			library_error.emit("读取过于频繁，请稍后再试。" if code==429 else "未能读取网页卡组和库存，请重试。")
		elif doc.parse(bytes.get_string_from_utf8())!=OK or not doc.data is Dictionary or doc.data.get("user")!=account or not doc.data.get("decks") is Array or not doc.data.get("inventory") is Dictionary:
			library_error.emit("卡库数据无法核对，请稍后重试。")
		else:
			library_ready.emit(doc.data)
		return
	if not ok:
		if code in [401,403]:
			forget()
			failed.emit("重连凭据已过期，请重新登录。" if action=="ticket" else "备用站账号或密码不正确。")
		elif code==429:
			failed.emit("登录过于频繁，请稍后再试。")
		elif result==HTTPRequest.RESULT_REDIRECT_LIMIT_REACHED or code in [301,302,303,307,308]:
			failed.emit("登录地址发生重定向，已停止连接。")
		else:
			failed.emit("无法连接备用站，请检查网络后重试。")
		return
	# Never print a malformed reply, or display server-provided diagnostics
	# that might contain echoed credentials.
	var json := JSON.new()
	if json.parse(bytes.get_string_from_utf8())!=OK or not json.data is Dictionary:
		failed.emit("备用站响应错误，请稍后重试。")
		return
	var data: Dictionary = json.data
	var owner = data.get("user")
	if not owner is String or owner.is_empty() or not _valid_key(data.get("token")):
		failed.emit("备用站返回了无效的登录凭据。")
		return
	if action=="login":
		if not _valid_key(data.get("session")):
			failed.emit("备用站未返回有效会话。")
			return
		_session = data.session
		account = owner
	elif account!=owner:
		forget()
		failed.emit("重连账号不一致，请重新登录。")
		return
	authorized.emit(data.token)
