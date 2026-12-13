extends Node

const Host := preload("res://online_host.gd")
const Cloud := preload("res://cloud_auth.gd")
const DEVICE_FILE := "user://p4-device"
const MAX_VIEW_BYTES := 2097152
signal changed
signal board_ready
signal ended
signal problem(text: String)

var codec: Object
var cloud := Cloud.new()
var _ticket := ""
var socket: WebSocketPeer
var address := "ws://10.0.2.2:19771" if OS.has_feature("android") else "ws://127.0.0.1:19771"
var identity := ""
var device := ""
var user := ""
var stage := "login"
var room := {}
var view := {}
var result := {}
var listings := []
var feedback := ""
var sending := false
var locking_deck := false
var compressed_views := 0
var _deadline := 0
var _host: Host
var _jobs: Array[Dictionary] = []
var _thread: Thread
var _owner: Host

func _ready() -> void:
	codec = ClassDB.instantiate("OverheatFullSession")
	add_child(cloud)
	cloud.authorized.connect(_cloud_ready)
	cloud.failed.connect(_lost)
	cloud.signed_out.connect(_signed_out)

func _device_id() -> String:
	if device:
		return device
	if FileAccess.file_exists(DEVICE_FILE):
		var saved := FileAccess.get_file_as_string(DEVICE_FILE).strip_edges()
		if saved.length() == 64 and saved.is_valid_hex_number():
			return saved
	var bytes := Crypto.new().generate_random_bytes(32)
	var file := FileAccess.open(DEVICE_FILE,FileAccess.WRITE)
	if not file or bytes.size() != 32 or not file.store_string(bytes.hex_encode()):
		return ""
	file.close()
	return bytes.hex_encode()

static func valid_address(url: String) -> bool:
	if url.contains("@") or url.contains("?") or url.contains("#"):
		return false
	if url.begins_with("wss://"):
		return not url.trim_prefix("wss://").get_slice("/",0).is_empty()
	if not url.begins_with("ws://"):
		return false
	# Plain WebSocket credentials are only for the local test network.
	var host := url.trim_prefix("ws://").get_slice("/",0).get_slice(":",0)
	if host == "localhost":
		return true
	if not host.is_valid_ip_address():
		return false
	var octet := host.split(".")
	if octet.size() != 4:
		return false
	return octet[0] in ["127","10"] or (octet[0]=="192" and octet[1]=="168") or (
		octet[0]=="172" and int(octet[1]) >= 16 and int(octet[1]) <= 31)

func login() -> void:
	if socket or stage!="login" or cloud.has_session():
		return
	if not valid_address(address):
		_problem("请填写本机或局域网 ws 地址，远程连接请使用 wss。")
		return
	if identity.length() != 64 or not identity.is_valid_hex_number():
		_problem("请输入服务器分配的 64 位测试令牌。")
		return
	device = _device_id()
	if not device or not codec.has_method("pack_version"):
		_problem("无法读取设备标识或规则版本，请检查安装文件。")
		return
	_open_wire(address)

func account_login(username: String, password: String) -> void:
	if socket or stage!="login":
		return
	if not cloud.has_session() and (not username or not password):
		_problem("请输入备用站测试账号和密码。")
		return
	device = _device_id()
	if not device or not codec.has_method("pack_version"):
		_problem("无法读取设备标识或规则版本，请检查安装文件。")
		return
	identity = ""
	feedback = ""
	_stage("requesting")
	if cloud.has_session():
		cloud.refresh(device)
	else:
		cloud.login(username,password,device)

func _cloud_ready(ticket: String) -> void:
	if stage != "requesting":
		return
	_ticket = ticket
	_open_wire(Cloud.BATTLE)

func _open_wire(endpoint: String) -> void:
	socket = WebSocketPeer.new()
	socket.inbound_buffer_size = 16 * 1024 * 1024
	socket.outbound_buffer_size = 8 * 1024 * 1024
	socket.heartbeat_interval = 8.0
	if socket.connect_to_url(endpoint,TLSOptions.client() if endpoint.begins_with("wss://") else null) != OK:
		_lost("连接失败，请检查服务器地址。")
		return
	feedback = ""
	_deadline = Time.get_ticks_msec()+12000
	_stage("connecting")

func _stage(value: String) -> void:
	stage = value
	changed.emit()

func _problem(text: String) -> void:
	feedback = text
	sending = false
	locking_deck = false
	problem.emit(text)

func _forget_match() -> void:
	room = {}
	view = {}
	result = {}
	sending = false
	locking_deck = false
	_jobs.clear()
	_host = null

func _lost(text: String, forget := false) -> void:
	if socket:
		socket.close()
		socket = null
	_forget_match()
	listings = []
	user = ""
	_ticket = ""
	if forget:
		identity = ""
		cloud.forget()
	feedback = text
	_deadline = 0
	_stage("login")

func logout() -> void:
	if stage=="signing_out":
		return
	if not cloud.has_session():
		_lost("",true)
		return
	if socket:
		socket.close()
		socket = null
	_forget_match()
	user = ""
	_ticket = ""
	feedback = ""
	_stage("signing_out")
	cloud.logout(device)

func _signed_out(confirmed: bool) -> void:
	_lost("" if confirmed else "已清除本机凭据，备用站未确认退出。",true)

func _exit_tree() -> void:
	if socket:
		socket.close()
	if _thread:
		_thread.wait_to_finish()

func _send(text: String) -> bool:
	if socket and socket.get_ready_state()==WebSocketPeer.STATE_OPEN and socket.send_text(text)==OK:
		return true
	_lost("连接已断开，请重新连接以恢复对局。")
	return false

func send(data: Dictionary) -> bool:
	return _send(JSON.stringify(data))

func _authenticate() -> void:
	var token := _ticket if cloud.has_session() else identity
	_ticket = ""
	_stage("authenticating")
	send({"op":"login","token":token,"device":device,"pack":codec.pack_version(),"viewEncoding":"zlib-v1"})

static func decode_packet(bytes: PackedByteArray, text: bool) -> Dictionary:
	# Compressed packets carry a little-endian length and a single zlib
	# stream. Keep ordinary JSON compatible with older services.
	if not text:
		if bytes.size() <= 4:
			return {}
		var count := bytes.decode_u32(0)
		if count < 1 or count > MAX_VIEW_BYTES:
			return {}
		bytes = bytes.slice(4).decompress(count, FileAccess.COMPRESSION_DEFLATE)
		if bytes.size()!=count:
			return {}
	var json := JSON.new()
	if json.parse(bytes.get_string_from_utf8())!=OK or not json.data is Dictionary:
		return {}
	if not text and json.data.get("op")!="view":
		return {}
	return json.data

func _process(_delta: float) -> void:
	if _thread and not _thread.is_alive():
		var reply: String = _thread.wait_to_finish()
		_thread = null
		if socket and _owner and _owner == _host:
			_send(reply)
		_owner = null
	if not socket:
		return
	socket.poll()
	var ready := socket.get_ready_state()
	if ready == WebSocketPeer.STATE_OPEN and stage=="connecting":
		_authenticate()
		if not socket:
			return
	while socket and socket.get_available_packet_count():
		var bytes := socket.get_packet()
		var text := socket.was_string_packet()
		var packet := decode_packet(bytes,text)
		if not packet:
			_lost("服务器返回了无效消息。")
			return
		if not text:
			compressed_views+=1
		_receive(packet)
	if not socket:
		return
	if ready == WebSocketPeer.STATE_CLOSED:
		# Godot may discard an unread final packet when Close follows it
		# in the same poll. The server also identifies these cases in Close.
		var reason := socket.get_close_reason()
		if reason=="KICKED" or (reason=="session ended" and user):
			_lost("此身份已在其他设备登录，请重新登录。",true)
		elif reason=="PACK":
			_lost("本机规则与服务器不一致，请更新客户端。",true)
		elif reason=="ORIGINAL_DEVICE":
			_lost("好友对局仅支持原设备重连。",true)
		elif reason in ["AUTH","DEVICE","session ended"]:
			_lost("对战凭据已失效，请重新连接。" if cloud.has_session() else "登录失败，请检查令牌、规则版本和设备。",not cloud.has_session())
		else:
			_lost("连接已断开，使用原测试身份重新连接可恢复未结束的对局。")
	elif _deadline and Time.get_ticks_msec() > _deadline:
		_lost("等待服务器超时，请重新连接。")
	elif not _thread and _jobs and _host:
		_owner = _host
		_thread = Thread.new()
		var job: Dictionary = _jobs.pop_front()
		var work := _owner.resolve.bind(job, bool(room.get("openHands",false)))
		if _thread.start(work) != OK:
			_thread = null
			_owner = null
			_send(work.call())

func _receive(message: Dictionary) -> void:
	var op: String = message.get("op","")
	if op == "kicked":
		_lost("此身份已在其他设备登录，请重新登录。",true)
		return
	if op == "error":
		var text := str(message.get("message","操作未完成"))
		if not user:
			if cloud.has_session() and message.get("code")=="AUTH":
				_lost("对战凭据已失效，请重新连接。")
			else:
				_lost(text,true)
		else:
			_deadline = 0
			_problem(text)
		return
	if op == "welcome":
		if cloud.has_session() and message.get("user") != cloud.account:
			_lost("对战账号不一致，已停止连接。",true)
			return
		if message.pack != codec.pack_version():
			_lost("本机规则与服务器不一致，请更新客户端。",true)
			return
		user = message.user
		_deadline = 0
		return
	if not user:
		return
	match op:
		"lobby":
			if stage != "finished":
				lobby()
		"queued":
			locking_deck = false
			_stage("queued")
		"list":
			if stage == "lobby":
				listings = message.rooms
				changed.emit()
		"room":
			locking_deck = false
			if room.get("room") != message.room:
				_forget_match()
			room = message
			if room.host != user:
				_host = null
				_jobs.clear()
			_stage("room")
		"host_start", "host_act":
			if message.room != room.get("room") or room.get("host") != user or room.mode != "friend":
				return
			if op == "host_start":
				_jobs.clear()
				_host = Host.new()
				room.openHands = message.openHands
			if _host:
				_jobs.append(message)
		"view":
			if message.room != room.get("room") or stage != "room":
				return
			if not message.view is Dictionary or not message.view.has("rawActor") or not message.view.has("players"):
				_lost("对局数据不完整，请检查规则版本。")
				return
			view = message.view
			sending = false
			_deadline = 0
			board_ready.emit()
		"end":
			# A disconnected player can receive a final receipt on login
			# instead of a room. Older services only identify absolute seats.
			if stage=="authenticating" and not room:
				room={"room":message.room,"seat":int(message.get("seat",2))}
			if message.room == room.get("room"):
				_jobs.clear()
				_host = null
				_deadline = 0
				result = message
				sending = false
				stage = "finished"
				ended.emit()

func lobby() -> void:
	_forget_match()
	_deadline = 0
	listings = []
	feedback = ""
	_stage("lobby")
	send({"op":"list"})

func can_act() -> bool:
	return stage == "room" and room.get("state")=="playing" and int(room.seat)<2 and not sending and (
		view and not view.done and int(view.rawActor)==int(room.seat) and view.step != "waiting")

func can_select_deck() -> bool:
	if locking_deck or not user or not cloud.has_session() or cloud.account != user:
		return false
	if stage == "lobby":
		return true
	return stage=="room" and room.state=="waiting" and int(room.seat)<2 and not room.players[int(room.seat)].ready

func act(ids: Array) -> void:
	if not can_act():
		return
	sending = true
	_deadline = Time.get_ticks_msec()+20000
	send({"op":"act","room":room.room,"revision":int(view.revision),"ids":Array(PackedInt64Array(ids))})

func surrender() -> void:
	if stage == "room" and int(room.seat)<2 and room.state=="playing":
		send({"op":"surrender","room":room.room})
