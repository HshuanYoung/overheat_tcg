extends Control

# Hand selection is by command id. Artwork, inspection and the reveal are
# keyed by physical cards, including when two printings have the same name.
const UI := preload("res://duel_theme.gd")
const Icons := preload("res://duel_icons.gd")
const ORANGE := Color("f68a36")
const SKY := Color("85cafa")
const PAPER := Color("fff8ed")
const STAGGER := .14
const FLIP := .62
const HOLD := .88
const LABELS := {"first":"我先攻","second":"我后攻","rock":"石头","paper":"布","scissors":"剪刀"}

signal command(ids: Array)
signal inspect(card: Dictionary)
signal finished

var selected: Array[int] = []
var buttons: Array[Button] = []
var tiles: Array[Button] = []
var cards: Array[Dictionary] = []
var primary: Button
var phase := ""
var elapsed := 0.0
var duration := 0.0
var _quiet := false
var _wait_after := false
var _submitted := false
var _already_shown := false
var _memory: Array[int] = []
var _replaced := 0
var _skip_button: Button
var _faces: Array[Texture2D] = []
var _timer: Label
var _caption: Label
var _remaining := 0
var _clock_start := 0
var _min := 0
var _max := 0
var _first := false
var _watching := false

func _init() -> void:
	size = UI.SCREEN.size
	z_index = 21
	mouse_filter = MOUSE_FILTER_STOP
	reset()

func is_active() -> bool:
	return visible and not phase.is_empty()

func _clear() -> void:
	UI.clear(self)
	buttons.clear()
	tiles.clear()
	cards.clear()
	_faces.clear()
	primary = null
	_skip_button = null
	_timer = null
	_caption = null
	phase = ""
	elapsed = 0
	duration = 0
	_submitted = false
	set_process(false)
	hide()

func reset() -> void:
	_clear()
	_memory.clear()
	_already_shown = false
	_wait_after = false
	_replaced = 0

static func _stage(view: Dictionary) -> String:
	var step := str(view.get("step",""))
	if step in ["order","rps","mulligan"]:
		return step
	if step == "waiting":
		return {"MULLIGAN":"mulligan","RPS":"rps","FIRST_PLAYER_CHOICE":"order"}.get(view.get("phaseKey",""),"")
	return ""

func open(view: Dictionary, previous: Dictionary, selection: Array[int], quiet: bool, restored := false) -> bool:
	var fresh := previous.is_empty() or restored
	for key in ["seat","scenario","watching","remote","mode","practice"]:
		if view.get(key) != previous.get(key):
			fresh = true
	if fresh:
		reset()
	if view.get("done",false) or view.get("players",[]).size()!=2:
		reset()
		return false
	var stage := _stage(view)
	var choosing: bool = view.get("step") == stage and not view.get("watching",false)
	var snapshot: Array = view.get("mulliganHand",[])
	var was_choosing := _stage(previous) == "mulligan"
	var submitted := bool(view.players[0].get("mulliganDone",false)) or not choosing or stage != "mulligan"
	var waiting := stage == "mulligan" and submitted
	var continue_reveal := phase == "reveal" and not fresh and not quiet
	# Never infer replacements from the live hand. In an offline game the
	# first main-phase view often already includes a later turn draw.
	var reveal: bool = not snapshot.is_empty() and submitted and not view.get("watching",false)
	if continue_reveal and not stage in ["order","rps"]:
		_wait_after = waiting
		_caption.text = "等待对手完成换牌" if waiting else "调度后手牌"
		update_timers(view)
		selected = selection
		return true
	var show_result := reveal and not fresh and was_choosing and not _already_shown and not quiet
	var animate_deal := not quiet and not restored and not was_choosing and not (fresh and view.has("remote"))
	if reveal:
		_already_shown = true
	_clear()
	if stage.is_empty() and not show_result:
		return false
	selected = selection
	_first = int(view.get("active",0)) == 0
	_watching = view.get("watching",false)
	_quiet = quiet
	_wait_after = waiting
	_min = int(view.get("min",0))
	_max = int(view.get("max",view.get("options",[]).size()))
	show()
	if stage in ["order","rps"]:
		phase = stage if choosing else "waiting"
		_choices(view,stage,choosing)
	elif show_result or waiting:
		phase = "reveal" if show_result else "waiting"
		if fresh:
			# A reconnect has the final cards but no record of the selection.
			_replaced = -1
		elif _replaced>=0:
			_replaced = _memory.size()
		if reveal:
			_hand(snapshot,[],show_result)
		else:
			_heading("调度阶段","等待双方完成换牌" if _watching else "等待对手完成换牌")
	elif stage == "mulligan":
		phase = "mulligan"
		_hand(view.players[0].get("hand",[]),view.get("options",[]),animate_deal)
	if view.get("error",""):
		UI.text(self,str(view.error),Rect2(220,818,1160,54),22,UI.RED,true,true)
	_timer = UI.text(self,"",Rect2(1360,24,195,52),22,UI.PALE,true,true)
	update_timers(view)
	queue_redraw()
	return true

func update_timers(view: Dictionary) -> void:
	if not is_active() or not is_instance_valid(_timer):
		return
	var owner := int(view.get("timerOwner",-1))
	_remaining = int(view.players[owner].get("timeRemaining",0)) if owner in [0,1] else 0
	_clock_start = Time.get_ticks_msec()
	_timer.visible = _remaining>0
	set_process(_timer.visible or duration>0)
	_clock()

func _clock() -> void:
	if is_instance_valid(_timer) and _timer.visible:
		var left := maxi(0,ceili((_remaining-Time.get_ticks_msec()+_clock_start)/1000.0))
		_timer.text = "%02d:%02d" % [floori(left/60.0),left%60]

func _heading(title: String, caption: String) -> void:
	UI.text(self,title,Rect2(160,204,1280,90),54,PAPER,true,true)
	UI.text(self,caption,Rect2(150,301,1300,57),24,UI.PALE,false,true)

func _choices(view: Dictionary, stage: String, choosing: bool) -> void:
	var order := stage == "order"
	var title := "选择先攻或后攻" if order else "猜拳决定选择权"
	var subtitle := "猜拳胜者决定本局先攻或后攻" if view.has("remote") and view.get("mode") != "practice" else "练习模式由你决定先后攻"
	if not order:
		subtitle = str(view.get("prompt","猜拳获胜的人决定本局先攻或后攻"))
	if not choosing:
		title = "等待对手选择先后攻" if order else "等待猜拳结果"
		if _watching:
			title = "等待先后攻选择" if order else "等待猜拳结果"
	_heading(title,subtitle)
	if not choosing:
		return
	var allowed: Array = view.get("buttons",[])
	var width := 388 if order else 278
	for i in allowed.size():
		var choice: Dictionary = allowed[i]
		var id := int(choice.id)
		var kind := str(choice.get("kind",""))
		var x := 800-(width+28)*allowed.size()*.5+i*(width+28)+14
		var rect := Rect2(x,401,width,229)
		var item := UI.button(self,"",rect,_send.bind([id]))
		var tint := SKY if kind == "second" or kind == "paper" else ORANGE
		item.set_meta("choice_id",id)
		item.set_meta("kind",kind)
		item.tooltip_text = str(choice.get("label",""))
		item.add_theme_stylebox_override("normal",UI.style(Color(tint,.105),Color(tint,.63),20,2))
		item.add_theme_stylebox_override("hover",UI.style(Color(tint,.22),tint,20,3))
		item.add_theme_stylebox_override("pressed",UI.style(Color(tint,.34),PAPER,20,2))
		var label := str(LABELS.get(kind,choice.get("label","选择")))
		UI.text(item,label,Rect2(0,98,width,65),36,PAPER,true,true)
		var caption := "第 1 回合由你开始" if kind == "first" else "第 1 回合由对手开始"
		if not order:
			caption = {"rock":"胜剪刀","paper":"胜石头","scissors":"胜布"}.get(kind,"")
		UI.text(item,caption,Rect2(0,161,width,38),21,tint,false,true)
		buttons.append(item)

func _hand(row: Array, options: Array, animate: bool) -> void:
	var choose := phase == "mulligan"
	var by_card := {}
	for option in options:
		by_card[int(option.get("cardId",option.id))] = int(option.id)
	for card in row:
		if card is Dictionary and not card.get("faceDown",false) and not card.is_empty():
			cards.append(card)
	var heading := "调度阶段" if choose else ("换牌完成" if _replaced else "保留初始手牌")
	if not choose and _replaced<0:
		heading = "调度完成"
	UI.text(self,heading,Rect2(220,78,1160,83),53,ORANGE if choose else PAPER,true,true)
	var color := ORANGE if _first else SKY
	var role := "你是先攻     /     第 1 回合由你开始" if _first else "你是后攻     /     第 1 回合由对手开始"
	if not choose:
		role = "替换 %d 张" % _replaced if _replaced else "保留手牌"
		if _replaced<0:
			role = "调度后手牌"
		color = ORANGE
	var badge_width := 482 if choose else 208
	var badge := UI.panel(self,Rect2(800-badge_width*.5,175,badge_width,47),Color(color,.1),Color(color,.65),24)
	UI.text(badge,role,Rect2(0,0,badge_width,47),21,color,true,true)
	var sub := "点选需要重抽的卡牌" if choose else ("等待对手完成换牌" if _wait_after else "调度后手牌")
	_caption = UI.text(self,sub,Rect2(150,230,1300,50),23,UI.PALE,false,true)
	var width := minf(218.0,1320.0/maxi(1,cards.size())-26)
	var height := width*4.0/3.0
	for i in cards.size():
		var card := cards[i]
		var physical := int(card.get("cardId",card.id))
		var id := int(by_card.get(physical,-1))
		var x := 800+(i-(cards.size()-1)*.5)*(width+26)-width*.5
		var box := Rect2(x,306+(290-height)*.5,width,height)
		var tile := UI.button(self,"",box,_tap.bind(i))
		for key in ["normal","hover","pressed","focus","disabled"]:
			tile.add_theme_stylebox_override(key,StyleBoxEmpty.new())
		tile.set_meta("choice_id",id)
		tile.set_meta("physical_id",physical)
		tile.gui_input.connect(_tile_input.bind(tile))
		tile.mouse_entered.connect(queue_redraw)
		tile.mouse_exited.connect(queue_redraw)
		tile.focus_entered.connect(queue_redraw)
		tile.focus_exited.connect(queue_redraw)
		tiles.append(tile)
		_faces.append(UI.face(card))
		if choose:
			var mark := UI.button(self,"保留",Rect2(x+2,638,width-58,48),_pick.bind(i),Color.TRANSPARENT,19)
			mark.disabled = id<0
			tile.set_meta("mark",mark)
			Icons.icon_button(self,"info",Rect2(x+width-48,638,48,48),_show_card.bind(i),"详情",Color.TRANSPARENT,10.5)
	if choose:
		if selected.is_empty():
			for id in _memory:
				if id in by_card.values():
					selected.append(id)
		primary = UI.button(self,"保留初始手牌",Rect2(620,729,360,76),_submit,ORANGE,27)
		_marks()
	if animate and not cards.is_empty():
		duration = FLIP+STAGGER*(cards.size()-1)+(0.0 if choose else HOLD)
		_skip_button = Icons.icon_button(self,"fast_forward",Rect2(764,736,72,60) if not choose else Rect2(42,34,64,50),skip,"跳过演出",Color.TRANSPARENT,12.5)

func _show_card(index: int) -> void:
	if is_active() and index>=0 and index<cards.size():
		inspect.emit(cards[index])

func inspect_at(point: Vector2) -> bool:
	if is_active():
		for i in tiles.size():
			if tiles[i].get_global_rect().has_point(point):
				if tiles[i].is_pressed():
					tiles[i].set_meta("cancel_release",true)
				_show_card(i)
				return true
	return false

func _tile_input(event: InputEvent, tile: Button) -> void:
	if event is InputEventMouseButton and event.button_index==MOUSE_BUTTON_LEFT and event.pressed:
		tile.set_meta("cancel_release",false)
		tile.set_meta("origin",event.position)
	elif event is InputEventMouseMotion and tile.is_pressed() and tile.has_meta("origin"):
		if event.position.distance_to(tile.get_meta("origin"))>14:
			tile.set_meta("cancel_release",true)

func _tap(i: int) -> void:
	# Android follows a long press with a synthetic mouse-up. Inspection and
	# dragging never toggle a replacement, even when released on the tile.
	if not tiles[i].get_meta("cancel_release",false):
		_pick(i)

func _pick(i: int) -> void:
	if phase != "mulligan":
		_show_card(i)
		return
	if _submitted:
		return
	skip()
	var id := int(tiles[i].get_meta("choice_id"))
	if id<0:
		return
	if id in selected:
		selected.erase(id)
	elif selected.size()<_max:
		selected.append(id)
	_marks()

func _marks() -> void:
	_memory.assign(selected)
	for tile in tiles:
		var checked := int(tile.get_meta("choice_id")) in selected
		var mark: Button = tile.get_meta("mark")
		mark.text = "✓  重抽" if checked else "保留"
		mark.add_theme_color_override("font_color",UI.DEEP if checked else PAPER)
		mark.add_theme_stylebox_override("normal",UI.style(ORANGE if checked else Color("202127"),ORANGE if checked else Color("47454a"),23))
	primary.text = "重抽 %d 张" % selected.size() if selected else "保留初始手牌"
	primary.disabled = selected.size()<_min or selected.size()>_max or _submitted
	queue_redraw()

func _send(ids: Array) -> void:
	if _submitted or not is_active():
		return
	_submitted = true
	for button in buttons:
		button.disabled = true
	if primary:
		primary.disabled = true
	command.emit(ids.duplicate())

func _submit() -> void:
	if phase == "mulligan" and not primary.disabled:
		skip()
		_send(selected)

func back() -> bool:
	if not is_active():
		return false
	if duration>0:
		skip()
		return true
	if phase == "mulligan" and selected and not _submitted:
		selected.clear()
		_marks()
		return true
	return false

func skip() -> void:
	if duration<=0:
		return
	duration = 0
	if is_instance_valid(_skip_button):
		_skip_button.hide()
	if phase == "reveal":
		if _wait_after:
			phase = "waiting"
		else:
			_clear()
			finished.emit()
			return
	set_process(is_instance_valid(_timer) and _timer.visible)
	queue_redraw()

func _process(delta: float) -> void:
	_clock()
	if duration>0:
		elapsed += delta
		if elapsed>=duration:
			skip()
		else:
			queue_redraw()

func _draw_emblem(button: Button) -> void:
	var center := button.position+Vector2(button.size.x*.5,62)
	var kind := str(button.get_meta("kind"))
	var tint := SKY if kind in ["second","paper"] else ORANGE
	draw_set_transform(center)
	if kind == "first":
		draw_colored_polygon(PackedVector2Array([Vector2(-14,4),Vector2(16,-26),Vector2(30,-30),Vector2(26,-16),Vector2(-4,14)]),tint)
		draw_line(Vector2(-18,-2),Vector2(2,18),tint,5,true)
		draw_line(Vector2(-11,11),Vector2(-27,27),tint,6,true)
	elif kind == "second":
		var path := PackedVector2Array([Vector2(0,-29),Vector2(25,-20),Vector2(22,9),Vector2(14,21),Vector2(0,30),Vector2(-14,21),Vector2(-22,9),Vector2(-25,-20),Vector2(0,-29)])
		draw_polyline(path,tint,4,true)
		draw_line(Vector2(0,-18),Vector2(0,16),tint,4,true)
	else:
		draw_arc(Vector2.ZERO,31,0,TAU,48,tint,2,true)
		var symbol: String = {"rock":"石","paper":"布","scissors":"剪"}.get(kind,"")
		draw_string(UI.bold,Vector2(-30,12),symbol,HORIZONTAL_ALIGNMENT_CENTER,60,31,tint)
	draw_set_transform(Vector2.ZERO)

func _draw() -> void:
	draw_rect(UI.SCREEN,Color("050507f9"))
	for side in [-1,1]:
		var tint := ORANGE if side < 0 else SKY
		var at := Vector2(800+side*783,445)
		for i in 6:
			draw_arc(at,220+i*38,0,TAU,112,Color(tint,.06),1.2,true)
		draw_line(Vector2(800+side*105,59),Vector2(800+side*340,59),Color(tint,.28),1.5,true)
	draw_string(UI.crest,Vector2(690,67),"OVERHEAT",HORIZONTAL_ALIGNMENT_CENTER,220,21,Color(PAPER,.7))
	for button in buttons:
		_draw_emblem(button)
	for i in tiles.size():
		var tile := tiles[i]
		var card := cards[i]
		var checked := phase == "mulligan" and int(tile.get_meta("choice_id")) in selected
		var t := clampf((elapsed-STAGGER*i)/FLIP,0,1) if duration>0 else 1.0
		var side := cos(PI*t)
		var slide := 1.0-pow(1.0-t,3.0)
		var center := tile.position+tile.size*.5+Vector2(-80*(1-slide),-18*sin(PI*t))
		var box := Rect2(-tile.size*.5,tile.size)
		if phase == "reveal" and not _quiet:
			draw_set_transform(center+Vector2(-17,3),-.13)
			draw_texture_rect(UI.sleeve,box,false,Color(Color.WHITE,.48*smoothstep(.04,.52,t)))
		var scale_up := 1.03 if checked else 1.0
		var zoom := lerpf(.82,scale_up,slide)+.035*sin(t*PI)
		draw_set_transform(center,0,Vector2(maxf(.016,absf(side))*zoom,zoom))
		var opacity := smoothstep(0,.18,t)
		var art := UI.sleeve if side>0 else _faces[i]
		if art:
			draw_texture_rect(art,box,false,Color(Color.WHITE,opacity))
		else:
			draw_rect(box,Color(UI.DEEP,opacity))
		if checked or tile.is_hovered() or tile.has_focus():
			var tint := ORANGE if checked else PAPER
			draw_rect(box.grow(4),Color(tint,.23*opacity),false,10)
			draw_rect(box.grow(2),Color(tint,opacity),false,3,true)
		draw_set_transform(Vector2.ZERO)
		var title := str(card.get("name",""))
		draw_string(UI.bold,Vector2(tile.position.x,625),title,HORIZONTAL_ALIGNMENT_CENTER,tile.size.x,17,Color(PAPER,smoothstep(.43,.8,t)))
	if phase == "reveal" and duration>0:
		draw_rect(Rect2(596,687,408,4),Color(PAPER,.15))
		draw_rect(Rect2(596,687,408*(1.0-elapsed/duration),4),ORANGE)
