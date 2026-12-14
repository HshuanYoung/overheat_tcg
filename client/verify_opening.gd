extends SceneTree

# godot --headless --path client/godot --script ../verify_opening.gd
# Add -- --capture=<directory> on a rendered run. No network, saves or login.
const UI := preload("res://duel_theme.gd")
const Opening := preload("res://duel_opening.gd")
const Chain := preload("res://duel_chain.gd")
const Changes := preload("res://duel_changes.gd")
var opening := Opening.new()
var chain := Chain.new()
var selected: Array[int] = []
var sent: Array = []
var inspected: Array[int] = []
var failures := 0
var shots := ""

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		printerr("FAIL ",what)

func _card(id: int, ref: String, title: String, owner := 0) -> Dictionary:
	return {"id":id,"cardId":id,"ref":ref.left(9),"uniqueId":ref,"name":title,"type":"UNIT","owner":owner,"zone":"hand","slot":id-1}

func _capture(label: String) -> void:
	if shots.is_empty():
		return
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(label+".png"))==OK,"capture "+label)

func _press(point: Vector2, pressed: bool) -> void:
	var event := InputEventMouseButton.new()
	event.button_index = MOUSE_BUTTON_LEFT
	event.pressed = pressed
	event.position = root.get_final_transform()*point
	event.global_position = event.position
	event.button_mask = MOUSE_BUTTON_MASK_LEFT if pressed else 0
	root.push_input(event,false)
	await process_frame

func _click(button: Button) -> void:
	var at := button.get_global_rect().get_center()
	await _press(at,true)
	await _press(at,false)

func _inspected(card: Dictionary) -> void:
	inspected.append(int(card.get("cardId",-1)))

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--back="):
			UI.use_back(arg.trim_prefix("--back="))
		if arg.begins_with("--capture="):
			shots = arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
	UI.fonts()
	root.add_child(chain)
	root.add_child(opening)
	chain.inspect.connect(_inspected)
	opening.inspect.connect(_inspected)
	opening.command.connect(func(ids: Array):sent.append(ids))
	var order := {"scenario":"full","step":"order","phaseKey":"FIRST_PLAYER_CHOICE","active":0,"revision":1,
		"players":[{"hand":[],"mulliganDone":false},{"hand":[],"mulliganDone":false}],
		"buttons":[{"id":3101,"kind":"first","label":"先手"},{"id":3102,"kind":"second","label":"后手"}]}
	_check(opening.open(order,{},selected,false),"choose first")
	await process_frame
	_check(opening.phase=="order" and opening.buttons.size()==2 and opening.cards.is_empty(),"hand hidden until order is known")
	await _capture("opening-order")
	await _click(opening.buttons[1])
	opening.buttons[0].pressed.emit()
	_check(sent==[[3102]],"order uses supplied id once")
	var hand := [_card(1,"101100096:SR","女神的微笑「柯莉尔」"),_card(2,"102050090:SR","第二王女「赛利亚」"),
		_card(3,"105110115:OHR","阿卡迪亚圣女「真理」"),_card(4,"102050090:SR","第二王女「赛利亚」")]
	var swapping := order.duplicate(true)
	swapping.step="mulligan"
	swapping.phaseKey="MULLIGAN"
	swapping.active=1
	swapping.revision=2
	swapping.players[0].hand=hand.duplicate(true)
	swapping.buttons=[]
	swapping.min=0
	swapping.max=4
	swapping.options=[]
	for card in hand:
		swapping.options.append(card.merged({"id":10000+card.id,"kind":"swap"},true))
	_check(opening.open(swapping,order,selected,false),"mulligan active")
	opening.set_process(false)
	_check(opening.duration>0 and opening.tiles.size()==4,"four staggered opening cards")
	opening._process(.52)
	await _capture("opening-deal")
	opening.skip()
	_check(opening.primary.text=="保留初始手牌","zero selection label")
	await _click(opening.tiles[1])
	await _click(opening.tiles[3])
	_check(selected==[10002,10004] and opening.primary.text=="重抽 2 张","mark physical copies independently")
	_check(opening.inspect_at(opening.tiles[3].get_global_rect().get_center()) and inspected==[4],"inspect without selecting")
	_check(not opening.inspect_at(Vector2(33,35)),"opening blank")
	await _capture("opening-mulligan")
	_check(opening.back() and selected.is_empty() and not opening.back(),"cancel choices before menu")
	var point := opening.tiles[3].get_global_rect().get_center()
	await _press(point,true)
	opening.inspect_at(point)
	await _press(point,false)
	_check(inspected==[4,4] and selected.is_empty(),"long press never toggles selection")
	await _press(point,true)
	var drag := InputEventMouseMotion.new()
	drag.position=root.get_final_transform()*(point+Vector2(60,0))
	drag.global_position=drag.position
	drag.button_mask=MOUSE_BUTTON_MASK_LEFT
	root.push_input(drag,false)
	await _press(point+Vector2(60,0),false)
	_check(selected.is_empty(),"drag ignored even inside the same tile")
	await _click(opening.tiles[3])
	await _click(opening.primary)
	_check(sent==[[3102],[10004]],"submit selected commands exactly once")
	selected.clear()
	var result := swapping.duplicate(true)
	result.step="main"
	result.phaseKey="MAIN"
	result.revision=3
	result.players[0].mulliganDone=true
	result.mulliganHand=hand.slice(0,3)+[_card(17,"101140152:SR","未来先读「莉薇安」")]
	result.players[0].hand=result.mulliganHand+[_card(18,"103000334:UR","第五张")]
	_check(opening.open(result,swapping,selected,false),"show final hand")
	opening.set_process(false)
	_check(opening.phase=="reveal" and opening.cards.size()==4 and opening.cards[-1].id==17,"exclude later draw")
	opening._process(1.15)
	await _capture("opening-reveal")
	_check(opening.open(result,result,selected,false) and opening.elapsed>1.1,"duplicate view does not restart reveal")
	opening._process(2.0)
	_check(not opening.is_active(),"reveal ends")
	_check(not opening.open(result,{},selected,false,true),"reconnect must not replay")
	_check(opening.open(swapping,{},selected,true,true) and opening.duration==0,"restored mulligan static")
	await _click(opening.primary)
	_check(sent[-1]==[],"keep initial hand")
	_check(not opening.open(result,swapping,selected,true),"reduced motion result not blocking")
	var waiting := result.duplicate(true)
	waiting.step="waiting"
	waiting.phaseKey="MULLIGAN"
	opening.open(swapping,{},selected,false)
	opening.open(waiting,swapping,selected,false)
	_check(opening.phase=="reveal","waiting receives snapshot")
	opening.skip()
	_check(opening.phase=="waiting" and opening.cards.size()==4,"skip keeps waiting state")
	_check(not opening.open(result,waiting,selected,false),"waiting to main does not replay")
	opening.open(waiting,{},selected,false,true)
	_check(opening.phase=="waiting" and opening.duration==0 and opening._replaced==-1,"restored waiting makes no claim about swapped count")
	opening.open(swapping,{},selected,false)
	opening.open(waiting,swapping,selected,false)
	opening.open(result,waiting,selected,false)
	_check(opening.phase=="reveal" and opening._caption.text=="调度后手牌","opponent finished during reveal")
	opening.skip()
	_check(not opening.is_active(),"no stale waiting after simultaneous confirmation")
	waiting.watching=true
	opening.open(waiting,{},selected,false,true)
	_check(not opening.cards and not opening.tiles,"spectators never see private hand")
	opening.reset()
	var rps := order.duplicate(true)
	rps.step="rps"
	rps.phaseKey="RPS"
	rps.buttons=[{"id":1010,"kind":"rock"},{"id":1011,"kind":"paper"},{"id":1012,"kind":"scissors"}]
	opening.open(rps,{},selected,false)
	await _click(opening.buttons[0])
	_check(sent[-1]==[1010],"RPS command")
	opening.reset()

	var old := result.duplicate(true)
	old.chain=[]
	for i in 8:
		var item: Dictionary = hand[i%4].duplicate()
		item.order=i+1
		item.cardId=901 if i in [2,7] else 101+i
		item.owner=1 if i in [1,4,6] else 0
		item.sourceZone="unit" if i in [2,7] else "grave"
		item.kind="EFFECT"
		old.chain.append(item)
	chain.push(old,{},false)
	await process_frame
	_check(chain.tiles.size()==8 and int(chain.tiles[0].get_meta("order"))==8,"latest at top")
	for i in chain.tiles.size():
		var source: Dictionary = old.chain[-1-i]
		var tile := chain.tiles[i]
		_check(tile.get_meta("order")==source.order and tile.get_meta("link").cardId==source.cardId,"physical card and link "+str(source.order))
	_check(chain.orders_for({"cardId":901})==[3,8] and chain.orders_for({"id":101})==[1],"instance orders")
	_check(chain.orders_for({"cardId":901,"faceDown":true}).is_empty(),"hidden instances do not leak")
	_check(chain.tiles[0].position.x>=1330 and chain.tiles[-1].get_rect().end.y<=767,"right rail bounds")
	await _click(chain.tiles[0])
	_check(inspected[-1]==901,"chain click opens latest card")
	_check(chain.inspect_at(chain.tiles[1].get_global_rect().get_center()) and inspected[-1]==107,"right click chain")
	await _capture("opening-stack")
	var deeper := old.duplicate(true)
	deeper.chain.append(old.chain[0].merged({"order":9},true))
	chain.push(deeper,old,false)
	_check(chain.tiles[0].get_meta("order")==9,"new top advances")
	chain._page(1)
	_check(chain.tiles.size()==1 and chain.tiles[0].get_meta("order")==1,"oldest still available")
	var next := old.duplicate(true)
	next.chain=old.chain.slice(0,5)
	chain.push(next,old,false)
	_check(chain.pending.size()==3 and chain.pending[0].order==8 and chain.pending[2].order==6,"implicit pops newest first")
	chain.skip()
	_check(chain.pending.is_empty() and chain.tiles.size()==5 and chain.visible,"skip keeps active links")
	next.resolutions=[]
	for number in [8,7,6]:
		next.resolutions.append({"order":number,"id":"r"+str(number),"result":"negated" if number==7 else "resolved",
			"card":old.chain[number-1],"owner":old.chain[number-1].owner})
	chain.push(next,old,false)
	chain.set_process(false)
	chain._process(.20)
	await _capture("opening-resolution")
	for n in [8,7,6]:
		_check(chain.pending[0].order==n,"resolves "+str(n))
		chain._process(.5)
	chain.push(next,next,false)
	_check(not chain.pending,"same batch not replayed")
	# The server sends cumulative batches. A newer frame can arrive before
	# the first effect's animation finishes or after one effect has popped.
	var part := old.duplicate(true)
	part.chain=old.chain.slice(0,7)
	part.resolutions=next.resolutions.slice(0,1)
	chain.push(old,{},false)
	chain.push(part,old,false)
	chain._process(.16)
	chain.push(next,part,false)
	_check(is_equal_approx(chain.elapsed,.16) and chain.pending.size()==3,"partial updates retain progress")
	chain._process(.32)
	var last := next.duplicate(true)
	last.chain=[]
	for n in [5,4,3,2,1]:
		last.resolutions.append({"order":n,"id":"r"+str(n),"result":"resolved","card":old.chain[n-1]})
	chain.push(last,next,false)
	_check(chain.tiles.is_empty() and chain.pending.size()==7,"last frame removes rail, keeps remaining effects")
	for n in [7,6,5,4,3,2,1]:
		var event: Dictionary = chain.pending.front()
		_check(event.order==n and event.card.cardId==old.chain[n-1].cardId and chain.ordinal==9-n,"last chain link "+str(n))
		chain._process(.44)
	_check(not chain.pending and not chain.visible,"completed chain leaves no markers")
	chain.reset()
	chain.push(last,next,false)
	_check(chain.pending.size()==5 and chain.pending.front().order==5,"new renderer seeds previous resolutions")
	chain.skip()
	chain.push(next,{},false,true)
	_check(not chain.pending and chain.tiles.size()==5,"resume active links only")
	chain.push(old,{},true)
	chain.push(next,old,true)
	_check(not chain.pending and chain.tiles.size()==5,"reduced shows chain without banners")
	var shifted := old.duplicate(true)
	old.players[0].units=[hand[0].merged({"slot":1},true),hand[1].merged({"slot":4},true)]
	old.players[0].hand=[]
	shifted.players[0].units=[hand[1].merged({"slot":4},true)]
	shifted.players[0].hand=[]
	shifted.revision=old.revision+1
	var moves := Changes.plan(old,shifted)
	_check(moves.size()==1 and moves[0].kind=="leave" and moves[0].source.index==1,"compact arrays keep physical slots")
	_check(sent==[[3102],[10004],[],[1010]],"no extra command during animation")
	print("PASS opening, hand reveal, reconnect and stack" if not failures else "FAIL "+str(failures))
	quit(1 if failures else 0)
