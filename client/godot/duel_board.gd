extends Control

const UI := preload("res://duel_theme.gd")
const Piece := preload("res://duel_piece.gd")
const Changes := preload("res://duel_changes.gd")
const Motion := preload("res://duel_motion.gd")
const PAGE := 7
const ZONES := {"hand": "手牌", "unit": "单位区", "erosion": "正面侵蚀", "grave": "墓地", "exile": "放逐区", "stack": "对抗中",
	"item":"道具", "deck":"牌库", "choice":"选项", "play":"使用中", "back":"背面侵蚀", "query":"候选", "payment":"待支付"}
const TYPES := {"UNIT":"单位", "ITEM":"道具", "STORY":"故事", "CHOICE":"选项"}
const COLORS := {"GREEN":"绿", "BLUE":"蓝", "YELLOW":"黄", "WHITE":"白", "RED":"红"}
const ABILITY_STEPS := ["main", "skills", "counter", "reaction"]

signal command(ids: Array)
signal page_requested(page: String)
signal inspect(card: Dictionary)
signal pile(title: String, cards: Array)
var state: Dictionary
var selected: Array[int] = []
var pieces: Array[Button] = []
var legal: Dictionary = {}
var options_by_id := {}
var focus: Dictionary
var actions: Control
var row: Control
var detail: Control
var row_cards: Array
var row_caption: String
var deck_title: String
var faces: Dictionary
var page := 0
var quiet := false
var primary: Button
var message: Label
var option_tiles: Array[Button] = []
var options_row := false
var button_page := 0
var flights: Array[Motion] = []

func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	size = Vector2(1600, 900)
	hidden.connect(stop_motion)

func stop_motion() -> void:
	for flight in flights:
		if is_instance_valid(flight):
			flight.finish()
	flights.clear()

func _visible_cards() -> Dictionary:
	var cards := {}
	for piece in pieces:
		var info: Dictionary = piece.get("card")
		if info.zone in ["hand","unit"] and int(info.id) == int(info.get("cardId",info.id)):
			cards[int(info.id)] = piece
	for button in option_tiles:
		var choice: Dictionary = options_by_id.get(int(button.get_meta("choice_id")), {})
		if choice.get("kind") == "play" and choice.zone == "hand":
			cards[int(choice.cardId)] = button
	return cards

func _anchor(slot: Dictionary, button: Button) -> Rect2:
	if is_instance_valid(button) and slot.zone in ["hand","unit"]:
		if button is Piece:
			return button.get_global_rect()
		return Rect2(button.global_position + Vector2(9,9), Vector2(84,112))
	# Keep the endpoint on the matching pile. Never imply which hidden
	# zone supplied (or received) a card when the projection omits it.
	var y := 374 if slot.owner == 0 else 99
	var point := Vector2(722, 620 if slot.owner == 0 else 98)
	match slot.zone:
		"hand": point = Vector2(84, y+100)
		"item": point = Vector2(171, y+81)
		"erosion": point = Vector2(116, y+146)
		"grave": point = Vector2(71, y+217)
		"exile": point = Vector2(160, y+217)
		"stack": point = Vector2(710, 41)
	return Rect2(point - Motion.SMALL*.5, Motion.SMALL)

func _animate(events: Array[Dictionary], before: Dictionary) -> void:
	var after := _visible_cards()
	var featured: Motion
	# Both seats see the same featured card even when their row order is
	# reversed. Other marked cards still get their own smaller effects.
	var feature := -1
	var best := -1
	for event in events:
		if event.kind in ["shift","move"] or not event.card.get("godMark",false):
			continue
		var rank := 0 if event.kind == "leave" else 1
		if Motion.Signature.profile(event.card):
			rank += 2
		if rank > best or (rank == best and event.id < feature):
			feature = event.id
			best = rank
	for event in events:
		var button: Button = after.get(event.id) if event.target.zone in ["hand","unit"] else null
		var flight := Motion.new()
		add_child(flight)
		var from := _anchor(event.source, before.get(event.id))
		var to := _anchor(event.target, button)
		var printed: Dictionary = faces.get(event.card.get("uniqueId",event.card.ref),{})
		flight.start(event, from, to, button, event.id == feature, minf(.09, flights.size()*.025), printed)
		if event.id == feature:
			featured = flight
		flights.append(flight)
		flight.tree_exiting.connect(flights.erase.bind(flight), CONNECT_ONE_SHOT)
	if featured:
		move_child(featured,-1)

func present(data: Dictionary, previous: Dictionary, reduced: bool, played_id := 0) -> void:
	stop_motion()
	var events: Array[Dictionary] = []
	if not reduced and previous and not data.done:
		events = Changes.plan(previous, data, played_id)
	var before := _visible_cards() if events else {}
	state = data
	quiet = reduced
	selected.clear()
	legal.clear()
	options_by_id.clear()
	pieces.clear()
	focus = {}
	primary = null
	button_page = 0
	UI.clear(self)
	for card in state.options:
		legal[int(card.id)] = card.zone
		options_by_id[int(card.id)] = card
	if state.pending is Dictionary:
		focus = state.pending
	elif state.attackers.size():
		for who in state.players:
			for unit in who.units:
				if unit.id in state.attackers:
					focus = unit
	_header()
	for owner in [0, 1]:
		_summary(owner)
		_units(owner)
	_timeline(previous)
	_hand()
	actions = UI.layer(self)
	_refresh()
	if events:
		_animate(events,before)

func _seat_name(owner: int) -> String:
	if state.get("watching"):
		return "A 席" if owner == 0 else "B 席"
	return "我方" if owner == 0 else ("对方" if state.has("remote") else "电脑")

func _header() -> void:
	UI.panel(self, Rect2(-9,-10,1618,93), Color("06141ff5"), Color("274550"))
	UI.button(self, "菜单", Rect2(26,12,116,58), page_requested.emit.bind("menu"))
	var when := "第 %02d 回合" % int(state.turn) if state.turn else "对局准备"
	UI.text(self, when, Rect2(174,10,161,63), 25, UI.ICE, true)
	var mine := int(state.active) == 0
	var side := _seat_name(int(state.active)) + ("回合" if state.turn else "先手")
	UI.text(self, side, Rect2(333,10,131,63), 24, UI.GREEN if mine else UI.RED, true)
	var stack: Array = state.get("chain",[]) if state.scenario == "full" else []
	UI.text(self, " /   " + str(state.phase), Rect2(465,10,185 if stack else 265,63), 25, UI.PALE)
	if stack:
		UI.button(self,"对抗 %d" % stack.size(),Rect2(653,12,114,58),pile.emit.bind("对抗中 · 后发先结算",stack),UI.GOLD,19)
	if state.has("remote"):
		var title := "匹配" if state.mode=="match" else "好友"
		UI.text(self,title+" "+str(state.remote),Rect2(780,12,195,58),22,UI.GREEN,true,true)
	else:
		UI.button(self, deck_title + "牌表", Rect2(780,12,195,58), page_requested.emit.bind("catalog"), Color.TRANSPARENT, 21)
	if state.get("watching"):
		UI.text(self,"观战中",Rect2(995,12,177,58),24,UI.GOLD,true,true)
	else:
		UI.button(self, "代打一步", Rect2(995,12,177,58), page_requested.emit.bind("auto")).disabled = state.step == "waiting"
	UI.button(self, "行动记录", Rect2(1192,12,181,58), page_requested.emit.bind("history"))
	UI.button(self, "玩法说明", Rect2(1393,12,181,58), page_requested.emit.bind("rules"))

func _summary(owner: int) -> void:
	var player: Dictionary = state.players[owner]
	var y := 374 if owner == 0 else 99
	var color := UI.GREEN if owner == 0 else UI.RED
	var name_tag := _seat_name(owner)
	UI.panel(self, Rect2(22, y, 188, 252), UI.GLASS, Color(color, .46))
	UI.text(self, name_tag, Rect2(38, y + 9, 86, 43), 26, color, true)
	if player.goddess:
		UI.text(self, "女神化", Rect2(109, y + 12, 91, 40), 18, UI.GOLD, true, true)
	UI.text(self, "牌库 %d" % int(player.deck_count), Rect2(37, y + 48, 114, 37), 22)
	if state.scenario == "full" and ((owner == 0 and not state.get("watching")) or player.hand):
		UI.button(self, "手牌 %d" % int(player.hand_count), Rect2(31,y+80,105,41),pile.emit.bind(name_tag+"手牌",player.hand), Color.TRANSPARENT,19)
	else:
		UI.text(self, "手牌 %d" % int(player.hand_count), Rect2(37, y + 83, 114, 37), 22)
	var sleeve := "res://art/default_card_bg.jpg"
	var items: Array = player.get("items", [])
	if items:
		UI.button(self, "道具\n%d" % items.size(), Rect2(141,y+49,61,65), pile.emit.bind(name_tag + "道具",items), UI.GOLD,17)
	elif int(player.deck_count) > 0 and ResourceLoader.exists(sleeve):
		UI.picture(self, load(sleeve), Rect2(151, y + 56, 40, 57))
	var back := int(player.back_count)
	var front: Array = player.front
	var amount := "正 %d    背 %d" % [front.size(), back]
	UI.button(self, amount, Rect2(34, y + 123, 164, 47), pile.emit.bind(name_tag + "正面侵蚀", front), Color.TRANSPARENT, 19)
	for i in range(10):
		var tint := Color("243b4d")
		if i < back:
			tint = Color("fb7e82")
		elif i < back + front.size():
			tint = UI.GOLD
		UI.panel(self, Rect2(36 + 16 * i, y + 176, 13, 9), tint, Color.TRANSPARENT, 3)
	var exiled: Array = player.get("exile", [])
	UI.button(self, "墓地 %d" % int(player.grave_count), Rect2(29, y + 193, 84, 48), pile.emit.bind(name_tag + "墓地", player.grave), Color.TRANSPARENT, 18)
	UI.button(self, "放逐 %d" % exiled.size(), Rect2(118, y + 193, 84, 48), pile.emit.bind(name_tag + "放逐区", exiled), Color.TRANSPARENT, 18)

func _units(owner: int) -> void:
	var units: Array = state.players[owner].units
	var y := 393 if owner == 0 else 116
	for i in range(6):
		var box := Rect2(234 + i * 165, y, 150, 200)
		if i >= units.size():
			UI.panel(self, box, Color("081b2894"), Color("3972818c"))
			UI.text(self, "%02d" % (i + 1), box, 27, Color("507782"), false, true)
			continue
		var info: Dictionary = units[i]
		_spawn(self, info, box, false)

func _timeline(previous: Dictionary) -> void:
	var latest := "等待行动"
	if state.events.size():
		latest = str(state.events.back())
	var line := Rect2(282,327,870,55)
	UI.panel(self, line, Color("091923ed"), Color("28545c"), 22)
	var detail_text := UI.text(self, latest, line.grow(-3), 20, UI.PALE, false, true)
	if not quiet:
		detail_text.modulate.a = .34
		detail_text.create_tween().tween_property(detail_text, "modulate:a", 1.0, .20)
		# Automatic play can resolve a whole fight in one response. Surface the last
		# combat event briefly without delaying input or replaying actions on resume.
		if previous.has("events") and state.events.size() > 1:
			var last_event: String = previous.events.back() if previous.events else ""
			for i in range(state.events.size()-2, -1, -1):
				var event := str(state.events[i])
				if event == last_event or latest == last_event:
					break
				if "战斗伤害" in event or "被破坏" in event or "战斗中止" in event:
					detail_text.text = event
					detail_text.add_theme_color_override("font_color", UI.GOLD)
					var reveal := detail_text.create_tween()
					reveal.tween_interval(1.4)
					reveal.tween_callback(detail_text.set_text.bind(latest))
					reveal.tween_callback(detail_text.add_theme_color_override.bind("font_color", UI.PALE))
					break

func _spawn(parent: Node, info: Dictionary, box: Rect2, hand: bool) -> Button:
	var tag := ""
	if info.id in state.attackers:
		tag = "攻击"
	if int(state.defender) == int(info.id):
		tag = "防守"
	var tile := Piece.new()
	parent.add_child(tile)
	tile.setup(info, box, legal.has(int(info.id)), tag, hand, faces.get(info.get("uniqueId",info.ref), {}))
	tile.pressed.connect(_pick.bind(options_by_id.get(int(info.id),info)))
	pieces.append(tile)
	return tile

func _hand() -> void:
	row_cards = state.players[0].hand
	row_caption = "A 席手牌" if state.get("watching") else "我的手牌"
	options_row = false
	if state.step == "effect" and state.options and state.options[0].zone == "hand":
		row_caption = "弃牌支付"
	for choice in state.options:
		if state.scenario == "full" and (state.step == "query" or choice.type == "CHOICE" or choice.get("kind","") == "activate" or choice.zone not in ["hand","unit"] or int(choice.get("cardId", choice.id)) != int(choice.id)):
			options_row = true
			row_cards = state.options
			row_caption = "可选操作" if state.step in ["main","counter","effect"] else "可选对象"
			break
		if choice.zone != "hand" and choice.zone != "unit":
			row_cards = state.options
			row_caption = "墓地目标" if choice.zone == "grave" else "可选对象"
			break
	page = 0
	row = UI.layer(self)
	_show_page(0)

func _show_page(index: int) -> void:
	stop_motion()
	option_tiles.clear()
	for child in row.get_children():
		if child is Piece:
			pieces.erase(child)
	UI.clear(row)
	page = index
	var capacity := 5 if options_row else PAGE
	var first := index * capacity
	var count := mini(row_cards.size() - first, capacity)
	var pages := ceili(row_cards.size() / float(capacity))
	UI.panel(row, Rect2(22,648,1206,233), Color("04111bd9"), Color("25404c"), 17)
	UI.text(row, row_caption.left(2) + "\n" + row_caption.right(2), Rect2(34,704,86,69 if pages > 1 else 106), 23, UI.PALE, true, true)
	if pages > 1:
		UI.text(row, "%d / %d" % [page + 1, pages], Rect2(33,772,90,39), 19, UI.GOLD, false, true)
		UI.button(row, "上页", Rect2(33,652,90,54), _show_page.bind(page - 1), Color.TRANSPARENT, 18).disabled = page == 0
		UI.button(row, "下页", Rect2(33,816,90,54), _show_page.bind(page + 1), Color.TRANSPARENT, 18).disabled = page == pages - 1
	if not count:
		var hidden: bool = state.get("watching",false) and int(state.players[0].hand_count)>0
		UI.text(row, "本房间未公开手牌" if hidden else "暂无手牌", Rect2(180,720,960,75), 26, UI.PALE, false, true)
	if options_row:
		for n in range(count):
			_option(row_cards[first+n], 676-count*107+6+n*214)
		_mark_options()
		return
	for n in range(count):
		var x := 676 - (count * 154) / 2.0 + 5 + n * 154
		var tile := _spawn(row, row_cards[first + n], Rect2(x,669,144,192), true)
		tile.call("mark", selected.find(int(row_cards[first + n].id)) + 1, false, false)

func _option(card: Dictionary, x: int) -> void:
	var tile := UI.button(row, "", Rect2(x,661,202,207), _pick.bind(card))
	tile.set_meta("choice_id",int(card.id))
	option_tiles.append(tile)
	var texture := UI.face(card)
	if texture:
		UI.picture(tile, texture, Rect2(9,9,84,112))
		var side := "我方" if int(card.owner) == 0 else "对方"
		var zone := zone_name(card)
		UI.text(tile, side + "\n" + zone + "\n#%d" % int(card.get("cardId",card.id)), Rect2(92,12,109,109), 18, UI.PALE, true, true)
		UI.text(tile, str(card.name), Rect2(7,122,188,79), 19, UI.ICE, true, true)
	else:
		UI.text(tile, str(card.name), Rect2(10,22,182,172), 21, UI.ICE, true, true)
	UI.text(tile, "", Rect2(5,4,43,39), 21, UI.DEEP, true, true)

func _mark_options() -> void:
	for tile in option_tiles:
		var rank := selected.find(int(tile.get_meta("choice_id"))) + 1
		var tint := UI.GOLD if rank else UI.GREEN
		for key in ["normal","hover","focus"]:
			tile.add_theme_stylebox_override(key, UI.style(Color("203849") if rank else UI.INK, tint, 11, 4 if rank else 2))
		var badge := tile.get_child(-1) as Label
		badge.text = str(rank)
		badge.add_theme_stylebox_override("normal",UI.style(UI.GOLD))
		badge.visible = rank > 0

func _pick(card: Dictionary) -> void:
	stop_motion()
	var id := int(card.id)
	if not legal.has(id):
		focus = card
		_refresh()
		return
	var n := selected.find(id)
	if n != -1:
		selected.remove_at(n)
	elif selected.size() < int(state.max):
		selected.append(id)
	elif int(state.max) == 1:
		selected[0] = id
	else:
		message.text = "已选满，点已选卡取消"
		return
	focus = card
	_refresh()

func _refresh() -> void:
	_mark_options()
	for piece in pieces:
		var id := int(piece.get("card").id)
		piece.call("mark", selected.find(id) + 1, id == int(focus.get("id", -1)), not quiet)
	UI.clear(actions)
	UI.panel(actions, Rect2(1243,100,334,781), UI.INK, Color("376071"), 16)
	var prompt := str(state.prompt)
	if prompt.length()>64:
		UI.button(actions,"查看完整提示",Rect2(1260,185,300,52),page_requested.emit.bind("prompt"),UI.GREEN,20)
		prompt=prompt.left(28)+"…"
		UI.text(actions,prompt,Rect2(1263,104,294,80),19,UI.ICE,true)
	else:
		UI.text(actions, prompt, Rect2(1263,107,294,136), 24, UI.ICE, true)
	if focus:
		_preview(focus)
	else:
		var desc := "亮框表示可选择的牌。\n点击卡牌查看详情，再确认操作。"
		if state.scenario != "full" and state.step in ABILITY_STEPS and legal.values().has("unit"):
			desc = "点场上亮框单位发动能力。"
			if legal.values().has("hand"):
				desc += "也可选择手牌发动「逃脱」。" if state.step == "counter" else "也可选择手牌打出新单位。"
		if legal.is_empty():
			desc = "暂无可选的牌。\n请选择下方行动。"
		if state.step == "waiting":
			desc = "观战时可以查看公开卡牌和行动记录。" if state.get("watching") else "轮到你时，可用操作会出现在这里。"
		UI.picture(actions, preload("res://mark.svg"), Rect2(1349,253,123,123))
		UI.text(actions, desc, Rect2(1278,395,265,124), 21, UI.PALE, false, true)
	var hint := "已选 %d / %d" % [selected.size(), int(state.max)]
	if state.step == "mulligan":
		hint += "  ·  可全留"
	elif state.step == "defense" and selected.is_empty():
		hint = "未选择单位，将不防守"
	elif state.step == "payment" and int(state.min) == 0:
		hint += "  ·  可跳过"
	elif state.step == "attack" and int(state.max) == 2:
		hint += "  ·  可联合攻击"
	elif state.scenario == "full" and selected and int(state.max) == 1:
		hint = "已选 1 项"
	elif state.step in ABILITY_STEPS and selected:
		hint = "已选场上单位" if legal[selected[0]] == "unit" else "已选手牌"
	elif state.step == "effect" and selected:
		hint = "将弃置所选手牌" if legal[selected[0]] == "hand" else "已选墓地目标"
	if int(state.max) == 0:
		hint = "无需选择目标" if state.step == "effect" else ""
	elif state.step == "reaction" and selected.is_empty():
		hint = "可选单位响应，或直接放行"
	if state.error:
		hint = str(state.error)
	message = UI.text(actions, hint, Rect2(1259,519,302,61), 20, UI.RED if state.error else UI.GREEN, true, true)
	var show_primary := not str(state.action).is_empty()
	if show_primary:
		var title := str(state.action)
		if state.step == "defense" and selected.is_empty():
			title = "不防守"
		elif state.scenario == "full" and selected and int(state.max) == 1:
			var chosen: Dictionary = options_by_id[selected[0]]
			if chosen.kind == "activate":
				title = "发动能力"
			elif chosen.kind == "play":
				title = "打出" + str(TYPES.get(chosen.type,"卡牌"))
		elif state.scenario != "full" and state.step in ABILITY_STEPS and selected:
			title = "发动能力" if legal[selected[0]] == "unit" else ("发动逃脱" if state.step == "counter" else "打出单位")
		if title.length() > 11:
			title = "确认选择"
		primary = UI.button(actions, title, Rect2(1260,785,300,76), _confirm, UI.GOLD, 26)
		primary.disabled = selected.size() < int(state.min) or selected.size() > int(state.max)
	var buttons: Array = state.buttons
	if buttons.size() > 3:
		var pages := ceili(buttons.size()/2.0)
		UI.button(actions, "上页", Rect2(1260,584,94,52), _buttons.bind(button_page-1), Color.TRANSPARENT,19).disabled = button_page == 0
		UI.text(actions, "%d / %d" % [button_page+1,pages], Rect2(1354,584,112,52),19,UI.PALE,false,true)
		UI.button(actions, "下页", Rect2(1466,584,94,52), _buttons.bind(button_page+1), Color.TRANSPARENT,19).disabled = button_page+1 == pages
		buttons = buttons.slice(button_page*2, button_page*2+2)
	for n in range(buttons.size()):
		var op: Dictionary = buttons[n]
		var compact: bool = (show_primary and buttons.size() >= 3) or state.buttons.size() > 3
		var y := (715 if compact else (708 if show_primary else 788)) - (65 if compact else 75) * (buttons.size() - 1 - n)
		var accent := UI.GREEN if op.kind in ["battle", "pass"] else Color.TRANSPARENT
		if op.kind == "skills":
			accent = Color("a3d4ff")
		var direct := UI.button(actions, "", Rect2(1260, y, 300, 58 if compact else 65), _direct.bind(int(op.id)), accent)
		if UI.body.get_string_size(str(op.label),HORIZONTAL_ALIGNMENT_LEFT,-1,23).x > 285:
			UI.text(direct, str(op.label), Rect2(4,0,292,direct.size.y),20,UI.DEEP if accent.a else UI.ICE,true,true)
		else:
			direct.text = str(op.label)

func _buttons(index: int) -> void:
	button_page = index
	_refresh()

func _preview(card: Dictionary) -> void:
	var image := UI.face(card)
	if card.type == "CHOICE" or not card.get("ref", ""):
		var details := str(card.name)
		if card.get("desc","") and card.desc != card.name:
			details += "\n" + str(card.desc)
		UI.text(actions, details, Rect2(1261,247,298,267), 22, UI.ICE, true, true)
		return
	var heading := _seat_name(int(card.owner)) if state.get("watching") else ("我方" if int(card.owner) == 0 else "对方")
	var zone := zone_name(card)
	if state.step == "reaction" and state.pending is Dictionary and card.id == state.pending.id:
		zone = "待响应"
	heading += "  /  %s    #%d" % [zone, int(card.get("cardId", card.id))]
	UI.text(actions, heading, Rect2(1260,242,300,34), 18, UI.PALE, false, true)
	if image:
		UI.picture(actions, image, Rect2(1328,278,165,158))
	var hit := UI.button(actions, "", Rect2(1270,274,284,203), inspect.emit.bind(card))
	for key in ["normal","pressed","hover","focus"]:
		hit.add_theme_stylebox_override(key, StyleBoxEmpty.new())
	UI.text(actions, str(card.name), Rect2(1250,437,320,44), 21, UI.ICE, true, true)
	var desc := "费用 %d  ·  %s色  ·  点图放大" % [int(card.cost), COLORS.get(card.color, "无")]
	if card.get("zone") == "unit" and card.get("colors", []).size() > 1:
		desc = "当前  " + color_names(card) + "  ·  点图放大"
	UI.text(actions, desc, Rect2(1252,479,316,40), 19, UI.PALE, false, true)

static func color_names(card: Dictionary) -> String:
	var labels := PackedStringArray()
	for value in card.get("colors", [card.color]):
		labels.append(COLORS.get(value, "无"))
	return " / ".join(labels)

static func zone_name(card: Dictionary) -> String:
	var source := str(card.get("source","")).to_lower()
	if source == "erosion_front":
		source = "erosion"
	if source == "erosion_back":
		source = "back"
	return ZONES.get(source,ZONES.get(card.zone,"卡牌"))

static func requirements(card: Dictionary) -> String:
	var labels := PackedStringArray()
	var req = card.get("colorReq", {})
	if req is Dictionary:
		for value in req:
			if int(req[value]) > 0:
				labels.append("%s × %d" % [COLORS.get(value,"无"),int(req[value])])
	if card.get("godMark",false):
		labels.append("神蚀")
	return "    ".join(labels)

func _confirm() -> void:
	if is_instance_valid(primary) and not primary.disabled:
		command.emit(selected.duplicate())

func _direct(id: int) -> void:
	command.emit([id])
