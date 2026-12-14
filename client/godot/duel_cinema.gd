extends Control

# A presentation clock, never a rules clock. The server owns the start and
# end instants. A local engine instead emits an ordered batch per command.
const UI := preload("res://duel_theme.gd")
const Icons := preload("res://duel_icons.gd")
const Slots := preload("res://duel_slots.gd")
const Cut := preload("res://duel_cut.gd")
const Cue := preload("res://duel_cue.gd")
const Pile := preload("res://duel_pile.gd")
const MOVES := ["pay","damage","enter","draw","move","destroy","play"]
signal finished
signal began(seq: int)
signal damaged(side: int, amount: int, from_opponent: bool)
var audio := Cue.new()
var cut := Cut.new()
var skip_button: Button
var pending: Array[Dictionary] = []
var active := false
var online := false
var clock := 0.0
var deadline := 0.0
var _latest_server_time := 0.0
var sequence := -1
var current := -1
var paused := false
var _tick := 0
var _controlled := {}
var _waiting := {}
var _last_beat := -1.0
var _batch := 0
var _stamp := ""
var _last_kind := ""
var _last_owner := -1
var _last_start := 0.0
var _extra_cuts := {}

func _ready() -> void:
	size=UI.SCREEN.size
	z_index=40
	mouse_filter=MOUSE_FILTER_STOP
	add_child(audio)
	add_child(cut)
	skip_button=Icons.icon_button(self,"fast_forward",Rect2(1372,811,72,62),skip,"跳过",Color.TRANSPARENT,13.5)
	skip_button.focus_mode=FOCUS_NONE
	skip_button.add_theme_stylebox_override("normal",UI.style(Color("090f1be8"),Color("e3bd78"),16))
	reset()

func _clear_extras() -> void:
	for key in _extra_cuts.keys():
		var extra: Node = _extra_cuts[key]
		if is_instance_valid(extra):
			extra.hide()
			extra.queue_free()
	_extra_cuts.clear()

func reset() -> void:
	audio.silence()
	pending.clear()
	_clear_extras()
	_waiting.clear()
	_unmask()
	_controlled.clear()
	_stamp=""
	_last_kind=""
	_last_owner=-1
	_last_start=0.0
	clock=0
	deadline=0
	_latest_server_time=0
	sequence=-1
	current=-1
	paused=false
	active=false
	cut.clear()
	hide()
	set_process(false)

func _unmask() -> void:
	for node in _controlled.values():
		if is_instance_valid(node):
			if node is Pile:
				node.covered=false
			else:
				node.modulate.a=1.0

func _mask() -> void:
	_unmask()
	_waiting.clear()
	# Future arrivals are not visible prematurely. A departed card remains at
	# its previous public location until its own turn, including play -> unit.
	var touched := {}
	for item in pending:
		if not item.kind in MOVES:
			continue
		var end_key := str(item.dest)
		var origin := str(item.origin)
		if _controlled.has(end_key) and item.to.zone!="deck":
			var node: Control=_controlled[end_key]
			if node is Pile:
				node.covered=true
			else:
				node.modulate.a=0.0
		if not touched.has(origin) and item!=pending.front() and item.from.zone in ["play","waiting","unit","item","erosion"]:
			if not _controlled.has(origin) or _controlled[origin].modulate.a==0.0:
				_waiting[origin]=item
		touched[origin]=true
		touched[end_key]=true
	queue_redraw()

func _now() -> float:
	return clock+maxi(0,Time.get_ticks_msec()-_tick) if active and online else clock

# A second socket packet may arrive much faster than the first one. Keep
# playing the current batch on the monotonic clock, even if the new snapshot
# already contains a later priority or an appended entry. A real resume
# must instead seek directly to the server position.
func _online_time(plan: Dictionary, restored: bool) -> float:
	var stamp:=float(plan.get("now",0))
	_latest_server_time=maxf(_latest_server_time,stamp)
	var position:=_now()
	if active and not restored and position<deadline:
		return position
	return maxf(stamp,position)

func _enqueue(raw: Dictionary, before: RefCounted, after: RefCounted, restored: bool) -> void:
	var seq := int(raw.get("seq",-1))
	if seq<=sequence:
		return
	sequence=seq
	var length := int(raw.get("ms",0))
	if length<=0 or not raw.has("from") or not raw.has("to") or (not online and restored):
		return
	var start := float(raw.get("startAt",maxf(clock,deadline))) if online else (_last_start if bool(raw.get("parallel",false)) and not pending.is_empty() else maxf(clock,deadline))
	if online and (not raw.has("startAt") or start+length<=clock):
		return
	_last_start=start
	var entry := raw.duplicate()
	entry.start=start
	entry.end=start+length
	entry.batch=_batch
	entry.origin=Slots.code(entry.from)
	entry.dest=Slots.code(entry.to)
	entry.source=before.locate(entry.from)
	entry.target=after.locate(entry.to)
	# A move between two intermediate zones can be absent from both snapshots.
	# Reuse the preceding end pose for that exact zone + physical slot.
	for i in range(pending.size()-1,-1,-1):
		var earlier := pending[i]
		if earlier.kind in MOVES and earlier.dest==entry.origin and entry.from.zone not in ["deck","hand"]:
			entry.source=earlier.target
			break
	if entry.kind=="damage" and not entry.has("first"):
		entry.first=_last_kind!="damage" or _last_owner!=int(entry.to.owner)
	_last_kind=entry.kind
	_last_owner=int(entry.to.owner)
	var card: Dictionary=entry.get("card",{})
	var public_erosion_to_hand: bool = entry.from.zone=="erosion" and int(entry.from.index)<10 and entry.to.zone=="hand"
	if (entry.to.zone=="hand" and not public_erosion_to_hand) or entry.to.zone in ["deck","back"] or (entry.to.zone=="erosion" and int(entry.to.index)>=10):
		card={}
		entry.erase("card")
	var ref:=str(card.get("ref","")).left(9)
	var rarity:=str(card.get("rarity",""))
	entry.printing=ref+":"+rarity if ref.is_valid_int() and ref.length()==9 and not card.get("faceDown",false) else ""
	entry.score=Cue.score(entry)
	entry.silent_before=clock-start if online and (clock>start and (restored or clock-start>=145)) else -1.0
	entry.skip_reaction=restored and clock>start
	pending.append(entry)
	deadline=maxf(deadline,float(entry.end))

func offer(view: Dictionary, previous: Dictionary, before: RefCounted, after: RefCounted,
		controls: Dictionary, reduced: bool, restored: bool, defer_local := false) -> void:
	if not view.get("cinema") is Dictionary:
		reset()
		return
	var plan: Dictionary=view.cinema
	var remote := bool(view.get("online",false)) or view.has("remote") or int(plan.get("now",0))>0
	var identity := str([view.get("remote"),view.get("seat"),view.get("scenario"),view.get("watching")])
	if identity!=_stamp or online!=remote or (not remote and previous.is_empty()):
		reset()
		_stamp=identity
	elif restored:
		audio.silence()
	online=remote
	_unmask()
	_controlled=controls
	_batch+=1
	cut.reduced=reduced
	paused=defer_local and not online
	if online:
		clock=_online_time(plan,restored)
		deadline=maxf(deadline,float(plan.get("until",0)))
		if restored:
			for event in pending:
				event.silent_before=clock-event.start
				event.skip_reaction=clock>event.start
			if pending and current==int(pending.front().seq):
				_last_beat=maxf(_last_beat,clock-pending.front().start)
	_tick=Time.get_ticks_msec()
	var ordered: Array=plan.get("events",[]).duplicate()
	ordered.sort_custom(func(a: Dictionary,b: Dictionary):return int(a.seq)<int(b.seq))
	for raw in ordered:
		_enqueue(raw,before,after,restored or (online and previous.is_empty()))
	_settle(false)

func sync_time(plan: Dictionary) -> void:
	if active and online:
		clock=_online_time(plan,false)
		deadline=maxf(deadline,float(plan.get("until",0)))
		_tick=Time.get_ticks_msec()
		_settle(true)

func resume_local() -> void:
	if paused:
		paused=false
		_tick=Time.get_ticks_msec()
		_settle(true)

func _settle(notify: bool) -> void:
	var remaining: Array[Dictionary] = []
	for item in pending:
		if item.end>clock:
			remaining.append(item)
	pending=remaining
	# After a network spike the next action can be in hand while the last
	# cut-in is still playing. Skip only the already elapsed idle gap, never
	# the tail of the cut-in or the start of the following action.
	if online and pending and clock<pending.front().start and pending.front().start<=_latest_server_time:
		clock=pending.front().start
	var was_active:=active
	active=not pending.is_empty() or deadline>clock
	if not active:
		_unmask()
		_controlled.clear()
		_waiting.clear()
		_clear_extras()
		cut.clear()
		current=-1
		hide()
		set_process(false)
		if notify and was_active:
			finished.emit()
		return
	visible=not paused
	set_process(not paused)
	skip_button.visible=not online
	_mask()
	_sample()

func _sample() -> void:
	if paused or pending.is_empty() or pending.front().start>clock:
		_clear_extras()
		cut.clear()
		current=-1
		return
	var event := pending[0]
	if current!=int(event.seq):
		current=int(event.seq)
		_last_beat=event.silent_before
		cut.start(event)
		# A damage batch contains one move per card. Seeking into an existing
		# batch or sampling that move again must not restart the reaction.
		if event.kind == "damage" and event.get("first",false) and not event.skip_reaction:
			var dealt: bool = not bool(event.selfDamage) if event.has("selfDamage") else event.get("cause") == "battle"
			damaged.emit(int(event.to.owner),int(event.get("amount",1)),dealt)
		began.emit(current)
	var elapsed:=clock-float(event.start)
	audio.pulse(event,_last_beat,elapsed)
	_last_beat=elapsed
	cut.sample(elapsed)
	var active_extras := {}
	for i in range(1, pending.size()):
		var extra: Dictionary = pending[i]
		if float(extra.start)<=clock and float(extra.end)>clock:
			var extra_seq := int(extra.seq)
			active_extras[extra_seq]=true
			var extra_cut: Cut = _extra_cuts.get(extra_seq)
			if not is_instance_valid(extra_cut):
				extra_cut=Cut.new()
				extra_cut.reduced=cut.reduced
				add_child(extra_cut)
				move_child(extra_cut, cut.get_index()+1)
				extra_cut.start(extra)
				_extra_cuts[extra_seq]=extra_cut
				began.emit(extra_seq)
			extra_cut.sample(clock-float(extra.start))
	for seq_key in _extra_cuts.keys():
		if not active_extras.has(seq_key):
			var stale: Node = _extra_cuts[seq_key]
			_extra_cuts.erase(seq_key)
			if is_instance_valid(stale):
				stale.hide()
				stale.queue_free()

func _process(delta: float) -> void:
	if not active or paused:
		return
	advance(_now()-clock if online else delta*1000.0)

func advance(milliseconds: float) -> void:
	if not active or paused:
		return
	clock+=maxf(0,milliseconds)
	_tick=Time.get_ticks_msec()
	if clock>=deadline or pending.any(func(e):return clock>=float(e.end)):
		_settle(true)
	else:
		_sample()

func skip() -> void:
	if not active or online or paused or not pending:
		return
	audio.silence()
	_clear_extras()
	var batch:=int(pending.front().batch)
	while pending and int(pending.front().batch)==batch:
		clock=pending.pop_front().end
	_settle(true)

func _draw() -> void:
	for entry in _waiting.values():
		var texture := UI.art(entry.printing) if entry.printing else Slots.BACK
		if texture:
			var source: Dictionary=entry.source
			draw_set_transform(source.at,source.angle)
			draw_texture_rect(texture,Rect2(-source.size*.5,source.size),false)
			draw_set_transform(Vector2.ZERO)
