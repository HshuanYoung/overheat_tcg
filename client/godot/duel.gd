extends Node3D

const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Panels := preload("res://duel_panels.gd")
const FullLobby := preload("res://full_lobby.gd")
const OnlineLobby := preload("res://online_lobby.gd")
const Training := preload("res://table.tscn")
const DECKS := {
	"offline": {"title":"黄蓝绿", "hint":"熟悉出牌、菲晶支付与联军进攻", "cover":["103090076","105120265","104010219"]},
	"offline-plain": {"title":"五色集结", "hint":"搭配五种颜色，部署各色单位", "cover":["101130233","102050240","104000263"]},
	"offline-resonance": {"title":"银乐共鸣", "hint":"发动单位能力，利用墓地触发共鸣", "cover":["103090327","103000081","103090422"]},
	"offline-support": {"title":"五彩应援", "hint":"弃牌应援，补充颜色并提升本回合战力", "cover":["101000280","105000324","102000278"]}
}
var slot := "user://offline-p3"
var deck := "offline"
var orders := {}
var catalog: Array = []
var session: Object
var state: Dictionary
var order := "first"
var quiet := false
var played_id := 0
var save_error := ""
var home: Control
var board := Board.new()
var panels := Panels.new()
var full := FullLobby.new()
var online := OnlineLobby.new()
var connected_game := false
var playing_full := false
var thinking := false
var training: Node3D
@onready var hud: CanvasLayer = $HUD

func _ready() -> void:
	UI.fonts()
	home = UI.layer(hud)
	hud.add_child(board)
	hud.add_child(full)
	hud.add_child(online)
	add_child(online.link)
	hud.add_child(online.library)
	online.library.setup(online.link,full)
	online.library.inspect.connect(panels.inspect)
	hud.add_child(panels)
	board.command.connect(_submit)
	board.page_requested.connect(_page)
	board.inspect.connect(panels.inspect)
	panels.z_index = 50
	panels.request.connect(_page)
	full.battle.connect(_enter_full)
	full.leave.connect(_close_full)
	full.problem.connect(panels.problem)
	full.details.connect(panels.inspect)
	online.leave.connect(_close_online)
	online.notice.connect(panels.problem)
	online.play.connect(_online_view)
	online.link.changed.connect(_online_room)
	online.link.board_ready.connect(_online_view)
	online.link.problem.connect(func(_message): played_id = 0)
	online.link.ended.connect(_online_end)
	if not ClassDB.class_exists("OverheatSession"):
		UI.text(home, "未能加载对战内核，请检查安装包。", UI.SCREEN, 32, UI.RED, true, true)
		push_error("Missing OverheatSession extension")
		return
	session = ClassDB.instantiate("OverheatSession")
	if not session.has_method("catalog"):
		UI.text(home, "当前内核版本不支持预组，请重新安装完整客户端。", UI.SCREEN, 32, UI.RED, true, true)
		push_error("Missing OverheatSession.catalog")
		return
	if FileAccess.file_exists(slot + ".json"):
		var settings: Variant = JSON.parse_string(FileAccess.get_file_as_string(slot + ".json"))
		if settings is Dictionary and DECKS.has(settings.get("deck", "")):
			deck = settings.deck
			quiet = settings.get("quiet",false) == true
			$Arena.set_motion(not quiet)
			if settings.get("orders") is Dictionary:
				orders = settings.orders
	_load_deck(deck)

func checkpoint(key: String) -> String:
	return slot + "-" + key + ".save"

func _preferences() -> void:
	orders[deck] = order
	var file := FileAccess.open(slot + ".json", FileAccess.WRITE)
	if file:
		file.store_string(JSON.stringify({"deck": deck, "orders": orders, "quiet": quiet}))
		file.close()

func _switch(key: String) -> void:
	if key == deck:
		return
	if state and not state.done and save_error:
		_save()
		if save_error:
			panels.problem("当前对局无法保存，请留在此预组并检查存储空间。")
			return
	_load_deck(key)
	_preferences()

func _load_deck(key: String) -> void:
	deck = key
	order = "second" if orders.get(deck) == "second" else "first"
	state = {}
	save_error = ""
	var path := checkpoint(deck)
	if FileAccess.file_exists(path):
		if session.restore(FileAccess.get_file_as_string(path)):
			var data: Dictionary = JSON.parse_string(session.view())
			if data.scenario == deck and not data.done:
				state = data
		if state.is_empty():
			save_error = "上次的存档无法读取。新对局将覆盖旧档。"
	var content: Variant = JSON.parse_string(session.catalog(deck))
	catalog = content if content is Array else []
	var faces := {}
	for face in catalog:
		faces[face.ref] = face
	board.faces = faces
	panels.faces = faces
	panels.share_code = session.share_code(deck) if session.has_method("share_code") else ""
	$Arena.show_cards(DECKS[deck].cover)
	board.deck_title = DECKS[deck].title
	_home()

func _save() -> void:
	if connected_game:
		return
	save_error = ""
	var path := checkpoint("full" if playing_full else deck)
	if state.done:
		if FileAccess.file_exists(path) and DirAccess.remove_absolute(path) != OK:
			save_error = "旧存档清理失败。请检查应用存储空间。"
		return
	# Only persist the core's confirmed actions, never a partially selected hand.
	var snapshot: String = full.snapshot() if playing_full else session.save()
	if not snapshot:
		save_error = "未能生成存档。请重试。"
		return
	var temp := path + ".tmp"
	var file := FileAccess.open(temp, FileAccess.WRITE)
	if file:
		var written := file.store_string(snapshot)
		file.flush()
		var ok := written and file.get_error() == OK
		file.close()
		if ok and DirAccess.rename_absolute(temp, path) == OK:
			return
	save_error = "未能保存进度，请检查应用存储空间。"

func _home() -> void:
	if playing_full:
		if save_error and not state.done:
			_save()
			if save_error:
				panels.problem(save_error)
				return
		playing_full = false
		_load_deck(deck)
		return
	panels.dismiss()
	board.hide()
	home.show()
	$Arena.set_lobby(true)
	UI.clear(home)
	UI.picture(home, preload("res://mark.svg"), Rect2(92,44,60,60))
	UI.text(home, "OVERHEAT", Rect2(163,36,470,75), 42, UI.GOLD, true).add_theme_font_override("font", UI.crest)
	UI.text(home, "离线对战", Rect2(92,121,520,108), 70, UI.ICE, true)
	UI.button(home, "联机对战   ↗", Rect2(1245,36,285,71), _open_online, UI.GREEN, 26)
	UI.text(home, "人机对局     /     双方使用同一预组", Rect2(99,226,566,45), 23, UI.GREEN)
	var i := 0
	for key in DECKS:
		var tint := UI.GOLD if key == deck else Color.TRANSPARENT
		var box := Rect2(99 + i * 145,291,135,71)
		UI.button(home, DECKS[key].title, box, _switch.bind(key), tint, 22)
		if key != deck and FileAccess.file_exists(checkpoint(key)):
			UI.panel(home, Rect2(box.end.x-17,box.position.y+7,10,10), UI.GREEN, Color.TRANSPARENT, 5)
		i += 1
	UI.text(home, DECKS[deck].hint, Rect2(101,374,607,51), 22, UI.PALE)
	UI.button(home, "查看牌表   /   50 张", Rect2(961,739,366,74), _page.bind("catalog"), Color.TRANSPARENT, 24)
	if state and not state.done:
		var progress := "第 %d 回合     ·     %s" % [int(state.turn), state.phase] if state.turn else "对局准备     ·     起手换牌"
		var prefix := "尚未保存" if save_error else "已保存"
		UI.text(home, prefix + "     /     " + progress, Rect2(99,439,570,90), 26, UI.GREEN, true)
		UI.button(home, "继续对局", Rect2(99,558,570,90), _resume, UI.GOLD, 32)
	else:
		for n in range(2):
			var choice := "first" if n == 0 else "second"
			var fill := UI.GREEN if order == choice else Color.TRANSPARENT
			UI.button(home, "我方先手" if n == 0 else "我方后手", Rect2(99+n*292,438,278,67), _choose.bind(choice), fill, 25)
		UI.text(home, "先手首回合不抽牌，也不能攻击。", Rect2(101,508,568,42), 20, UI.PALE)
		UI.button(home, "开始对局", Rect2(99,558,570,90), _new_game, UI.GOLD, 32)
	UI.button(home, "战术演练", Rect2(99,670,278,70), _practice, Color.TRANSPARENT, 25)
	UI.button(home, "玩法说明", Rect2(391,670,278,70), _page.bind("rules"), Color.TRANSPARENT, 25)
	var access := "全卡对战    /    导入牌组 · 单卡试用"
	if FileAccess.file_exists(checkpoint("full")):
		access = "全卡对战    /    继续上局 · 查看图鉴"
	UI.button(home,access,Rect2(99,758,570,68),_open_full,Color("a8cfff"),24)
	var note := save_error if save_error else "各预组独立存档，绿点表示可继续对局"
	UI.text(home, note, Rect2(101,832,626,54), 20, UI.RED if save_error else UI.PALE)
	if FileAccess.file_exists("res://NOTICES.txt"):
		UI.button(home, "第三方许可", Rect2(1374,794,163,61), panels.notices, Color.TRANSPARENT, 19)

func _open_full() -> void:
	if save_error and state and not state.done:
		_save()
		if save_error:
			panels.problem(save_error)
			return
	full.open(checkpoint("full"),session.share_code("offline-plain"))
	if full.visible:
		home.hide()
		$Arena.set_lobby(false)

func _close_full() -> void:
	full.hide()
	_home()

func _open_online() -> void:
	if save_error and state and not state.done:
		_save()
		if save_error:
			panels.problem(save_error)
			return
	connected_game = true
	state = {}
	save_error = ""
	home.hide()
	$Arena.set_lobby(false)
	online.open(session.share_code("offline-plain"))

func _close_online() -> void:
	connected_game = false
	panels.watching = false
	_load_deck(deck)

func _online_room() -> void:
	if connected_game and online.visible:
		board.hide()
		panels.dismiss()
		if not online.link.view:
			state = {}

func _online_view() -> void:
	var net := online.link
	if not connected_game or net.stage != "room" or net.room.state != "playing" or not net.view:
		return
	var previous := state if board.visible and not online.visible else {}
	online.hide()
	state = net.view.duplicate()
	var observer := int(net.room.seat)==2
	state.remote = net.room.room
	state.watching = observer
	state.mode = net.room.mode
	panels.watching = observer
	if not net.can_act():
		state.options = []
		state.buttons = []
		state.action = ""
		state.suggested = []
		state.min = 0
		state.max = 0
		state.step = "waiting"
		state.prompt = "等待结算…" if state.done else ("等待对方操作" if not observer else ("A 席正在操作" if int(state.rawActor)==0 else "B 席正在操作"))
	# The final, authoritative reason (including timeouts) comes from end.
	state.done = false
	board.faces = full.cards
	panels.faces = full.cards
	_resume(previous)

func _online_end() -> void:
	if not connected_game:
		return
	var net := online.link
	var outcome := net.result
	var spectator := int(net.room.seat)==2
	var winner := int(outcome.winner)
	if not spectator and winner>=0:
		winner = 0 if winner == int(net.room.seat) else 1
	panels.watching = spectator
	panels.outcome({"scenario":"full","online":true,"winner":winner,"reason":outcome.reason,
		"turn":net.view.get("turn",0),"events":net.view.get("events",[])})

func _enter_full(view: Dictionary) -> void:
	playing_full = true
	state = view
	catalog = full.decklist
	board.faces = full.cards
	panels.faces = full.cards
	panels.share_code = full.engine.encode_code(PackedStringArray(full.current.deck))
	board.deck_title = "单卡试用" if full.current.get("practice","") else "全卡对战"
	_save()
	_resume()

func _choose(value: String) -> void:
	order = value
	_preferences()
	_home()

func _new_game(seed_value := 0) -> void:
	if not seed_value:
		seed_value = randi_range(1, 2147483647)
	var data: Variant = JSON.parse_string(session.start(deck, seed_value))
	if not data is Dictionary or data.get("step") != "order" or data.get("scenario") != deck:
		panels.problem("无法创建离线对局，请检查对战内核版本。")
		return
	state = data
	for option in state.buttons:
		if option.kind == order:
			_submit([option.id])
			return
	_resume()

func _resume(previous: Dictionary = {}) -> void:
	if previous.is_empty() or state.get("done", false) or not panels.is_persistent_overlay():
		panels.dismiss()
	home.hide()
	$Arena.set_lobby(false)
	board.show()
	if not previous or state.error:
		played_id = 0
	board.present(state, previous, quiet, played_id)
	if state.step not in ["query","payment"]:
		played_id = 0
	if state.done:
		panels.outcome(state)
	if save_error:
		panels.problem(save_error)

# A story can resolve entirely inside one response after selecting its
# target or paying. Only an explicit play may connect those snapshots.
func _remember_play(ids: Array) -> void:
	if state.scenario != "full":
		return
	var selected := PackedInt64Array(ids)
	for button in state.buttons:
		if button.kind == "cancel" and int(button.id) in selected:
			played_id = 0
	for choice in state.options:
		if choice.kind == "play" and choice.type == "STORY" and int(choice.id) in selected:
			played_id = int(choice.cardId)
			return

func _submit(ids: Array) -> void:
	if thinking or (connected_game and not online.link.can_act()):
		return
	board.stop_motion()
	_remember_play(ids)
	if connected_game:
		online.link.act(ids)
		return
	var result: Variant
	if playing_full:
		thinking = true
		var shield := UI.layer(hud)
		shield.mouse_filter = Control.MOUSE_FILTER_STOP
		var notice := UI.panel(shield,Rect2(1247,707,326,165),UI.INK,UI.GREEN)
		UI.text(notice,"正在结算…",Rect2(12,30,302,100),26,UI.GREEN,true,true)
		notice.modulate.a = 0.0
		var tween := notice.create_tween()
		tween.tween_interval(.16)
		tween.tween_property(notice,"modulate:a",1.0,.1)
		result = await full.act(int(state.revision),ids)
		shield.hide()
		shield.queue_free()
		thinking = false
	else:
		result = JSON.parse_string(session.apply(int(state.revision),PackedInt64Array(ids)))
	if not result is Dictionary or not result.has("players"):
		panels.problem(str(result.error) if result is Dictionary and result.get("error","") else "内核未返回有效局面。请重新打开对局。")
		return
	var previous := state
	state = result
	if not state.error:
		_save()
	_resume(previous)

func _page(page: String) -> void:
	if thinking:
		return
	board.stop_motion()
	if page == "motion":
		quiet = not quiet
		$Arena.set_motion(not quiet)
		board.quiet = quiet
		_preferences()
		page = "menu"
	if connected_game:
		var net := online.link
		match page:
			"menu":
				if board.visible:
					panels.online_menu(net.room,net.user,quiet)
				else:
					panels.dismiss()
			"auto":
				if net.can_act():
					_submit(state.suggested)
			"surrender": panels.confirm()
			"concede":
				panels.dismiss()
				net.surrender()
			"leave": net.send({"op":"leave"})
			"home":
				if net.stage=="finished":
					net.lobby()
			"rules": panels.rules()
			"history": panels.history(state.events)
			"prompt": panels.instructions(str(state.prompt))
		return
	match page:
		"auto":
			if not state.done:
				_submit(state.suggested)
		"rules": panels.rules()
		"prompt": panels.instructions(str(state.prompt))
		"history": panels.history(state.events)
		"catalog":
			if catalog.is_empty():
				panels.problem("牌表未能读取，请检查对战内核版本。")
			else:
				var previous := _page.bind("menu") if panels.visible else Callable()
				panels.catalog(board.deck_title, catalog, previous)
		"menu": panels.menu(quiet)
		"practice": _practice()
		"surrender": panels.confirm()
		"concede": _submit([9999])
		"home": _home()
		"again":
			if playing_full:
				full.start(full.current)
			else:
				_new_game()

func _practice() -> void:
	panels.dismiss()
	$Arena.hide()
	hud.hide()
	training = Training.instantiate()
	training.exit_training.connect(_return)
	add_child(training)

func _return() -> void:
	training.hide()
	training.get_node("HUD").hide()
	training.queue_free()
	training = null
	$Arena.show()
	$Arena.camera.current = true
	hud.show()

func _back() -> void:
	if thinking:
		return
	if training:
		_return()
	elif panels.visible:
		panels.back()
	elif full.visible:
		_close_full()
	elif online.visible:
		online.back()
	elif board.visible:
		_page("menu")
	elif OS.has_feature("android"):
		get_tree().quit()

func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_back()

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_GO_BACK_REQUEST and is_node_ready():
		_back()
