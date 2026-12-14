extends Control

const UI := preload("res://duel_theme.gd")
const Piece := preload("res://duel_piece.gd")
const Changes := preload("res://duel_changes.gd")
const Motion := preload("res://duel_motion.gd")
const CardMenu := preload("res://duel_card_menu.gd")
const Chain := preload("res://duel_chain.gd")
const Pile := preload("res://duel_pile.gd")
const Choices := preload("res://duel_choices.gd")
const Opening := preload("res://duel_opening.gd")
const Slots := preload("res://duel_slots.gd")
const Lane := preload("res://duel_lane.gd")
const Cinema := preload("res://duel_cinema.gd")
const Status := preload("res://duel_status.gd")
const Icons := preload("res://duel_icons.gd")
const Pet := preload("res://duel_pet.gd")
const PAGE := 12
const STACK_PAGE := 12
const ZONES := {"hand": "手牌", "unit": "单位区", "erosion": "正面侵蚀", "grave": "墓地", "exile": "放逐区", "stack": "对抗中",
	"item":"道具", "deck":"牌库", "choice":"选项", "play":"出牌区", "back":"背面侵蚀", "query":"候选", "payment":"待支付"}
const TYPES := {"UNIT":"单位", "ITEM":"道具", "STORY":"故事", "CHOICE":"选项"}
const COLORS := {"GREEN":"绿", "BLUE":"蓝", "YELLOW":"黄", "WHITE":"白", "RED":"红"}

signal command(ids: Array)
signal page_requested(page: String)
signal inspect(card: Dictionary)
signal tutorial_changed
var _tutorial_kind := ""
var _tutorial_ref := ""
var _tutorial_id := -1
var _utility_buttons: Array[Button] = []
var state: Dictionary
var selected: Array[int] = []
var pieces: Array[Button] = []
var stacks: Array[Pile] = []
var options_by_id := {}
var focus: Dictionary
var masked_options := {}
var actions: Control
var row: Control
var row_cards: Array
var deck_title: String
var faces: Dictionary
var page := 0
var pets: Array[Pet] = []
var _greeting := -1
var quiet := false:
	set(value):
		quiet = value
		for pet in pets:
			pet.reduced = value
			pet.queue_redraw()
var primary: Button
var flights: Array[Motion] = []
var by_card := {}
var action_popup: CardMenu
var lifted: Piece
var zoom: TextureRect
var chain_fx := Chain.new()
var opening := Opening.new()
var cinema := Cinema.new()
var status := Status.new()
var lanes: Lane
var choices: Choices
var drawer: Control
var drawer_tiles: Array[Piece] = []
var drawer_stack: Pile
var drawer_filter := false
var drawer_page := 0
var strategy_controls: Control
var timer_labels: Array[Label] = []
var timer_ms: Array[int] = [0,0]
var timer_owner := -1
var timer_start := 0
var active_touch := -1
var touch_start := Vector2.ZERO
var hold := Timer.new()

func set_tutorial(kind: String, ref: String = "") -> void:
	if kind == _tutorial_kind and ref == _tutorial_ref:
		return
	_tutorial_kind = kind
	_tutorial_ref = ref
	_close_menu(false)
	focus = {}
	if state and is_instance_valid(actions):
		_refresh()

# A command ID belongs to one projection. Resolve it again after every
# engine response, matching the action as well as the physical printing.
func tutorial_command(kind: String, ref: String = "") -> int:
	if not state or kind in ["", "locked", "inspect", "confirm"]:
		return -1
	var entries: Array = state.options if ref else state.buttons
	if kind == "target":
		kind = "query"
	for op in entries:
		if op.kind == kind and (not ref or op.get("ref","") == ref):
			return int(op.id)
	return -1

func _tutorial_card(card: Dictionary) -> bool:
	if _tutorial_kind == "inspect":
		return UI.can_inspect(card) and str(card.get("ref","")) == _tutorial_ref
	return _tutorial_id >= 0 and _options(card).any(func(c): return int(c.id) == _tutorial_id)

func tutorial_rect() -> Rect2:
	if not _tutorial_kind or not state or cinema.active or drawer:
		return Rect2()
	if is_instance_valid(action_popup) and action_popup.first:
		return action_popup.first.get_global_rect()
	if choices:
		return choices.tutorial_rect()
	if _tutorial_id >= 0:
		for button in actions.get_children():
			if button.visible and int(button.get_meta("choice_id",-1)) == _tutorial_id:
				return button.get_global_rect()
	for piece in pieces:
		if _tutorial_card(piece.card):
			# Hand cards fan out below the bottom edge of the viewport.
			return UI.SCREEN.intersection(piece.get_global_transform() * Rect2(Vector2.ZERO,piece.size))
	return Rect2()

func _selection_changed() -> void:
	_refresh()
	if _tutorial_kind:
		tutorial_changed.emit()

func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_STOP
	size = UI.SCREEN.size
	hidden.connect(stop_motion)
	add_child(status)
	hidden.connect(status.close)
	status.opening.connect(_open_status)
	add_child(cinema)
	hidden.connect(cinema.reset)
	cinema.finished.connect(_unlock)
	cinema.damaged.connect(_react_to_damage)
	opening.finished.connect(cinema.resume_local)
	opening.finished.connect(_greet)
	for side in 2:
		var pet := Pet.new()
		pet.name = "DuelPet%d" % side
		pet.hide()
		add_child(pet)
		pets.append(pet)
	for layer in [chain_fx,opening]:
		add_child(layer)
		layer.inspect.connect(_inspect)
		hidden.connect(layer.reset)
	opening.command.connect(_direct_many)
	hold.one_shot = true
	hold.wait_time = .48
	add_child(hold)
	hold.timeout.connect(_long_press)

func _long_press() -> void:
	if active_touch >= 0 and is_visible_in_tree():
		var target := get_viewport().gui_get_hovered_control()
		if inspect_at(touch_start):
			if target is BaseButton and not target.disabled:
				target.disabled = true
				target.set_deferred("disabled",false)
			# Ignore the synthetic mouse-up sent by Android after inspection.
			for tile in pieces + drawer_tiles:
				tile.dragging = true

func track_touch(event: InputEvent, blocked: bool) -> void:
	if blocked or cinema.active or status.viewing_side >= 0:
		_cancel_touch()
	elif event is InputEventScreenTouch:
		if not event.pressed or event.canceled or active_touch != -1:
			_cancel_touch()
		else:
			active_touch = event.index
			touch_start = event.position
			hold.start()
	elif event is InputEventScreenDrag and active_touch == event.index and touch_start.distance_to(event.position)>14:
		_cancel_touch()

func _cancel_touch() -> void:
	active_touch = -1
	hold.stop()

func _stop_flights() -> void:
	for flight in flights.duplicate():
		if is_instance_valid(flight):
			flight.finish()
	flights.clear()

func stop_motion() -> void:
	_stop_flights()
	chain_fx.skip()
	opening.skip()

func _visible_cards() -> Dictionary:
	var cards := {}
	for piece in pieces:
		var info: Dictionary = piece.get("card")
		if int(info.id) > 0 and not info.get("faceDown",false):
			cards[int(info.id)] = piece
	return cards

func _anchor(slot: Dictionary, button: Button) -> Rect2:
	if is_instance_valid(button):
		return button.get_global_rect()
	var mine: bool = slot.owner == 0
	var point := Vector2(800,847 if mine else 15)
	match slot.zone:
		"item": point = Vector2(89 if mine else 1511,536 if mine else 293)
		"erosion": point = Vector2(800,718 if mine else 109)
		"grave": point = Vector2(1511 if mine else 89,678 if mine else 191)
		"exile": point = Vector2(1511 if mine else 89,529 if mine else 313)
		"play","stack": point = Vector2(208 if mine else 1390,550 if mine else 87)
	return Rect2(point - Motion.SMALL*.5, Motion.SMALL)

func _animate(events: Array[Dictionary], before: Dictionary) -> void:
	var after := _visible_cards()
	for event in events:
		var button: Button = after.get(event.id)
		var flight := Motion.new()
		add_child(flight)
		var from := _anchor(event.source, before.get(event.id))
		var to := _anchor(event.target, button)
		var printed: Dictionary = faces.get(event.card.get("uniqueId",event.card.ref),{})
		# Legacy snapshots have no play timeline. A board diff only lands
		# the card and must never infer a separate full-screen performance.
		var delay := minf(.09,flights.size()*.025)
		flight.z_index = 7
		flight.start(event,from,to,button,false,delay,printed)
		flights.append(flight)
		flight.tree_exiting.connect(flights.erase.bind(flight), CONNECT_ONE_SHOT)

func present(data: Dictionary, previous: Dictionary, reduced: bool, played_id := 0, restored := false) -> void:
	_cancel_touch()
	_stop_flights()
	var old_slots := Slots.read(pieces,stacks,previous)
	var events: Array[Dictionary] = []
	if not data.has("cinema") and not reduced and previous and not data.done and not restored:
		events = Changes.plan(previous, data, played_id)
	var before := _visible_cards() if events else {}
	_close_menu(false)
	_unlift()
	_close_drawer(false)
	var draft: Array[int] = []
	if previous and not restored and previous.get("step")==data.step and previous.get("options")==data.options and previous.get("callbackKey")==data.get("callbackKey"):
		draft.assign(selected)
	state = data
	timer_labels.clear()
	by_card.clear()
	masked_options.clear()
	quiet = reduced
	selected.assign(draft)
	options_by_id.clear()
	pieces.clear()
	stacks.clear()
	focus = {}
	primary = null
	choices = null
	for layer in [chain_fx,opening,hold]:
		remove_child(layer)
	# Keep the queue in-tree across every projection. Removing its audio
	# players even briefly cuts off the sample that is currently playing.
	for child in get_children():
		if child!=cinema and child!=status and not child is Pet:
			child.hide()
			child.queue_free()
	add_child(hold)
	for card in state.options:
		options_by_id[int(card.id)] = card
		var physical := int(card.get("cardId",card.id))
		if card.get("faceDown",false) and physical <= 0 and int(card.get("slot",-1)) >= 0:
			masked_options[_mask_key(card)] = [card]
		elif physical > 0:
			if not by_card.has(physical):
				by_card[physical] = []
			by_card[physical].append(card)
	_sync_pets(previous,restored)
	for owner in [0,1]:
		_side(owner)
	_hand()
	lanes=Lane.new()
	add_child(lanes)
	lanes.update(state,_visible_cards())
	_header()
	actions = UI.layer(self)
	add_child(chain_fx)
	chain_fx.push(data,previous,reduced,restored)
	if Choices.handles(state):
		choices = Choices.new()
		add_child(choices)
		choices.command.connect(_direct_many)
		choices.changed.connect(_selection_changed)
		choices.inspect.connect(_inspect)
		choices.open(state,selected,Choices.EXPANDED,Rect2(729,384,594,66))
	add_child(opening)
	opening.open(state,previous,selected,reduced,restored)
	if opening.is_active() and state.get("watching"):
		UI.button(opening,"离开观战",Rect2(43,29,168,61),page_requested.emit.bind("leave"))
	status.refresh(state,[_seat_name(0),_seat_name(1)])
	move_child(status,-1)
	move_child(cinema,-1)
	var controls := {}
	var new_slots := Slots.read(pieces,stacks,state,controls)
	# A separate four-card reveal may precede the first local turn draw.
	cinema.offer(data,previous,old_slots if previous else new_slots,new_slots,controls,reduced,restored,opening.phase=="reveal")
	if cinema.active and cinema.online and opening.phase=="reveal":
		opening.skip()
	update_timers(data)
	_refresh()
	if cinema.active:
		if get_viewport().gui_get_focus_owner():
			get_viewport().gui_release_focus()
		actions.hide()
		strategy_controls.hide()
		if choices:
			choices.hide()
		if cinema.pending.any(func(e):return e.kind in ["attack","defend"]):
			lanes.hide()
	if events:
		_animate(events,before)
	_greet()

func _sync_pets(previous: Dictionary, restored: bool) -> void:
	var preparing: bool = not Opening._stage(state).is_empty() or state.step == "first"
	if preparing or state.done or restored or previous.is_empty():
		_greeting = -1
	elif not Opening._stage(previous).is_empty() or previous.step == "first" or state.turn != previous.turn or state.active != previous.active:
		_greeting = int(state.active)
	for side in 2:
		var pet := pets[side]
		var player: Dictionary = state.players[side]
		var id := str(player.get("petId","truth"))
		var fresh := previous.is_empty() or restored or pet.pet_id != id
		if fresh:
			pet.setup(id,side == 1)
		pet.set_goddess(bool(player.goddess),not fresh)
		pet.visible = not preparing
		pet.mouse_filter = MOUSE_FILTER_IGNORE if state.done else MOUSE_FILTER_STOP
		# Stay above a wide fan and clear of the status buttons and right rail.
		var crowd := int(player.hand_count) >= 9
		pet.size = Vector2(136,134) if side == 0 else Vector2(138,126)
		pet.position = Vector2(158,667 if crowd else 706) if side == 0 else Vector2(1306,4)

func _greet() -> void:
	if state.done and not cinema.active:
		for pet in pets:
			pet.hide()
		return
	if _greeting in [0,1] and not cinema.active and not opening.is_active():
		pets[_greeting].react("turn")
		_greeting = -1

func _react_to_damage(side: int, amount: int, from_opponent: bool) -> void:
	if side not in [0,1] or amount <= 0:
		return
	pets[side].react("hit",amount)
	if from_opponent:
		pets[1-side].react("cheer")

func _unlock() -> void:
	_greet()
	timer_start=Time.get_ticks_msec()
	actions.show()
	if choices:
		choices.show()
	strategy_controls.visible=not _tutorial_kind and (not choices or not choices.collapsed)
	lanes.update(state,_visible_cards())
	_clocks()

func update_timers(view: Dictionary) -> void:
	opening.update_timers(view)
	timer_owner = int(view.get("timerOwner",-1))
	timer_start = Time.get_ticks_msec()
	for i in 2:
		timer_ms[i] = int(view.players[i].get("timeRemaining",0))
	if timer_labels.size()==2:
		_clocks()
	set_process(timer_labels.size()==2 and timer_owner>=0)

func _process(_delta: float) -> void:
	_clocks()

func _clocks() -> void:
	for i in timer_labels.size():
		var millis := timer_ms[i] - (Time.get_ticks_msec() - timer_start if timer_owner == i and not cinema.active else 0)
		var remain := maxi(0,ceili(millis/1000.0))
		var label := timer_labels[i]
		var value := "%02d:%02d" % [floori(remain/60.0),remain%60]
		if cinema.active and cinema.online:
			value="Ⅱ "+value
		if label.text != value:
			label.text = value
			label.add_theme_color_override("font_color",UI.RED if remain < 15 else (UI.GOLD if i == timer_owner else UI.PALE))

func _seat_name(owner: int) -> String:
	if state.get("watching"):
		return "A 席" if owner == 0 else "B 席"
	return "我方" if owner == 0 else ("对方" if state.has("remote") else "电脑")

func _draw_glyph(node: Control, kind: String, radius: float, color: Color, secondary := Color.TRANSPARENT) -> void:
	Icons.draw_icon(node, kind, node.size * 0.5, radius, color, secondary)

func _header() -> void:
	_utility_buttons.clear()
	UI.panel(self,Rect2(-1,378,1602,79),Color("090c15fb"),Color("755339"),0)
	Icons.icon_button(self,"menu",Rect2(24,391,56,52),page_requested.emit.bind("menu"),"菜单",Color.TRANSPARENT,13.5)
	if state.players[0].has("timeRemaining"):
		for i in 2:
			var bar := UI.panel(self,Rect2(88+i*102,404,5,26),UI.GREEN if i == 0 else UI.RED,Color.TRANSPARENT,3)
			bar.tooltip_text = _seat_name(i)
			var clock := UI.text(self,"",Rect2(95+i*102,395,92,44),21,UI.ICE,true,true)
			clock.autowrap_mode = TextServer.AUTOWRAP_OFF
			timer_labels.append(clock)
	else:
		_utility_buttons.append(Icons.icon_button(self,"history",Rect2(92,391,56,52),page_requested.emit.bind("history"),"行动记录",Color.TRANSPARENT,13.5))
	var mine := int(state.active) == 0
	var tint := UI.GREEN if mine else UI.RED
	var turn_box := UI.panel(self,Rect2(300,391,108,52),Color("101c2dcc"),Color("34515d"),14)
	turn_box.tooltip_text = "第 %d 回合" % int(state.turn) if state.turn else "对局准备"
	var turn_icon := Control.new()
	turn_icon.mouse_filter = MOUSE_FILTER_IGNORE
	UI.place(turn_box,turn_icon,Rect2(8,12,28,28))
	turn_icon.draw.connect(_draw_glyph.bind(turn_icon,"turn",10.0,UI.GOLD))
	UI.text(turn_box,str(int(state.turn)) if state.turn else "准备",Rect2(36,0,64,52),21,UI.GOLD,true,true).autowrap_mode = TextServer.AUTOWRAP_OFF
	var pill := UI.panel(self,Rect2(418,391,248,52),Color(tint,.12),Color(tint,.56),26)
	pill.tooltip_text = _seat_name(int(state.active)) + "  " + str(state.phase)
	UI.panel(pill,Rect2(16,19,14,14),tint,Color.TRANSPARENT,7)
	UI.text(pill,str(state.phase),Rect2(34,0,200,52),21,tint,true,true).autowrap_mode = TextServer.AUTOWRAP_OFF
	strategy_controls = UI.layer(self)
	if state.has("strategy") and not state.get("watching"):
		for i in 3:
			var value: String = ["ON","AUTO","OFF"][i]
			var active: bool = state.strategy == value
			var key := UI.button(strategy_controls,value,Rect2(1099+i*73,392,68,50),_direct.bind(1013+i),UI.GOLD if active else Color.TRANSPARENT,18)
			key.autowrap_mode = TextServer.AUTOWRAP_OFF
			if active:
				key.mouse_filter = MOUSE_FILTER_IGNORE
				key.focus_mode = FOCUS_NONE
		if not state.has("remote") and not state.get("online",false) and state.get("suggested",[]).size() > 0:
			var auto_btn := Icons.icon_button(strategy_controls,"auto",Rect2(1328,391,56,52),page_requested.emit.bind("auto"),"代打一步",Color.TRANSPARENT,13.5)
			auto_btn.disabled = state.step == "waiting"
	elif state.get("watching"):
		UI.text(self,"观战中",Rect2(1110,390,200,54),22,UI.GOLD,true,true)
	else:
		var auto_btn := Icons.icon_button(strategy_controls,"auto",Rect2(1240,391,56,52),page_requested.emit.bind("auto"),"代打一步",Color.TRANSPARENT,13.5)
		auto_btn.disabled = state.step == "waiting"
	_utility_buttons.append(Icons.icon_button(self,"history" if timer_labels else "rules",Rect2(1516,391,56,52),
		page_requested.emit.bind("history" if timer_labels else "rules"),"行动记录" if timer_labels else "玩法说明",Color.TRANSPARENT,13.5))

func _player_badge(owner: int, p: Dictionary) -> void:
	var mine := owner == 0
	var accent := UI.GREEN if mine else UI.RED
	var nickname := str(p.get("displayName",p.get("name","")))
	var label := nickname if nickname else _seat_name(owner)
	var base := Vector2(14,769) if mine else Vector2(1444,7)
	var hand_row := Control.new()
	hand_row.mouse_filter = MOUSE_FILTER_IGNORE
	UI.place(self,hand_row,Rect2(base,Vector2(142,70)))
	var title := UI.text(hand_row,label,Rect2(0,0,85,32),22,accent,true,true)
	title.autowrap_mode = TextServer.AUTOWRAP_OFF
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	title.tooltip_text = label
	title.mouse_filter = MOUSE_FILTER_PASS
	var hand_icon := Control.new()
	hand_icon.mouse_filter = MOUSE_FILTER_IGNORE
	UI.place(hand_row,hand_icon,Rect2(86,2,26,28))
	hand_icon.draw.connect(_draw_glyph.bind(hand_icon,"hand",9.5,UI.PALE))
	UI.text(hand_row,str(int(p.hand_count)),Rect2(111,0,31,32),20,UI.ICE,true,true)
	if p.goddess:
		var mark := UI.panel(hand_row,Rect2(9,35,124,34),Color("cb1236"),Color("ff9287"),8)
		mark.name = "GoddessBadge%d" % owner
		var style := mark.get_theme_stylebox("panel") as StyleBoxFlat
		style.shadow_color = Color("fa163756")
		style.shadow_size = 9
		mark.mouse_filter = MOUSE_FILTER_PASS
		mark.tooltip_text = "女神化：受到的战斗伤害翻倍"
		var goddess_icon := Control.new()
		goddess_icon.mouse_filter = MOUSE_FILTER_IGNORE
		UI.place(mark,goddess_icon,Rect2(9,3,28,28))
		goddess_icon.draw.connect(_draw_glyph.bind(goddess_icon,"goddess",11.5,Color.WHITE))
		UI.text(mark,"女神化",Rect2(35,0,78,34),20,Color.WHITE,true,true)

func _side(owner: int) -> void:
	var p: Dictionary = state.players[owner]
	var mine := owner == 0
	_player_badge(owner,p)
	for index in 3:
		var zone: String = ["deck","grave","exile"][index]
		var stack := Pile.new()
		add_child(stack)
		stacks.append(stack)
		var cards: Array = p.get(zone,[]) if zone != "deck" else []
		var count := int(p.get(zone+"_count",cards.size()))
		var active := cards.any(func(c): return by_card.has(int(c.get("id",-1))))
		stack.setup(owner,zone,cards,count,Vector2(1469 if mine else 48,[756,612,470][index] if mine else [4,134,259][index]),active)
		stack.pressed.connect(_open_drawer.bind(stack,false,0))
	var units := {}
	for i in p.units.size():
		var unit: Variant = p.units[i]
		if unit:
			var slot := int(unit.get("slot",i))
			units[i if slot < 0 else slot] = unit
	for i in 6:
		var center := Vector2(358+i*176,558 if mine else 276)
		var unit: Dictionary = units.get(i,{})
		if unit.is_empty():
			_slot(center,Vector2(128,176),str(i+1),true)
		else:
			var dim := Vector2(164,116) if unit.exhausted else Vector2(128,178)
			_spawn(self,unit,Rect2(center-dim*.5,dim))
	var back := int(p.back_count)
	for i in 10:
		var center := Vector2(341+i*102,719 if mine else 106)
		var size_card := Vector2(86,120)
		if i < back:
			var placeholder := {"id":0,"zone":"back","owner":owner,"faceDown":true,"slot":i}
			if i < p.get("back",[]).size():
				placeholder = p.back[i]
			_spawn(self,placeholder,Rect2(center-size_card*.5,size_card))
		elif i-back < p.front.size():
			_spawn(self,p.front[i-back],Rect2(center-size_card*.5,size_card))
		else:
			_slot(center,size_card,str(i+1),false)
	var items: Array = p.get("items",[])
	var item_stack := Pile.new()
	add_child(item_stack)
	stacks.append(item_stack)
	var item_active := items.any(func(c): return by_card.has(int(c.get("id",-1))))
	item_stack.setup(owner,"item",items,items.size(),Vector2(41,479) if mine else Vector2(1464,231),item_active,Vector2(94,130))
	item_stack.pressed.connect(_open_drawer.bind(item_stack,false,0))
	# Keep the real PLAY id, slot and legal actions. Only the presentation
	# moves to the rail while the other side considers a response.
	var waiting: Dictionary = state.get("cinema",{}).get("waiting",{})
	var plays: Array = p.get("play",[])
	if int(waiting.get("owner",-1)) == owner:
		plays = plays.duplicate()
		for card in plays:
			if int(card.get("slot",0)) == int(waiting.index):
				plays.erase(card)
				if waiting.zone == "waiting":
					var response := _spawn(self,card,Slots.RESPONSE)
					response.set_meta("response",true)
				break
	_aux_zone(plays,Vector2(208 if mine else 1391,552 if mine else 280),"出牌区",not mine)
	if not mine:
		_enemy_hand(p)

func _slot(center: Vector2, area: Vector2, caption: String, strong: bool) -> void:
	var box := Rect2(center-area*.5,area)
	UI.panel(self,box,Color("ffffff07"),Color("c7d9f14d" if strong else "ccdaff1a"),9)
	UI.text(self,caption,box,20 if strong else 16,Color("d4dff553"),true,true)

func _aux_zone(cards: Array, center: Vector2, _caption: String, share_chain := false, reserve_status := false) -> void:
	if not cards:
		return
	if share_chain and state.get("chain",[]):
		center = Vector2(210,289)
	var dim := Vector2(94,132)
	var span := (96.0 if center.y > 380 else 83.0) if reserve_status else 145.0
	# PLAY piles may fan out toward, but never cover, the two pets.
	span = minf(span,66.0 if center.y > 380 else 94.0)
	var gap := minf(82,span/maxi(1,cards.size()-1))
	for i in cards.size():
		var pos := center - dim*.5 + Vector2(0,gap*(i-(cards.size()-1)*.5))
		if cards.size() > 1:
			pos.y = (471 if center.y > 380 else (153 if reserve_status else 135)) + i*gap
			if share_chain and state.get("chain",[]):
				pos.y = 167 + i*minf(gap,72.0/(cards.size()-1))
		var item: Dictionary = cards[i]
		var area := Rect2(pos,dim)
		if item.get("exhausted",false):
			area = Rect2(pos+Vector2(-9,27),Vector2(112,78))
		_spawn(self,item,area)

func _enemy_hand(player: Dictionary) -> void:
	if state.get("watching"):
		var cards := _observer_hand(player)
		var spacing := minf(96,944.0/maxi(1,cards.size()-1))
		for i in cards.size():
			var center := 800 + (i-(cards.size()-1)*.5)*spacing
			# Keep the erosion row clear and let a tap open a full-size card.
			var area := Rect2(center-48,-90,96,133)
			if cards[i]:
				_spawn(self,cards[i],area)
			else:
				UI.picture(self,Pile.SLEEVE,area)
		return
	var revealed: Array = player.get("revealedHand",[])
	var backs := maxi(0,int(player.hand_count)-revealed.size())
	var gap := minf(77,942.0/maxi(backs-1,1))
	for i in backs:
		var x := (298 + i*gap) if revealed else 800 + (i-(backs-1)*.5)*gap
		var sleeve := UI.picture(self,Pile.SLEEVE,Rect2(x-45,-89,90,125))
		sleeve.rotation_degrees = 180
		sleeve.pivot_offset = sleeve.size*.5
	for i in revealed.size():
		var step := minf(82,66.0/maxi(1,revealed.size()-1))
		if player.get("play",[]).size()>1:
			step = minf(step,26.0/maxi(1,revealed.size()-1))
		_spawn(self,revealed[i],Rect2(162,5+i*step,96,133))

func _mask_key(card: Dictionary) -> String:
	return "%d/%s/%d" % [int(card.owner),str(card.get("sourceZone",card.zone)),int(card.get("slot",-1))]

func _options(card: Dictionary) -> Array:
	if card.get("faceDown",false) and not UI.can_inspect(card):
		return masked_options.get(_mask_key(card),[])
	return by_card.get(int(card.id),[])

func _spawn(parent: Node, info: Dictionary, box: Rect2, hand := false) -> Piece:
	var tag := ""
	if info.id in state.attackers:
		tag = "攻击"
	if int(state.defender) == int(info.id) and int(info.id)>0:
		tag = "防守"
	var tile := Piece.new()
	parent.add_child(tile)
	var printed: Dictionary = faces.get(info.get("uniqueId",info.get("ref","")),{})
	tile.setup(info,box,not _options(info).is_empty(),tag,hand,printed)
	if not UI.can_inspect(info) and not tile.legal:
		tile.disabled = true
	else:
		tile.pressed.connect(_card_tap.bind(tile))
	if parent == drawer:
		drawer_tiles.append(tile)
	else:
		pieces.append(tile)
	return tile

# A full hand includes any temporary reveals. Never display either twice or
# retain a face from a previous reveal when the next snapshot hides it.
func _observer_hand(player: Dictionary) -> Array:
	var shown: Array = player.get("hand",[])
	if shown.is_empty():
		shown = player.get("revealedHand",[])
	var cards := shown.duplicate()
	cards.resize(int(player.hand_count))
	return cards

func _hand() -> void:
	row_cards = _observer_hand(state.players[0]) if state.get("watching") else state.players[0].hand
	row = UI.layer(self)
	_show_page(0)

func _show_page(index: int) -> void:
	_close_menu()
	_unlift()
	for child in row.get_children():
		if child is Piece:
			pieces.erase(child)
	UI.clear(row)
	page = index
	var first := index * PAGE
	var count := mini(row_cards.size() - first, PAGE)
	var pages := ceili(row_cards.size() / float(PAGE))
	if pages > 1:
		Icons.icon_button(row,"prev",Rect2(41,845,64,48),_show_page.bind(page-1),"上一页",Color.TRANSPARENT,10.5).disabled = page == 0
		Icons.icon_button(row,"next",Rect2(151,845,64,48),_show_page.bind(page+1),"下一页",Color.TRANSPARENT,10.5).disabled = page+1 == pages
	var middle := (count-1)*.5
	var gap := minf(111.0,953.0/maxi(1,count-1))
	for n in count:
		var dx := n-middle
		var bias := dx/maxf(middle,1.0)
		var center := 800 + dx*gap
		var area := Rect2(center-80,792+bias*bias*24,160,222)
		if not row_cards[first+n]:
			var back := UI.picture(row,Pile.SLEEVE,area)
			back.pivot_offset = back.size*.5
			back.rotation_degrees = bias*9
			continue
		var tile := _spawn(row,row_cards[first+n],area,true)
		tile.rotation_degrees = bias*9
		tile.mouse_entered.connect(_hover.bind(tile))
		tile.mouse_exited.connect(_leave.bind(tile))
func _hover(tile: Piece) -> void:
	if status.viewing_side >= 0 or _tutorial_kind:
		return
	if not cinema.active and not is_instance_valid(action_popup) and not choices and not drawer and not opening.is_active() and not OS.has_feature("android"):
		_lift(tile)

func _leave(tile: Piece) -> void:
	if lifted == tile and not is_instance_valid(action_popup):
		_unlift()

func _unlift() -> void:
	if is_instance_valid(zoom):
		zoom.hide()
		zoom.queue_free()
	if is_instance_valid(lifted):
		lifted.self_modulate.a = 1
	zoom = null
	lifted = null

func _lift(tile: Piece) -> void:
	if lifted == tile:
		return
	_unlift()
	lifted = tile
	if not tile.texture:
		return
	var start := tile.position + tile.size*.5
	var target := Vector2(start.x,688)
	lifted.self_modulate.a = .14
	zoom = UI.picture(self,tile.texture,Rect2(target-tile.size*.5,tile.size))
	zoom.pivot_offset = tile.size*.5
	zoom.z_index = 12
	zoom.scale = Vector2.ONE*1.75
	if not quiet:
		var tween := zoom.create_tween().set_parallel().set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
		tween.tween_property(zoom,"position",zoom.position,.26).from(tile.position)
		tween.tween_property(zoom,"rotation",0.0,.26).from(tile.rotation)
		tween.tween_property(zoom,"scale",zoom.scale,.26).from(Vector2.ONE)

func _open_drawer(stack: Pile, only_active: bool, index: int) -> void:
	_close_menu(false)
	_unlift()
	_close_drawer(false)
	drawer_stack = stack
	drawer_filter = only_active
	drawer_page = index
	drawer = UI.layer(self)
	drawer.z_index = 20
	drawer.mouse_filter = MOUSE_FILTER_STOP
	UI.panel(drawer,UI.SCREEN,Color("01040cbc"),Color.TRANSPARENT,0)
	UI.panel(drawer,Rect2(153,61,1294,775),Color("0c192b"),Color("607998"),21)
	var cards: Array = stack.cards.duplicate()
	if stack.zone != "item":
		cards.reverse()
	if only_active:
		cards = cards.filter(func(c):return _can_activate(c))
	var heading := "%s%s   %d" % [_seat_name(stack.seat),ZONES[stack.zone],cards.size()]
	UI.text(drawer,heading,Rect2(205,94,592,54),30,UI.GOLD,true)
	Icons.icon_button(drawer,"filter",Rect2(1224,93,64,56),_open_drawer.bind(stack,not only_active,0),
		"显示全部" if only_active else "仅看可发动",UI.GREEN if only_active else Color.TRANSPARENT,14.0).set_meta("label","仅看可发动")
	Icons.icon_button(drawer,"cancel",Rect2(1302,93,64,56),_close_drawer,"关闭",Color.TRANSPARENT,13.5)
	var first := index*STACK_PAGE
	for i in mini(STACK_PAGE,cards.size()-first):
		var card: Dictionary = cards[first+i]
		var pos := Vector2(216+(i%6)*200,179+floorf(i/6.0)*277)
		var rect := Rect2(pos+Vector2(-10,48),Vector2(186,134)) if card.get("exhausted",false) else Rect2(pos,Vector2(166,230))
		_spawn(drawer,card,rect)
	if cards.is_empty():
		UI.text(drawer,"暂无可发动卡牌" if only_active else "暂无卡牌",Rect2(399,396,802,72),26,UI.PALE,false,true)
	var pages := maxi(1,ceili(cards.size()/float(STACK_PAGE)))
	Icons.icon_button(drawer,"prev",Rect2(575,751,68,58),_open_drawer.bind(stack,only_active,index-1),"上一页",Color.TRANSPARENT,13.0).disabled = index==0
	UI.text(drawer,"%d / %d"%[index+1,pages],Rect2(655,751,290,58),22,UI.PALE,true,true)
	Icons.icon_button(drawer,"next",Rect2(957,751,68,58),_open_drawer.bind(stack,only_active,index+1),"下一页",Color.TRANSPARENT,13.0).disabled = index+1>=pages
	_mark_cards()
	if _tutorial_kind:
		tutorial_changed.emit()

func _can_activate(card: Dictionary) -> bool:
	if card.get("faceDown",false):
		return false
	var options: Array = by_card.get(int(card.get("id",-1)),[])
	return options.any(func(opt): return opt.kind in ["activate","play"])

func _close_drawer(notify := true) -> void:
	var was_open := is_instance_valid(drawer)
	if was_open:
		_close_menu()
		drawer.hide()
		drawer.queue_free()
	drawer = null
	drawer_stack = null
	drawer_tiles.clear()
	if was_open and notify and _tutorial_kind:
		tutorial_changed.emit()

func _card_tap(tile: Piece) -> void:
	if cinema.active or not tile.is_tap() or (not UI.can_inspect(tile.card) and not choices):
		return
	var card := tile.card
	if state.get("watching"):
		_inspect(card)
		return
	var options := _options(card)
	if _tutorial_kind:
		if drawer:
			_inspect(card)
			return
		if not _tutorial_card(card):
			return
		if _tutorial_kind == "inspect":
			_inspect(card)
			return
		options = options.filter(func(c): return int(c.id) == _tutorial_id)
	if tile.has_meta("response") and not options:
		_inspect(card)
		return
	if choices:
		if options.size()==1:
			_close_drawer()
			choices.pick(int(options[0].id))
		elif options.size()>1:
			_open_menu(tile,card,options)
		return
	if card.get("faceDown",false) and not options:
		_inspect(card)
		return
	if state.step == "attack" and selected:
		for option in options:
			if option.kind == "attack":
				_pick(option)
		return
	_open_menu(tile,card,options)

func _open_menu(tile: Piece, card: Dictionary, options: Array) -> void:
	stop_motion()
	var same := is_instance_valid(action_popup) and int(focus.get("id",-1)) == int(card.id)
	_close_menu()
	if same:
		focus = {}
		_refresh()
		return
	if tile.in_hand:
		_lift(tile)
	else:
		_unlift()
	focus = card
	_refresh()
	action_popup = CardMenu.new()
	action_popup.name = "CardMenu"
	action_popup.z_index = 28
	add_child(action_popup)
	var anchor := tile.get_global_rect()
	if tile == lifted:
		anchor = Rect2(tile.position.x+tile.size.x*.5-140,494,280,388)
	var pair: bool = not _tutorial_kind and state.step == "attack" and int(state.max)>1
	action_popup.open(anchor,options,pair,quiet or not _tutorial_kind.is_empty())
	action_popup.choose.connect(_choose_action)
	action_popup.detail.connect(_inspect.bind(card))
	if _tutorial_kind:
		tutorial_changed.emit()

func _choose_action(option: Dictionary) -> void:
	_close_menu()
	_close_drawer()
	if choices:
		choices.pick(int(option.id))
	elif option.kind == "alliance":
		selected.assign([int(option.id)])
		_refresh()
	else:
		_direct(int(option.id))

func _inspect(card: Dictionary) -> void:
	if not UI.can_inspect(card) or card.get("type")=="CHOICE":
		return
	_close_menu()
	_unlift()
	inspect.emit(card)

func _close_menu(notify := true) -> void:
	if is_instance_valid(action_popup):
		action_popup.hide()
		action_popup.queue_free()
		action_popup = null
		_unlift()
		if notify and _tutorial_kind:
			tutorial_changed.emit()

func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT and event.pressed and is_instance_valid(action_popup):
		_close_menu()
		focus = {}
		_refresh()
		accept_event()

func _open_status() -> void:
	_cancel_touch()
	_close_menu()
	_unlift()

func inspect_at(point: Vector2) -> bool:
	if status.viewing_side >= 0:
		return false
	if cinema.active:
		return false
	if is_instance_valid(action_popup) and action_popup.get_global_rect().has_point(point):
		return false
	if opening.is_active():
		return opening.inspect_at(point)
	if drawer:
		return _inspect_tiles(drawer_tiles,point)
	if choices and choices.inspect_at(point):
		return true
	if chain_fx.inspect_at(point):
		return true
	if is_instance_valid(zoom) and zoom.get_global_rect().has_point(point):
		_inspect(lifted.card)
		return true
	for stack in stacks:
		if stack.get_global_rect().has_point(point) and stack.top and not stack.top.get("faceDown",false):
			_inspect(stack.top)
			return true
	return _inspect_tiles(pieces,point)

func _inspect_tiles(tiles: Array,point: Vector2) -> bool:
	for i in range(tiles.size()-1,-1,-1):
		var tile: Piece = tiles[i]
		if tile.visible and UI.can_inspect(tile.card) and Rect2(Vector2.ZERO,tile.size).has_point(tile.get_global_transform().affine_inverse()*point):
			_inspect(tile.card)
			return true
	return false

func back() -> bool:
	if status.viewing_side >= 0:
		status.close()
		return true
	if cinema.active:
		return true
	if is_instance_valid(action_popup):
		_close_menu()
		focus = {}
		_refresh()
		return true
	if drawer:
		_close_drawer()
		return true
	if _tutorial_kind:
		# The tutorial menu handles restart/exit. Never undo an instructed
		# selection or dispatch the normal payment-cancel action here.
		return false
	if opening.is_active():
		return opening.back()
	if choices:
		return choices.back()
	if selected:
		selected.pop_back()
		focus = {}
		_refresh()
		return true
	for op in state.get("buttons",[]):
		if op.kind == "cancel":
			_direct(int(op.id))
			return true
	return false

func _pick(card: Dictionary) -> void:
	_close_menu()
	var id := int(card.id)
	var n := selected.find(id)
	if n >= 0:
		selected.remove_at(n)
	elif not card.get("noAlliance",false) and selected.size()<int(state.max):
		selected.append(id)
	focus = {}
	_refresh()

func _mark_cards() -> void:
	for piece in pieces + drawer_tiles:
		var legal := _tutorial_card(piece.card) if _tutorial_kind else not _options(piece.card).is_empty()
		if piece.legal != legal:
			piece.legal = legal
			piece.queue_redraw()
		var id := int(piece.get("card").id)
		var rank := 0
		for item in _options(piece.card):
			rank = maxi(rank,selected.find(int(item.id))+1)
		piece.call("mark",rank,id == int(focus.get("cardId",focus.get("id",-1))),not quiet)
		if rank and lifted == piece and not is_instance_valid(action_popup):
			_unlift()

func _refresh() -> void:
	_tutorial_id = tutorial_command(_tutorial_kind,_tutorial_ref)
	for button in _utility_buttons:
		button.visible = not _tutorial_kind
	status.visible = not _tutorial_kind
	strategy_controls.visible = not _tutorial_kind and (not choices or not choices.collapsed)
	_mark_cards()
	primary = null
	UI.clear(actions)
	if state.get("watching"):
		return
	if opening.phase == "mulligan":
		primary = opening.primary
		return
	if choices:
		choices.set_tutorial(_tutorial_kind,_tutorial_id)
		primary = choices.primary
		return
	if state.step in ["order","rps","first","mulligan","waiting","done"]:
		return
	var buttons: Array = state.buttons
	var pair: bool = state.step == "attack" and not selected.is_empty()
	if pair:
		buttons = []
	var defend: bool = state.step == "defense"
	var count := buttons.size() + (1 if pair or defend else 0)
	if count == 0:
		return
	var width := minf(160,floorf(335.0/count))
	var x := 740 + (340-count*width)*.5
	if defend or pair:
		primary = UI.button(actions,"不防守" if defend else "联军攻击",Rect2(x,391,width-6,52),_confirm,Color("85bbff") if defend else UI.RED,20)
		primary.disabled = not _tutorial_kind.is_empty() or selected.size() < (2 if pair else int(state.min))
		x += width
	for op in buttons:
		var tint := UI.GOLD if op.kind in ["battle","pass"] else Color.TRANSPARENT
		var label := str(op.label)
		var direct := UI.button(actions,label,Rect2(x,391,width-6,52),_direct.bind(int(op.id)),tint,18 if width<136 else 20)
		direct.set_meta("choice_id",int(op.id))
		direct.disabled = not _tutorial_kind.is_empty() and int(op.id) != _tutorial_id
		x += width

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
	return ZONES.get(card.get("sourceZone",source),ZONES.get(card.zone,"卡牌"))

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
	if choices:
		choices.confirm()
	elif is_instance_valid(primary) and not primary.disabled:
		_direct_many(selected.duplicate())

func _direct(id: int) -> void:
	_direct_many([id])

func _direct_many(ids: Array) -> void:
	if cinema.active or state.get("watching"):
		return
	if _tutorial_kind:
		if _tutorial_kind == "confirm":
			if not choices or ids != selected:
				return
		elif _tutorial_id < 0 or ids != [_tutorial_id] or _tutorial_kind in ["tap","recover"]:
			return
	_close_menu()
	_close_drawer()
	command.emit(ids)
