extends "res://pack_light.gd"

const Front := preload("res://site_front.gd")
const FLIP := preload("res://art/sfx/flip.wav")
const LAND := preload("res://art/sfx/land.wav")
const TURN := .39
const INTERVAL := .08
const DEAL := .36
const BEAT := .84
signal inspect(card: Dictionary)
signal closed
signal page_changed(page: int)

var packs := []
var catalog := {}
var index := 0
var total := 0
var cards := []
var highlights := []
var summary := false
var time := 0.0
var reel_index := -1
var _history := {}
var _primary: Button
var _quick: Button
var _previous: Button
var _voices: Array[AudioStreamPlayer] = []
var _voice := 0
var _targets: Array[Button] = []
var _debounce := 0.0

func start(receipt: Array, library: Dictionary) -> void:
	packs = receipt
	catalog = library
	for pack in receipt:
		total += pack.size()
	for i in 4:
		var player := AudioStreamPlayer.new()
		add_child(player)
		_voices.append(player)
	_primary = UI.button(self,"全部揭开",Rect2(606,632,388,76),proceed,UI.GOLD,27)
	_primary.name = "reveal"
	if packs.size()==50:
		_quick = Front.button(self,"quick","快速结束",Rect2(1280,632,246,76),fast_finish)
	_previous = Front.button(self,"previous","上一包",Rect2(74,632,208,76),_previous_page)
	_show(0)

func _entry(ref: String) -> Dictionary:
	var card: Dictionary = catalog[ref]
	return {"ref":ref, "name":card.name, "texture":UI.art(ref), "rarity":ref.get_slice(":",1), "start":INF}

func _targets_for_cards() -> void:
	for b in _targets:
		b.hide()
		b.queue_free()
	_targets.clear()
	for i in cards.size():
		var zone := _box(i)
		var tile := Button.new()
		tile.name = "slot_%d"%i
		tile.flat = true
		tile.focus_mode = Control.FOCUS_NONE
		for style in ["normal","hover","pressed","disabled","focus"]:
			tile.add_theme_stylebox_override(style,StyleBoxEmpty.new())
		tile.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		tile.pressed.connect(_pressed.bind(i))
		UI.place(self,tile,zone)
		_targets.append(tile)

func _show(page: int) -> void:
	index = page
	time = 0.0
	cards = []
	for item in packs[index]:
		var data := _entry(Receipt.key(item))
		if _history.get(index,{}).has(cards.size()):
			data.start = -2.0
		cards.append(data)
	_previous.visible = index>0
	_debounce = .2
	_targets_for_cards()
	_update_controls()
	page_changed.emit(index)
	queue_redraw()

func _box(i: int) -> Rect2:
	if summary:
		var center := Vector2(800+((i%5)-2)*238,207+270*floori(i/5.0))
		return Rect2(center-Vector2(91,119),Vector2(182,250))
	var step := minf(292.0,1460.0/cards.size())
	var width := step-39
	var mid := Vector2(800+(i-(cards.size()-1)*.5)*step,334.0)
	return Rect2(mid-Vector2(width*.5+5,width*.698+21),Vector2(width+10,width*1.396+69))

func _ready_at(i: int) -> float:
	var level: int = Receipt.LEVELS[cards[i].rarity][1]
	return cards[i].start+(.95 if level>=4 else .54)

func _open(i: int, delay: float) -> void:
	if is_inf(cards[i].start):
		cards[i].start = maxf(time+delay,DEAL+INTERVAL*i)
		if not _history.has(index):
			_history[index] = {}
		_history[index][i] = true

func _pressed(i: int) -> void:
	if i<0 or i>=cards.size() or not is_visible_in_tree():
		return
	if summary or (highlights.is_empty() and time>=_ready_at(i)):
		inspect.emit(catalog[cards[i].ref])
	elif highlights.is_empty():
		_open(i,0)
		_update_controls()

func _update_controls() -> void:
	var complete := true
	var settled := true
	for i in cards.size():
		if is_inf(cards[i].start):
			complete = false
		if time<_ready_at(i):
			settled = false
	if not complete:
		_primary.text = "全部揭开"
	else:
		_primary.text = "确认" if index+1==packs.size() else "下一包"
	_primary.disabled = time<_debounce or (complete and not settled)
	_previous.disabled = time<_debounce
	if _quick:
		_quick.disabled = time<_debounce

func proceed() -> void:
	if _primary.disabled or not _primary.visible or not is_visible_in_tree():
		return
	if summary:
		closed.emit()
		return
	if highlights:
		return
	var opened := 0
	for i in cards.size():
		if is_inf(cards[i].start):
			_open(i,opened*.105)
			opened += 1
	if opened:
		_update_controls()
	elif index+1<packs.size():
		_show(index+1)
	else:
		closed.emit()

func _previous_page() -> void:
	if not highlights and index>0 and time>=_debounce:
		_show(index-1)

func _sound(track: AudioStream, pitch: float, volume: float) -> void:
	if DisplayServer.get_name()=="headless":
		return
	var voice := _voices[_voice%_voices.size()]
	_voice += 1
	voice.stream = track
	voice.pitch_scale = pitch
	voice.volume_db = volume
	voice.play()

func fast_finish() -> void:
	if packs.size()!=50 or highlights or not is_visible_in_tree():
		return
	# Replacing the timeline atomically stops all old animation and input.
	for voice in _voices:
		voice.stop()
	for target in _targets:
		target.hide()
	_quick.hide()
	_previous.hide()
	_primary.hide()
	highlights = Receipt.highlights(packs)
	cards = []
	for pick in highlights:
		cards.append(_entry(pick.ref))
	time = 0.0
	_next_feature()
	queue_redraw()

func _next_feature() -> void:
	reel_index += 1
	if reel_index < cards.size():
		_sound(FLIP,1.05+.035*reel_index,-8)
		return
	summary = true
	_primary.text = "确认"
	_primary.disabled = false
	_primary.show()
	_targets_for_cards()

func _process(delta: float) -> void:
	if not is_visible_in_tree():
		return
	var before := time
	time += delta
	if not highlights:
		for i in cards.size():
			var trigger: float = cards[i].start
			if before<=trigger and time>trigger:
				_sound(FLIP,1.02+.052*i,-10)
			if before<=trigger+TURN*.5 and time>trigger+TURN*.5 and Receipt.LEVELS[cards[i].rarity][1]>=4:
				_sound(LAND,1.24,-13)
		_update_controls()
	elif not summary:
		var origin := reel_index*BEAT
		if before<=origin+.18 and time>origin+.18:
			_sound(LAND,1.25,-12)
		if time >= origin+BEAT:
			# Keep every card visible even if a device resumed from the background.
			time = minf(time,origin+BEAT+.05)
			_next_feature()
	queue_redraw()

func _draw() -> void:
	if not cards:
		return
	if summary:
		_summary()
	elif highlights:
		_feature()
	else:
		_regular()

func _regular() -> void:
	field(time,Color("a64741"))
	# Render the entire light layer first, keeping neighbouring card faces
	# and the pack counter readable during simultaneous rare pulls.
	var layout := []
	for i in cards.size():
		var pose := _pose(i)
		if pose.arrive>0:
			card_light(cards[i],pose.at,pose.height,pose.age,time,pose.arrive)
		layout.append(pose)
	var title := "奖品卡包" if cards.size()==1 else "基础卡包"
	caption(title,Vector2(218,68),288,31,PAPER,UI.bold,HORIZONTAL_ALIGNMENT_LEFT)
	caption("第 %d / %d 包"%[index+1,packs.size()],Vector2(795,66),424,27,UI.ICE,UI.bold)
	caption("已入库  %d  张"%total,Vector2(1352,65),344,24,UI.GOLD,UI.bold,HORIZONTAL_ALIGNMENT_RIGHT)
	if cards.size()==6:
		caption("额外获得 OHR",Vector2(349,64),232,22,Color("87f7ff"),UI.bold,HORIZONTAL_ALIGNMENT_LEFT)
	draw_line(Vector2(75,94),Vector2(1525,94),Color("ffffff22"),2)
	draw_line(Vector2(75,94),Vector2(75+1450.0*(index+1)/packs.size(),94),Color(AURA,.84),3)
	for i in cards.size():
		var pose: Dictionary = layout[i]
		if pose.arrive<=0:
			continue
		var card: Dictionary = cards[i]
		print_card(card,pose.at,pose.height,pose.phase,pose.age,time,pose.arrive,(1-pose.arrive)*.24)
		if pose.phase>.5:
			var tint: Color = Receipt.LEVELS[card.rarity][0]
			caption(card.rarity,pose.label,pose.width,26,Color(tint,pose.phase),UI.crest)
			caption(card.name,pose.label+Vector2(0,31),pose.width+15,21,Color(UI.ICE,pose.phase),UI.bold)

func _pose(i: int) -> Dictionary:
	var zone := _box(i)
	var dealt := clampf((time-INTERVAL*i)/DEAL,0,1)
	var arrive := 1-pow(1.0-dealt,3.0)
	var elapsed: float = time-cards[i].start
	var phase := smoothstep(0,TURN,elapsed)
	var age := elapsed-TURN*.5
	var level: int = Receipt.LEVELS[cards[i].rarity][1]
	var lift := (1-smoothstep(.08,.78,age))*smoothstep(.0,.21,age) if level>=4 else 0.0
	var scale_up := 1.0+.045*phase+.10*lift
	if _targets[i].is_hovered() and phase==0.0:
		scale_up += .04
	var height := (zone.size.x-10)/CARD_RATIO
	var at := Vector2(zone.get_center().x,335.0-13*phase-10*lift).lerp(Vector2(800,477),1-arrive)
	return {"at":at,"height":height*scale_up*(.55+.45*arrive),"phase":phase,"age":age,"arrive":arrive,
		"label":Vector2(at.x,369+height*.5),"width":zone.size.x}

func _feature() -> void:
	var card: Dictionary = cards[reel_index]
	var source: Dictionary = highlights[reel_index]
	var tint: Color = Receipt.LEVELS[card.rarity][0]
	var local := time-reel_index*BEAT
	var reveal := smoothstep(0,.29,local)
	var fade := 1.0-smoothstep(BEAT-.13,BEAT,local)
	var enter := 1.0-pow(1.0-clampf(local/.29,0,1),3)
	var alpha := enter*fade
	field(time,tint)
	var at := Vector2(800,345+80*(1-enter)-22*(1-fade))
	var height := 514.0*(.61+.39*enter+.048*sin(reveal*PI))
	card_light(card,at,height,local-.145,time,alpha,true)
	print_card(card,at,height,reveal,local-.145,time,alpha,-.15*(1-enter))
	caption("本次精选",Vector2(308,307),417,33,PAPER,UI.bold)
	caption("%02d / 10"%(reel_index+1),Vector2(308,400),414,68,UI.ICE,UI.crest)
	if reveal>.5:
		caption(card.rarity,Vector2(1298,324),398,74,Color(tint,alpha),UI.crest)
		caption(card.name,Vector2(1298,389),473,33,Color(PAPER,alpha),UI.bold)
		caption("第 %d 包    ·    第 %d 张"%[source.pack+1,source.slot+1],Vector2(1298,448),412,24,Color(UI.PALE,alpha),UI.body)
	for i in highlights.size():
		var origin := Vector2(343+92*i,684)
		draw_line(origin,origin+Vector2(82,0),Color("fff5d92e"),5)
		var part := clampf(time/BEAT-i,0,1)
		draw_line(origin,origin+Vector2(82*part,0),tint,5)

func _summary() -> void:
	field(time,Color("bd7649"))
	caption("本次精选",Vector2(800,57),420,31,PAPER,UI.bold)
	caption("已入库  %d  张"%total,Vector2(1352,57),344,23,UI.GOLD,UI.bold,HORIZONTAL_ALIGNMENT_RIGHT)
	for i in cards.size():
		var card: Dictionary = cards[i]
		var mid := _box(i).get_center()-Vector2(0,18)
		var height := 212.0 if _targets[i].is_hovered() else 202.0
		card_light(card,mid,height,2,time)
		print_card(card,mid,height,1,2,time)
		caption(card.rarity,mid+Vector2(0,136),172,24,Receipt.LEVELS[card.rarity][0],UI.crest)
