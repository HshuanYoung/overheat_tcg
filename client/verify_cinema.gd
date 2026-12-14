extends SceneTree

# Run against the same main.tscn and board used by the Windows and Android
# builds. This fixture lives outside res://. Its transport never opens a socket.
# godot --headless --path client/godot --script ../verify_cinema.gd
# Render: append -- --capture=<absolute directory> or -- --movie.
const Main := preload("res://main.tscn")
const TIMINGS := {"C":1200,"U":1400,"R":1600,"SR":1800,"UR":2000,"PR":2000,"SER":2200,"OHR":2400}
const PRINTS := {
	"C":["101000106","普尔氏·侠客大熊猫"],"U":["101000105","宫廷信鸽"],
	"R":["101000159","白魔术少女「库丽丝塔」"],"SR":["102050090","第二王女「赛利亚」"],
	"UR":["101060059","四方剑仙【南宫】"],"PR":["102050085","追击部队"],
	"SER":["101100342","虔诚少女「柯莉尔」"],"OHR":["102050090","第二王女「赛利亚」"]
}
const NAMES := {
	"101100096":"女神的微笑「柯莉尔」","101140098":"天翼的审判官「丝梅特」",
	"102050090":"第二王女「赛利亚」","103000082":"孤寂天涯「萨拉拉」",
	"104010124":"歌月丽人武者 「风花」","105110115":"阿卡迪亚圣女「真理」"
}

class Offline extends "res://site_session.gd":
	var queued: Array = []
	func api(_path: String,_data: Variant=null,_verb:="") -> Dictionary:
		return {}
	func send(kind: String,_data: Variant={}) -> bool:
		queued.append(kind)
		return true

class Codec extends RefCounted:
	func encode_code(_deck: PackedStringArray) -> String:
		return ""

var app
var board
var cinema
var failures := 0
var checks := 0
var shots := ""
var movie := false
var starts: Array = []
var cues: Array = []
var commands: Array = []
var _seq := 0

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, what: String) -> void:
	checks+=1
	if not ok:
		failures+=1
		printerr("FAIL ",what)

func _shot(label: String) -> void:
	if not shots:
		return
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(label+".png"))==OK,"shot "+label)

func _click(p: Vector2) -> void:
	for down in [true,false]:
		var event:=InputEventMouseButton.new()
		event.button_index=MOUSE_BUTTON_LEFT
		event.button_mask=MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed=down
		event.position=root.get_final_transform()*p
		event.global_position=event.position
		root.push_input(event,false)
		await process_frame

func _card(id: int, owner: int, zone: String, slot: int, base:="102050090", rarity:="SR") -> Dictionary:
	return {"id":id,"cardId":id,"owner":owner,"name":NAMES.get(base,"骑士的誓言"),"ref":base,
		"slot":slot,"uniqueId":base+":"+rarity,"rarity":rarity,"type":"UNIT","color":"YELLOW",
		"cost":3,"zone":zone,"exhausted":false,"feijing":false,"damage":2,"power":3000,"godMark":true,"desc":""}

func _side(who: int) -> Dictionary:
	return {"hand":[],"units":[],"items":[],"front":[],"grave":[],"exile":[],"play":[],"uid":str(who),
		"timeRemaining":90000,"deck_count":40,"goddess":false,"hand_count":4,"back_count":1}

func _view() -> Dictionary:
	var a:=_side(0)
	var b:=_side(1)
	a.hand=[_card(1,0,"hand",0,"101100096"),_card(2,0,"hand",1),_card(3,0,"hand",2,"105110115"),_card(4,0,"hand",3)]
	a.units=[_card(7,0,"unit",0,"101100096"),_card(8,0,"unit",4,"105110115")]
	b.units=[_card(9,1,"unit",1,"105110115"),_card(10,1,"unit",4)]
	b.units[0].exhausted=true
	return {"scenario":"full","turn":2,"revision":1,"step":"main","active":0,"phase":"主要阶段",
		"strategy":"AUTO","timerOwner":0,"players":[a,b],"options":[],"buttons":[{"id":1012,"label":"进入战斗","kind":"battle"}],
		"min":1,"max":1,"error":"","events":[],"chain":[],"resolutions":[],"pending":null,"done":false,
		"attackers":[],"defender":-1,"cinema":{"events":[],"until":0,"now":0}}

func _p(zone: String, index:=0, owner:=0) -> Dictionary:
	return {"owner":owner,"zone":zone,"index":index}

func _ev(kind: String, ms: int, source: Dictionary, target: Dictionary, base:="102050090", rarity:="SR") -> Dictionary:
	_seq+=1
	var e:={"seq":_seq,"kind":kind,"ms":ms,"from":source,"to":target}
	if base:
		e.card={"ref":base,"name":NAMES.get(base,"骑士的誓言"),"rarity":rarity}
	if kind=="play":
		e.holdMs=ms-600
	return e

func _show(list: Array, view: Dictionary={}) -> Dictionary:
	if not view:
		view=_view()
	view.revision=_seq+2
	view.cinema.events=list
	app._present(view)
	cinema.set_process(false)
	return view

func _rarities() -> void:
	for rarity in TIMINGS:
		var hold:=int(TIMINGS[rarity])
		var e:=_ev("play",600+hold,_p("hand",1),_p("play"),PRINTS[rarity][0],rarity)
		e.card.name=PRINTS[rarity][1]
		_show([e])
		_check(cinema.active and cinema.current==e.seq and cinema.cut.rarity==rarity,"actual printing "+rarity)
		cinema.advance(299)
		_check(not cinema.cut.stable,"flying "+rarity)
		cinema.advance(1)
		_check(cinema.cut.stable,"starts at 300 "+rarity)
		cinema.advance(hold*.5)
		await _shot("play-"+rarity)
		cinema.advance(hold*.5-.5)
		_check(cinema.cut.stable,"hold "+rarity)
		cinema.advance(.5)
		_check(not cinema.cut.stable,"depart "+rarity)
		cinema.advance(300)
		_check(not cinema.active,"lands "+rarity)

func _opening() -> void:
	var hand:=_view()
	hand.step="mulligan"
	hand.phaseKey="MULLIGAN"
	hand.min=0
	hand.max=4
	hand.buttons=[]
	hand.options=hand.players[0].hand.duplicate(true)
	_show([],hand)
	board.opening.skip()
	var dealt:=_view()
	dealt.mulliganHand=hand.players[0].hand
	dealt.players[0].mulliganDone=true
	dealt.players[0].hand.append(_card(51,0,"hand",4))
	_show([_ev("draw",400,_p("deck"),_p("hand",4),"")],dealt)
	_check(cinema.paused and board.opening.cards.size()==4,"mulligan precedes first draw")
	board.opening.skip()
	_check(not cinema.paused and cinema.active and cinema.cut.texture==cinema.Slots.BACK,"draw follows reveal without reading live hand")
	cinema.skip()

func _batch() -> void:
	var batch:=[]
	var expected:=[]
	var view:=_view()
	for i in 3:
		batch.append(_ev("pay",500,_p("deck"),_p("erosion",i)))
		view.players[0].front.append(_card(30+i,0,"erosion",i))
	batch.append(_ev("play",3000,_p("hand",1),_p("play"),"102050090","OHR"))
	batch.append(_ev("enter",800,_p("play"),_p("unit",2),"102050090","OHR"))
	view.players[0].units.append(_card(33,0,"unit",2,"102050090","OHR"))
	for i in 9:
		batch.append(_ev("move",400,_p("unit",2 if i%2==0 else 3),_p("unit",3 if i%2==0 else 2)))
	for e in batch:
		expected.append(e.seq)
	starts.clear()
	var partial:=view.duplicate(true)
	partial.players[0].units.pop_back()
	_show(batch.slice(0,4),partial)
	cinema.advance(227)
	await _shot("payment")
	_check(board._visible_cards()[30].modulate.a==0 and board._visible_cards()[32].modulate.a==0,"future payment tiles are hidden")
	_show(batch,view.duplicate(true))
	_show(batch,view.duplicate(true))
	board.update_timers(view)
	_check(cinema.pending.size()==14 and starts==[expected[0]] and cinema.cut.elapsed==227,"two new snapshots and timer do not truncate")
	cinema.advance(273)
	_check(board._visible_cards()[30].modulate.a==1 and board._visible_cards()[31].modulate.a==0,"one at a time")
	for i in [500,500,3000,800]:
		cinema.advance(i)
	for i in 9:
		cinema.advance(400)
	_check(starts==expected and not cinema.active,"14 actions, 8.9s uninterrupted")
	_check(board._visible_cards()[33].modulate.a==1,"all masks cleared")
	_show(batch,view.duplicate(true))
	_check(not cinema.active,"duplicate batch ignored")

func _local_choice() -> void:
	var v:=_view()
	v.step="query"
	v.queryType="SELECT_CARD"
	v.callbackKey="DECLARE_EFFECT_TARGETS"
	v.action="选择目标"
	v.prompt="选一个单位"
	v.buttons=[]
	v.options=[v.players[0].units[0].merged({"zone":"query","kind":"query"},true)]
	_show([_ev("pay",500,_p("deck"),_p("erosion")), _ev("pay",500,_p("deck"),_p("erosion",1))],v)
	cinema.advance(159)
	_check(not board.choices.visible and cinema.skip_button.visible,"query not available early")
	await process_frame
	await _click(cinema.skip_button.get_global_rect().get_center())
	_check(not cinema.active and board.choices.visible and not commands,"local skip preserves query and consumes click")
	_check(cinema.audio.voices.all(func(sound):return not sound.playing),"skip silences tails")
	_show([_ev("damage",500,_p("deck"),_p("erosion",10),"")])
	_check(cinema.active and not cinema.cut.public_face and not cinema.cut.title and not cinema.cut.rarity,"next batch plays, hidden face stays hidden")
	cinema.advance(282)
	await _shot("hidden-damage")
	cinema.skip()

func _response() -> void:
	var v:=_view()
	v.step="counter"
	v.timing="对抗时点"
	v.buttons=[{"id":1007,"label":"放弃对抗","kind":"pass"}]
	v.players[0].hand.remove_at(1)
	v.players[0].hand_count=3
	var source:=_card(2,0,"play",0)
	source.chainOrders=[1]
	v.players[0].play=[source]
	v.chain=[source.merged({"zone":"stack","order":1,"kind":"PLAY","sourceZone":"play"},true)]
	v.cinema.waiting=_p("waiting")
	var intro:=_ev("play",2400,_p("hand",1),_p("waiting"))
	_show([intro],v)
	var tiles:Array=board.pieces.filter(func(t):return t.has_meta("response"))
	_check(tiles.size()==1 and board.chain_fx.tiles.is_empty(),"one waiting card, no duplicate rail row")
	if tiles.is_empty():
		return
	var at:Vector2=tiles[0].get_global_rect().get_center()
	_check(cinema.pending[0].target.at==at and tiles[0].modulate.a==0,"play arrives at the hidden rail anchor")
	cinema.advance(2401)
	_check(not cinema.active and tiles[0].modulate.a==1 and at.x>1300,"small rail card released for interaction")
	await _shot("response-waiting")
	var n:=cues.size()
	app._resync=true
	_show([],v.duplicate(true))
	_check(not cinema.active and cues.size()==n and board.pieces.filter(func(t):return t.has_meta("response")).size()==1,"waiting survives queue expiry and restore without sound")
	_check(board.inspect_at(at) and app.panels.visible,"right click waiting card inspects actual PLAY")
	app._back()
	_check(not app.panels.visible and not commands,"closing inspection never plays a card")
	var waiting_choice:=v.duplicate(true)
	waiting_choice.step="query"
	waiting_choice.queryType="SELECT_CARD"
	waiting_choice.callbackKey="DECLARE_EFFECT_TARGETS"
	waiting_choice.action="选择目标"
	waiting_choice.buttons=[]
	waiting_choice.options=[source.merged({"zone":"query","kind":"query","id":227},true)]
	_show([],waiting_choice)
	_check(board.pieces.any(func(t):return t.has_meta("response") and t.legal),"waiting slot uses original cardId for legal targeting")
	board.command.disconnect(app._submit)
	await process_frame
	await _click(at)
	board.command.connect(app._submit)
	_check(commands==[[227]],"single tap on waiting card submits exactly its authorized option")
	commands.clear()
	var direct:=_view()
	direct.players[0].units.append(_card(2,0,"unit",2))
	direct.players[0].hand.remove_at(1)
	direct.resolutions=[{"id":11,"order":1,"owner":0,"card":source,"result":"resolved"}]
	_show([_ev("enter",800,_p("waiting"),_p("unit",2))],direct)
	_check(cinema.pending[0].source.at==at and board.chain_fx.pending.is_empty(),"manual pass flies straight from rail without replay of the card")
	cinema.advance(800)
	var challenged:=v.duplicate(true)
	challenged.cinema.erase("waiting")
	challenged.chain.append(_card(9,1,"stack",1).merged({"order":2,"kind":"EFFECT","sourceZone":"unit"}))
	_show([],v)
	var promote:=_ev("move",400,_p("waiting"),_p("play"))
	_show([promote],challenged)
	_check(cinema.pending[0].source.at==at and cinema.pending[0].target.at.x<300 and board.chain_fx.tiles.size()==2,"a real link moves the card once and restores both ordered links")
	cinema.advance(401)
	_show([promote],challenged.duplicate(true))
	_check(not cinema.active and starts.count(promote.seq)==1,"promotion is not replayed on duplicate packet")
	await _shot("response-challenge")
	var flight:=_ev("play",2400,_p("hand",1),_p("center"))
	_show([flight,_ev("enter",800,_p("center"),_p("unit",2))],direct)
	_check(cinema.pending[0].target.at.x==800 and cinema.pending[1].source==cinema.pending[0].target,"auto pass stays centered and goes straight to slot")
	cinema.advance(2640)
	await _shot("response-direct")
	cinema.advance(560)

func _ohr() -> void:
	for base in NAMES:
		for route in ["center","waiting","play"]:
			var play:=_ev("play",3000,_p("hand",1),_p(route),base,"OHR")
			var enter:=_ev("enter",800,_p(route),_p("unit",2),base,"OHR")
			var v:=_view()
			v.players[0].hand.pop_at(1)
			v.players[0].hand_count=3
			v.players[0].units.append(_card(44,0,"unit",2,base,"OHR"))
			starts.clear()
			_show([play,enter],v)
			if base!="104010124":
				_check(not cinema.cut.film.stream,"only Fenghua has a cutscene "+base)
			_check(cinema.pending[0].score==[[0,"play"]] and cinema.pending[1].score==[[640,"land"]],"play and land audio only "+base)
			cinema.advance(1500)
			_check(cinema.cut.stable and cinema.cut.field.visible and cinema.cut.ohr and cinema.cut.title==NAMES[base],"single named rainbow play "+base)
			_check(not cinema.cut.film.stream,"jumping to the middle keeps the card "+base)
			for bounds in [Vector2(135,191),Vector2(192,300),Vector2(1440,616)]:
				var fitted:Vector2=cinema.cut.fit_art(bounds)
				_check(is_equal_approx(fitted.aspect(),cinema.cut.texture.get_size().aspect()) and fitted.x<=bounds.x+.01 and fitted.y<=bounds.y+.01,"OHR natural ratio "+base)
			if route=="center":
				await _shot("named-"+base)
			cinema.advance(1500)
			_check(cinema.current==enter.seq and not cinema.cut.field.visible and not cinema.cut.stable,"no second spotlight "+base)
			cinema.advance(400)
			if route=="center":
				await _shot("land-"+base)
			cinema.advance(240)
			cinema.advance(160)
			_check(starts==[play.seq,enter.seq],"one display and one landing "+base)
			_check(not cinema.active and board._visible_cards()[44].modulate.a==1,"OHR lands "+base)
	var prior:=_ev("enter",3000,_p("play"),_p("unit",2),"102050090","OHR")
	prior.first=true
	_show([prior])
	cinema.advance(1500)
	_check(not cinema.cut.field.visible and cinema.pending[0].score==[[2400,"land"]],"old first flag cannot replay a portrait or its audio")
	cinema.skip()
	var normal:=_ev("enter",800,_p("play"),_p("unit",2),"102050090","SR")
	normal.first=true
	_show([normal])
	_check(not cinema.cut.field.visible and not cinema.cut.ohr,"a substituted SR uses a normal landing")
	cinema.skip()

func _fenghua() -> void:
	var cut=cinema.cut
	var film: VideoStreamPlayer=cut.film
	var play:=func(): return _ev("play",3000,_p("hand",1),_p("center"),"104010124","OHR")
	var enter:=_ev("enter",800,_p("center"),_p("unit",2),"104010124","OHR")
	_show([enter])
	_check(not film.stream,"direct landing never starts the cutscene")
	cinema.skip()
	_show([_ev("play",2400,_p("hand",1),_p("center"),"104010124","SR")])
	_check(not film.stream,"ordinary Fenghua stays 2D")
	cinema.skip()
	app.quiet=true
	_show([play.call()])
	cinema.advance(300)
	_check(not film.stream and cut.stable,"reduced motion retains the illustrated hold")
	cinema.skip()
	app.quiet=false
	_show([play.call()])
	_check(not film.is_playing() and cut.film_alpha==0,"normal incoming flight")
	cinema.advance(300)
	if not ResourceLoader.exists(cut.FENGHUA_FILM):
		_check(not film.stream and cut.stable and cut.texture,"missing video retains the portrait")
		cinema.skip()
		return
	_check(film.is_playing() and cut.film_alpha==0,"start at 300 ms")
	cinema.advance(70)
	_check(is_equal_approx(cut.film_alpha,.5),"140 ms fade in")
	var limit:=Time.get_ticks_msec()+3500
	while film.is_playing() and film.stream_position<1.2 and Time.get_ticks_msec()<limit:
		await process_frame
	cinema.advance(1130)
	_check(cut.film_alpha==1 and film.get_video_texture() and cut.title==NAMES["104010124"],"opaque video with name")
	await _shot("fenghua-film")
	while film.is_playing() and film.stream_position<2.28 and Time.get_ticks_msec()<limit:
		await process_frame
	cinema.advance(1100)
	_check(is_equal_approx(cut.film_alpha,.5),"200 ms fade out")
	cinema.advance(100)
	_check(not film.stream and cut.film_alpha==0 and not cut.stable,"outgoing flight at 2700 ms")
	cinema.advance(300)
	_check(not cinema.active,"video adds no time")
	_show([play.call()])
	cinema.advance(300)
	cinema.skip()
	_check(not film.stream and not cinema.active,"local skip stops decoding")
	_show([play.call()])
	cinema.advance(300)
	cut.notification(NOTIFICATION_APPLICATION_PAUSED)
	cinema.advance(100)
	_check(not film.stream and cut.stable,"resume without replaying the movie")
	cinema.skip()
	_show([play.call()])
	cinema.advance(300)
	cinema.advance(1000)
	_check(not film.stream and cut.stable,"out-of-sync decoder falls back to 2D")
	cinema.skip()

func _combat() -> void:
	var v:=_view()
	v.attackers=[7,8]
	v.defender=9
	var attack:=_ev("attack",600,_p("unit",0),_p("player",0,1))
	var defence:=_ev("defend",600,_p("unit",1,1),_p("unit",0))
	_show([attack,defence],v)
	cinema.advance(296)
	await _shot("attack")
	cinema.advance(604)
	await _shot("defend")
	cinema.advance(300)
	_check(board.lanes.routes.size()==2 and board._visible_cards()[9].role=="防守","alliance markers survive the declaration")
	await _shot("alliance")
	for cause in ["battle","effect"]:
		var destroyed:=_ev("destroy",800 if cause=="battle" else 900,_p("unit"),_p("grave"))
		destroyed.cause=cause
		v=_view()
		v.players[0].units.pop_front()
		v.players[0].grave=[_card(7,0,"grave",0)]
		_show([destroyed],v)
		cinema.advance(80)
		cinema.advance(80)
		cinema.advance(95)
		await _shot("destroy-"+cause)
		cinema.advance(900)
	_check(not board.lanes.routes and not board._visible_cards()[8].role,"removal clears old combat marks")
	var count:=cues.size()
	_show([_ev("move",400,_p("unit"),_p("grave"))])
	cinema.advance(160)
	cinema.advance(240)
	_check(cues.size()==count,"ordinary move does not trigger a destruction cue")
	_check(cues.any(func(pair):return pair[1]=="shatter") and cues.any(func(pair):return pair[1]=="dissolve"),"distinct confirmed destruction audio")
	cinema.audio.muted=true
	_show([_ev("play",2400,_p("hand"),_p("play"))])
	_check(cues.size()==count,"mute prevents sound")
	cinema.audio.muted=false
	cinema.skip()

func _online() -> void:
	app.game_id="match_fixture"
	app.net.online=true
	app.net.user={"username":"fixture"}
	app.quiet=true
	var v:=_view()
	v.revision=1001
	var e:=_ev("play",3000,_p("hand",1),_p("center"),"102050090","OHR")
	var start:=1930000000000
	e.startAt=start
	v.cinema={"events":[e],"now":start,"until":start+3000}
	app._present(v)
	cinema.set_process(false)
	cinema.advance(800)
	app._back()
	app._page("motion")
	board.stop_motion()
	cinema.skip()
	board._direct(1012)
	app._submit([1012])
	_check(cinema.online and not cinema.skip_button.visible and cinema.active and not app.panels.visible and app.quiet,"no online bypass via menu, reduced, skip or back")
	_check(not commands and not app.net.queued,"no early commands")
	# A second update arriving with lower latency must not drop a 500 ms flip.
	v.cinema.now=start+1550
	app._present(v)
	cinema.set_process(false)
	_check(cinema.active and cinema.cut.elapsed>=800 and cinema.cut.elapsed<1000,"contiguous socket snapshots do not skip 750 ms")
	var now:=Time.get_ticks_msec()
	board.timer_start=now-5500
	board._clocks()
	_check(board.timer_labels[0].text=="Ⅱ 01:30" and board.timer_labels[1].text=="Ⅱ 01:30","both timer displays held")
	var n:=cues.size()
	app._resync=true
	v.cinema.now=start+2000
	app._present(v)
	cinema.set_process(false)
	_check(cinema.active and cinema.deadline-cinema.clock<=1000 and cinema.deadline-cinema.clock>920 and cues.size()==n,"resume final second only")
	cinema.advance(392)
	cinema.advance(20)
	cinema.advance(610)
	_check(not cinema.active and board.actions.visible and not app.net.queued,"release after deadline")
	v.cinema.now=start+3100
	app._resync=true
	app._present(v)
	_check(not cinema.active and cues.size()<=n+1,"expired batch never repeats")
	v.revision+=1
	app.quiet=false
	e=_ev("play",3000,_p("hand",1),_p("center"),"104010124","OHR")
	e.startAt=start+5000
	v.cinema={"events":[e],"now":start+7000,"until":start+8000}
	app._resync=true
	n=cues.size()
	app._present(v)
	cinema.set_process(false)
	_check(cues.size()==n and cinema.cut.elapsed==2000,"new device joins 2s into next original cue")
	_check(not cinema.cut.film.stream and cinema.cut.stable,"restored device shows only the illustrated hold")
	v.cinema.now=start+8000
	app._present(v)
	_check(cinema.active and cinema.current==int(e.seq),"same revision cannot cut the remaining second")
	var follow:=_ev("attack",600,_p("unit",3),_p("player",0,1),"101100096","OHR")
	v=v.duplicate(true)
	follow.startAt=start+9400
	v.revision+=1
	v.cinema={"events":[follow],"now":start+9405,"until":start+10000}
	app._present(v)
	cinema.set_process(false)
	_check(cinema.current==int(e.seq) and cinema.cut.elapsed<2300,"late next action preserves the named play")
	cinema.advance(1010)
	_check(cinema.current==int(follow.seq) and cinema.cut.elapsed<50,"skip only the expired gap before attack")
	cinema.advance(610)
	_check(not cinema.active and board.actions.visible and board.timer_labels[0].text=="01:30","complete both batches before releasing controls")

func _erosion_hand_and_grave() -> void:
	app.game_id=""
	app.quiet=false
	var v:=_view()
	v.players[0].front=[_card(61,0,"erosion",0,"101100096"),_card(62,0,"erosion",1,"102050090"),_card(63,0,"erosion",2,"103000082")]
	var to_hand:=_ev("move",400,_p("erosion",1),_p("hand",4),"102050090","SR")
	var to_grave1:=_ev("move",400,_p("erosion",0),_p("grave",0),"101100096","SR")
	var to_grave2:=_ev("move",400,_p("erosion",2),_p("grave",1),"103000082","SR")
	to_grave2.parallel=true
	var to_back:=_ev("move",400,_p("deck"),_p("erosion",10),"")
	_show([to_hand,to_grave1,to_grave2,to_back],v)
	cinema.advance(120)
	_check(cinema.current==to_hand.seq and cinema.cut.public_face and cinema.cut.texture!=cinema.Slots.BACK,"erosion to hand reveals card face")
	cinema.advance(300)
	_check(cinema.current==to_grave1.seq and cinema._extra_cuts.has(int(to_grave2.seq)),"parallel grave moves play simultaneously")
	cinema.advance(420)
	_check(cinema.current==to_back.seq and not cinema.cut.public_face and cinema._extra_cuts.is_empty(),"deck to back follows simultaneously settled grave cards")
	cinema.skip()

func _demo() -> void:
	for rarity in TIMINGS:
		var e:=_ev("play",600+int(TIMINGS[rarity]),_p("hand",1),_p("play"),PRINTS[rarity][0],rarity)
		e.card.name=PRINTS[rarity][1]
		var sample:=_view()
		sample.players[0].hand.pop_at(1)
		sample.players[0].hand_count=3
		sample.players[0].play=[_card(2,0,"play",0,PRINTS[rarity][0],rarity)]
		_show([e],sample)
		cinema.set_process(true)
		await cinema.finished
	for base in NAMES:
		var v:=_view()
		v.players[0].units.append(_card(44,0,"unit",2,base,"OHR"))
		_show([_ev("play",3000,_p("hand",1),_p("center"),base,"OHR"),
			_ev("enter",800,_p("center"),_p("unit",2),base,"OHR")],v)
		cinema.set_process(true)
		await cinema.finished
	var list:=[]
	for i in 3:
		list.append(_ev("pay",500,_p("deck"),_p("erosion",i)))
	list.append(_ev("attack",600,_p("unit"),_p("player",0,1)))
	list.append(_ev("defend",600,_p("unit",1,1),_p("unit")))
	list.append(_ev("destroy",800,_p("unit",1,1),_p("grave",0,1)).merged({"cause":"battle"}))
	list.append(_ev("destroy",900,_p("unit"),_p("grave")).merged({"cause":"effect"}))
	list.append(_ev("damage",500,_p("deck"),_p("erosion",10),""))
	_show(list)
	cinema.set_process(true)
	await cinema.finished
	await create_timer(.6).timeout

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="):
			shots=arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
		movie=movie or arg=="--movie"
	app=Main.instantiate()
	app.net.free()
	app.net=Offline.new()
	root.add_child(app)
	app.net.authenticated=true
	app.full.engine=Codec.new()
	app.full.current={"deck":[]}
	board=app.board
	cinema=board.cinema
	cinema.began.connect(func(seq):starts.append(seq))
	cinema.audio.triggered.connect(func(seq,name_key):cues.append([seq,name_key]))
	board.command.connect(func(ids):commands.append(ids))
	await process_frame
	_check(cinema.audio.streams.size()==8 and not cinema.audio.streams.has("ohr"),"only the eight active cues are loaded")
	_show([])
	await process_frame
	if movie:
		await _demo()
	else:
		_opening()
		await _rarities()
		await _batch()
		await _local_choice()
		await _response()
		await _ohr()
		await _fenghua()
		await _combat()
		await _online()
		_erosion_hand_and_grave()
	_check(not commands,"no animation issues gameplay commands")
	print("CINEMA audio=",cues.size())
	print("CINEMA checks=",checks," failures=",failures)
	# The headless mixer runs on its own clock. Drain outstanding WAV stop
	# commands even when the simulation advanced several seconds in one frame.
	cinema.reset()
	app.queue_free()
	await create_timer(.22).timeout
	quit(1 if failures else 0)
