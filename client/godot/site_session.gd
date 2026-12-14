extends Node

# The official account is shared with the website, but the game session is independent.
const SITE := "https://ohtcg.cn"
signal event(name: String, data: Variant)
signal expired(reason: String)
signal connection(ready: bool)
signal library_ready(data: Dictionary)
signal library_error(reason: String)
signal deck_saved(deck: Dictionary)
signal deck_error(code: int, reason: String)

var site := SITE
var user := {}
var token := ""
var account := ""
var online := false
var authenticated := false
var epoch := 0
var room := {}
var codec: Object
var device := "godot"
var cloud:
	get: return self
var _peer: WebSocketPeer
var _next := 0
var _last := 0
var _attempt := 0
var _serial := 0

func can_select_deck() -> bool:
	return authenticated and online

func api(path: String, data: Variant = null, verb := "") -> Dictionary:
	if path in ["/api/login", "/api/register"] and data is Dictionary:
		data = data.duplicate()
		data["client"] = "godot-v1"
	var generation := epoch
	var req := HTTPRequest.new()
	add_child(req)
	req.timeout = 20
	req.max_redirects = 0
	req.body_size_limit = 16777216
	var headers := PackedStringArray(["Accept: application/json","Content-Type: application/json"])
	if token:
		headers.append("Authorization: Bearer " + token)
	var method: int = {"PUT":HTTPClient.METHOD_PUT,"DELETE":HTTPClient.METHOD_DELETE,"POST":HTTPClient.METHOD_POST,"GET":HTTPClient.METHOD_GET}.get(verb,HTTPClient.METHOD_GET if data == null else HTTPClient.METHOD_POST)
	var err := req.request(site+path, headers, method, "" if data == null else JSON.stringify(data,"",false,true))
	var reply := []
	if err == OK:
		reply = await req.request_completed
	req.queue_free()
	if epoch != generation:
		return {"error":"会话已结束","status":401}
	if not reply or reply[0] != HTTPRequest.RESULT_SUCCESS:
		return {"error":"网络连接中断，请检查网络后重试。","status":0}
	var status := int(reply[1])
	var parser := JSON.new()
	var result: Dictionary = parser.data if parser.parse(reply[3].get_string_from_utf8()) == OK and parser.data is Dictionary else {"error":"站点未返回有效数据，请检查服务版本。"}
	if status == 401 and token:
		reset("账号已在其他设备登录或会话已失效，请重新登录。")
	if status < 200 or status >= 300:
		result.error = "账号或密码错误" if status == 401 else str(result.get("error",result.get("message","请求失败")))
		result.statusCode = status
	return result

func enter(data: Dictionary) -> void:
	token = data.token
	user = data.user
	account = str(user.uid)
	_attempt = 0
	_connect_site()

func reset(reason := "") -> void:
	epoch += 1
	cancel()
	token = ""
	user = {}
	account = ""
	online = false
	authenticated = false
	if _peer:
		_peer.close()
		_peer = null
	expired.emit(reason)

func _connect_site() -> void:
	_last = Time.get_ticks_msec()
	_peer = WebSocketPeer.new()
	_peer.inbound_buffer_size = 8388608
	_peer.outbound_buffer_size = 262144
	var url := site.replace("https://","wss://").replace("http://","ws://")+"/socket.io/?EIO=4&transport=websocket"
	if _peer.connect_to_url(url) != OK:
		_drop()

func _drop() -> void:
	if _peer:
		_peer.close()
	_peer = null
	if not token:
		return
	online = false
	_attempt += 1
	if not authenticated and _attempt >= 2:
		reset("暂时无法连接对战服务，请稍后重新登录。")
		return
	_next = Time.get_ticks_msec()+mini(10000,1000*_attempt)
	connection.emit(false)

func _process(_dt: float) -> void:
	if not token:
		return
	var now := Time.get_ticks_msec()
	if not _peer:
		if now >= _next:
			_connect_site()
		return
	_peer.poll()
	if _peer.get_ready_state() == WebSocketPeer.STATE_CLOSED or now-_last > (50000 if online else 14000):
		_drop()
		return
	while _peer and _peer.get_available_packet_count():
		var frame := _peer.get_packet().get_string_from_utf8()
		_last = now
		if frame.begins_with("0"):
			_peer.send_text('40{"client":"godot-v1"}')
		elif frame.begins_with("40"):
			_peer.send_text("42"+JSON.stringify(["authenticate", token]))
		elif frame.begins_with("2"):
			_peer.send_text("3"+frame.substr(1))
		elif frame.begins_with("42"):
			var msg: Variant = JSON.parse_string(frame.substr(2))
			if msg is Array and msg.size() and msg[0] is String:
				_receive(msg[0],msg[1] if msg.size()>1 else {})
		elif frame in ["41","1"]:
			_drop()

func _receive(key: String, data: Variant) -> void:
	match key:
		"authenticated":
			_attempt = 0
			online = true
			authenticated = true
			connection.emit(true)
		"unauthorized","forceLogout":
			reset("会话已失效或已在另一端登录。")
		_:
			if online:
				event.emit(key,data)

func send(key: String, data: Variant = {}) -> bool:
	if not _peer or not online:
		return false
	return _peer.send_text("42"+JSON.stringify([key,data],"",false,true)) == OK

func cancel() -> void:
	_serial += 1

func library(_device: String) -> void:
	var serial := _serial
	var result := await api("/api/user/client-library")
	if serial != _serial:
		return
	if result.has("error") or not result.get("decks") is Array or not result.get("inventory") is Dictionary:
		library_error.emit(result.get("error","此站点暂不支持新版卡库。"))
	else:
		library_ready.emit(result)

func save_deck(_device: String, request: Dictionary) -> void:
	var serial := _serial
	var result := await api("/api/user/client-library",request)
	if serial != _serial:
		return
	if result.has("deck"):
		deck_saved.emit(result.deck)
	else:
		deck_error.emit(int(result.get("statusCode",0)),result.get("error","保存未确认，请重试。"))

func _exit_tree() -> void:
	if _peer:
		_peer.close()
