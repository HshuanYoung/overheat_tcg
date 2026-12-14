extends SceneTree

# Dedicated fixture. No login, network, save slots or other scenes.
const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Panels := preload("res://duel_panels.gd")
const Arena := preload("res://duel_arena.gd")
var board := Board.new()
var panels := Panels.new()
var sent: Array = []
var failures := 0
var shots := ""

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, detail: String) -> void:
	if not ok:
		failures += 1
		printerr("FAIL ",detail)

func _mouse(at: Vector2, down: bool) -> void:
	var e := InputEventMouseButton.new()
	e.position = root.get_final_transform() * at
	e.global_position = e.position
	e.button_index = MOUSE_BUTTON_LEFT
	e.pressed = down
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
	root.push_input(e,false)
	await process_frame

func _click(at: Vector2) -> void:
	await _mouse(at,true)
	await _mouse(at,false)

func _move(at: Vector2) -> void:
	var e := InputEventMouseMotion.new()
	e.position = root.get_final_transform()*at
	e.global_position = e.position
	root.push_input(e,false)
	await process_frame

func _capture(title: String) -> void:
	if not shots: return
	await RenderingServer.frame_post_draw
	var img := root.get_texture().get_image()
	_check(img.save_png(shots.path_join(title+".png"))==OK,"capture "+title)

func _card(number: int, ref: String, title: String, side := 0, zone := "hand") -> Dictionary:
	var story := ref.begins_with("2")
	return {"id":number,"cardId":number,"name":title,"ref":ref.left(9),"owner":side,"zone":zone,
		"uniqueId":ref,"rarity":ref.get_slice(":",1),"desc":"选择目标，确认支付。","color":"WHITE",
		"cost":2,"power":3000,"damage":2,"type":"STORY" if story else "UNIT","godMark":not story,
		"exhausted":false,"fresh":false,"feijing":false,"colorReq":{"WHITE":1}}

func _side() -> Dictionary:
	return {"hand":[],"units":[],"items":[],"front":[],"grave":[],"exile":[],"goddess":false,"deck_count":34,
		"hand_count":5,"back_count":3,"grave_count":0,"timeRemaining":143000}

func _view() -> Dictionary:
	var a := _side()
	var b := _side()
	a.hand = [_card(1,"101100096:SR","女神的微笑「柯莉尔」"),_card(2,"102050090:SR","第二王女「赛利亚」"),
		_card(3,"201000059:R","骑士的誓言"),_card(4,"105110115:SR","阿卡迪亚圣女「真理」"),_card(5,"102050145:SR","血焰督军「凯萨琳」")]
	a.units = [_card(7,"101140152:SR","未来先读「莉薇安」",0,"unit"),_card(8,"103000334:UR","白色异兽「奇美拉」",0,"unit")]
	b.units = [_card(11,"105110115:SR","阿卡迪亚圣女「真理」",1,"unit"),_card(12,"102050090:SR","第二王女「赛利亚」",1,"unit")]
	b.units[1].exhausted = true
	var options: Array = []
	for c in a.hand:
		options.append(c.merged({"kind":"play"}))
	options.append(a.units[0].merged({"kind":"activate"}))
	return {"scenario":"full","turn":3,"active":0,"revision":7,"step":"main","phase":"主要阶段","options":options,"buttons":[
		{"label":"进入战斗","id":1003,"kind":"battle"},{"label":"结束回合","id":1005,"kind":"end"}],
		"strategy":"ON","timerOwner":0,"remote":"2043","mode":"match","action":"确认操作","prompt":"选择要打出的牌或要发动的能力。",
		"players":[a,b],"min":1,"max":1,"error":"","events":["我方回合开始"],"pending":null,"done":false,
		"attackers":[],"defender":-1,"chain":[],"resolutions":[]}

func _spectator_checks() -> void:
	var v := _view()
	v.watching=true
	v.online=true
	v.mode="friend"
	v.step="waiting"
	v.options=[]
	v.buttons=[]
	v.players[0].hand=[]
	v.players[1].hand_count=2
	board.present(v,{},true)
	await process_frame
	_check(board.row_cards.size()==5 and not board.row_cards.any(func(c):return c!=null),"hidden lower hand keeps only its count")
	_check(not board.pieces.any(func(t):return t.card.zone=="hand"),"hidden hands have no interactive cards")
	board._direct_many([9999])
	_check(not sent and not board.primary,"no watcher commands")
	var revealed := v.duplicate(true)
	for side in 2:
		revealed.players[side].revealedHand=[_card(41+side,"101100096:SR","柯莉尔",side)]
	board.present(revealed,v,true)
	await process_frame
	_check(board.pieces.filter(func(t):return t.card.zone=="hand").size()==2,"one temporary reveal in each hand")
	var opened := revealed.duplicate(true)
	for side in 2:
		var hand: Array=opened.players[side].revealedHand.duplicate()
		for i in int(opened.players[side].hand_count)-1:
			hand.append(_card(50+i+side*8,"102050090:SR","赛利亚",side))
		opened.players[side].hand=hand
	board.present(opened,revealed,true)
	await process_frame
	_check(board.pieces.filter(func(t):return t.card.zone=="hand").size()==7,"full observer hands do not duplicate temporary reveals")
	await _capture("friend-open-hands")
	await _click(Vector2(752,20))
	_check(panels.page_kind=="inspect" and not sent,"top hand opens details only")
	panels.dismiss()
	board.present(v,opened,true)
	await process_frame
	_check(not board.pieces.any(func(t):return t.card.zone=="hand"),"hidden again after disclosure ends")
	panels.online_menu({"seat":2,"players":["A","B"]},"C",true,false)
	await process_frame
	var labels := panels.find_children("*","Button",true,false).map(func(b):return b.text)
	_check("离开观战" in labels and "认输" not in labels,"watchers can leave but cannot concede")
	panels.dismiss()

func _pet_checks() -> void:
	var v := _view()
	v.erase("remote")
	v.cinema={"events":[],"now":0,"until":0}
	v.players[0].petId="sarara"
	v.players[1].petId="kelier"
	v.players[0].displayName="森之乐章"
	v.players[1].displayName="天使"
	board.present(v,{},false)
	await process_frame
	var us := board.pets[0]
	var them := board.pets[1]
	_check(us.pet_id=="sarara" and them.pet_id=="kelier" and them.opponent,"two pet identities")
	for pet in board.pets:
		pet.set_process(false)
		await _click(pet.get_global_rect().get_center())
		_check(pet.action=="tap" and sent.is_empty(),"pet input is local "+pet.pet_id)
		pet._process(1.0)
	var floor_rect := us.stage.get_global_rect()
	us._rest=0
	us._process(.2)
	_check(us._walk>0 and us._offset(0).y<0 and us.stage.get_global_rect()==floor_rect,"walk above a stationary platform")
	us._process(.8)
	_check(is_equal_approx(us._walk,.09) and is_zero_approx(us._offset(0).y),"land within the edge of the platform")
	var turn := v.duplicate(true)
	turn.turn+=1
	turn.active=1
	board.present(turn,v,false)
	_check(them.action=="turn" and us.action=="","only active seat greets")
	them._process(1.0)
	var changed := turn.duplicate(true)
	changed.players[0].goddess=true
	board.present(changed,turn,false)
	_check(us.action=="rage" and not them.goddess,"transform once")
	us._process(.7)
	var badge := board.find_child("GoddessBadge0",true,false) as Panel
	_check(us.goddess and us.stage.awake and is_instance_valid(badge) and badge.visible,"persistent mark and red platform")
	await _capture("pets-goddess")
	var impacts: Array = []
	var track := func(side: int, amount: int, dealt: bool): impacts.append([side,amount,dealt])
	board.cinema.damaged.connect(track)
	var batch := changed.duplicate(true)
	for i in 4:
		var move := {"kind":"damage","seq":i+1,"first":i==0,"cause":"battle","ms":500,
			"from":{"owner":0,"zone":"deck","index":0},"to":{"owner":0,"zone":"grave","index":i}}
		if i==0:
			move.amount=4
			move.selfDamage=false
		batch.cinema.events.append(move)
	board.present(batch,changed,false)
	board.cinema.set_process(false)
	_check(us.action=="hit" and us.strength==3 and them.action=="cheer","heavy hit and cheer")
	us._process(.25)
	them._process(.25)
	await _capture("pets-hit")
	board.present(batch,batch,false)
	board.cinema.set_process(false)
	_check(us._age>=.25 and us.action=="hit","refresh preserves current pose")
	for i in 4:
		board.cinema.advance(500)
	_check(impacts==[[0,4,true]],"four flips emit one reaction")
	us._process(.45)
	_check(us._pose(us._age/us._duration)==Board.Pet.Pose.DIZZY and is_zero_approx(us._offset(us._age/us._duration).y),"heavy hit lands on platform before recovery")
	us._process(1.2)
	them._process(1.2)
	_check(us.goddess and us._pose(0)==Board.Pet.Pose.ANGRY,"return to furious idle")
	var other := batch.duplicate(true)
	other.cinema.events=[{"kind":"pay","seq":5,"ms":500,"from":{"owner":1,"zone":"deck","index":0},
		"to":{"owner":1,"zone":"erosion","index":0}},{"kind":"damage","seq":6,"first":true,
		"cause":"effect","amount":2,"selfDamage":true,"ms":500,"from":{"owner":1,"zone":"deck","index":0},
		"to":{"owner":1,"zone":"erosion","index":1}}]
	board.present(other,batch,true)
	board.cinema.set_process(false)
	_check(impacts.size()==1 and them.action=="","payment is not a hit")
	board.cinema.advance(500)
	_check(impacts.back()==[1,2,false] and them.strength==2 and us.action=="","no cheer for self damage")
	board.cinema.advance(500)
	board.present(other,{},false,0,true)
	_check(impacts.size()==2 and us.action=="" and us.goddess and them.action=="","no replay on restore")
	board.cinema.damaged.disconnect(track)
	for amount in [1,2,3,4,8]:
		us.react("hit",amount)
		_check(us.strength==(1 if amount==1 else (2 if amount<4 else 3)),"tier "+str(amount))
	us.set_goddess(false)
	us._process(1.2)
	_check(us.action=="" and not us.goddess and not us.stage.awake,"end transformation while being hit")
	for pet in board.pets:
		pet.set_process(true)
	var result := other.merged({"done":true,"winner":0,"reason":"SURRENDER"},true)
	board.present(result,other,false)
	_check(not us.visible and not them.visible,"no duplicate pets behind the result")
	panels.outcome(result)
	await process_frame
	var left := panels.get_node("ResultPet0") as Board.Pet
	var right := panels.get_node("ResultPet1") as Board.Pet
	_check(left.action=="win" and right.action=="lose" and left.pet_id==us.pet_id and right.pet_id==them.pet_id,"result roles")
	_check(left.get_rect().end.x<409 and right.position.x>1191,"result buttons unobstructed")
	for pet in [left,right]:
		pet.set_process(false)
		pet._process(.83)
	await _capture("pets-result")
	panels.dismiss()
	await process_frame
	result.winner=-1
	panels.outcome(result)
	_check(not panels.has_node("ResultPet0"),"no winner when interrupted")
	panels.dismiss()
	await process_frame

func _full_board() -> void:
	var v := _view()
	v.players[0].hand=[]
	v.players[0].hand_count=0
	v.options=[]
	for side in 2:
		var player: Dictionary=v.players[side]
		player.units.clear()
		for i in 6:
			var c:=_card(201+i+side*20,"101100096:SR","女神的微笑「柯莉尔」",side,"unit")
			c.exhausted=i%2==1
			player.units.append(c)
		for i in 7:
			player.front.append(_card(211+i+side*20,"104010220:SR","青衣断魂",side,"erosion"))
	board.present(v,{},true)
	await process_frame
	_check(board.pieces.size()==32 and not board.row_cards,"empty hand, twelve units and twenty erosion")
	for tile in board.pieces:
		if tile.disabled:
			continue
		await _click(tile.get_global_rect().get_center())
		_check(board.action_popup and board.focus.id==tile.card.id and UI.SCREEN.encloses(board.action_popup.get_global_rect()),"hit physical slot "+str(tile.card.id))
		board.back()
	await _capture("full-field")

func _public_erosion() -> void:
	sent.clear()
	var v := _view()
	v.options=[]
	v.step="query"
	v.queryType="SELECT_CARD"
	v.callbackKey="DECLARE_EFFECT_TARGETS"
	v.action="确认目标"
	v.prompt="选择一张背面侵蚀牌"
	v.buttons=[]
	for side in 2:
		var c := _card(510+side,"101100096:SR","女神的微笑「柯莉尔」",side,"back")
		c.faceDown=true
		c.slot=6
		c.sourceZone="back"
		v.players[side].back=[c]
		v.players[side].back_count=1
		v.options.append(c.merged({"id":10000+side,"kind":"query","zone":"query"},true))
	board.present(v,{},true)
	await process_frame
	var point := Vector2(341,106)
	var slot: Button=board.pieces.filter(func(t):return t.card.id==511)[0]
	_check(slot.texture==Board.Pile.SLEEVE and slot.legal,"public back stays sleeved")
	_check(board.inspect_at(point) and panels.visible,"inspect opponent back in target mode")
	await process_frame
	_check(panels.get_children().any(func(c):return c is TextureRect and c.texture==UI.face(slot.card)),"inspection renders the printing")
	await _capture("erosion-detail")
	panels.back()
	_check(not panels.visible and not board.selected and not sent,"inspection did not select")
	var touch := InputEventScreenTouch.new()
	touch.position=point
	touch.pressed=true
	board.track_touch(touch,false)
	await create_timer(.55).timeout
	touch.pressed=false
	board.track_touch(touch,true)
	await _mouse(point,false)
	_check(panels.visible and not sent and not board.selected,"long press and release did not submit")
	panels.back()
	await _click(point)
	_check(sent==[[10001]],"tap selects opponent's physical copy exactly once")
	sent.clear()
	v.step="waiting"
	v.options=[]
	v.watching=true
	board.present(v,{},true)
	await process_frame
	for target in [point,Vector2(341,719)]:
		_check(board.inspect_at(target) and panels.visible and not sent,"observer sees both erosion backs")
		panels.back()
	_check(not UI.can_inspect({"faceDown":true,"zone":"back","type":"CHOICE","ref":""}),"old server placeholder stays hidden")

func _stack(seat: int, zone: String) -> Board.Pile:
	for s in board.stacks:
		if s.seat == seat and s.zone == zone:
			return s
	return null

func _chain_and_piles() -> void:
	sent.clear()
	var v := _view()
	var mine: Dictionary = v.players[0]
	var rival: Dictionary = v.players[1]
	mine.deck_count = 50
	rival.deck_count = 40
	var played: Dictionary = mine.hand.pop_at(2)
	mine.hand_count -= 1
	played.zone="play"
	mine.play=[played]
	var shown := _card(35,"201000059:R","骑士的誓言",1,"hand")
	rival.revealedHand=[shown]
	mine.units[0].slot=1
	mine.units[1].slot=4
	var unit := _card(20,"102050090:OHR","第二王女「赛利亚」",0,"unit")
	unit.slot=3
	unit.cost=4
	unit.pack="BT01"
	unit.basePower=2500
	unit.baseDamage=1
	unit.influences=[{"source":"无名的武器工匠","description":"本回合力量 +500，伤害 +1"}]
	mine.units.append(unit)
	mine.front=[_card(41,"102050090:SR","第二王女「赛利亚」",0,"erosion")]
	mine.items=[_card(42,"304000039:C","文的特制汤药",0,"item")]
	mine.grave=[_card(51,"103000084:SR","苍穹的飞狮「奇美拉」",0,"grave"),_card(52,"101140152:SR","未来先读「莉薇安」",0,"grave")]
	mine.grave_count=2
	rival.exile=[_card(53,"101100096:SR","女神的微笑「柯莉尔」",1,"exile"),_card(54,"102050090:SR","第二王女「赛利亚」",1,"exile")]
	var entries := [played,shown,unit,mine.grave[0],rival.exile[0],mine.grave[1],rival.exile[1],unit]
	for i in entries.size():
		if not entries[i].has("chainOrders"):
			entries[i].chainOrders=[]
		entries[i].chainOrders.append(i+1)
	for i in entries.size():
		v.chain.append(entries[i].merged({"order":i+1,"sourceZone":entries[i].zone,"zone":"stack"},true))
	v.options=[]
	for src in [mine.grave[0],mine.items[0],mine.front[0],unit]:
		v.options.append(src.merged({"kind":"activate","id":int(src.id)+800},true))
	v.step="counter"
	v.buttons=[{"label":"放行结算","kind":"pass","id":1007}]
	board.present(v,{},true)
	await process_frame
	await _move(Vector2(5,10))
	var tiles := board._visible_cards()
	var deck := _stack(0,"deck")
	var grave := _stack(0,"grave")
	var item_pile := _stack(0,"item")
	var other := _stack(1,"deck")
	var opp_exile := _stack(1,"exile")
	_check(board.row_cards.size()==4 and tiles[3].card.zone=="play" and tiles[35].card.zone=="hand","no phantom hand")
	_check(tiles[20].card.chainOrders==[3,8] and not tiles[41].card.has("chainOrders"),"numbers belong to instance")
	_check(tiles[20].get_global_rect().get_center().x==886 and tiles[12].size.x>tiles[12].size.y,"slot gap and horizontal")
	_check(board.chain_fx.tiles.size()==8 and board.chain_fx.tiles[0].get_meta("order")==8,"right rail latest first")
	_check(deck.count==50 and deck.size==other.size and deck.depth>other.depth and deck.face==Board.Pile.SLEEVE,"50 vs 40 deck")
	_check(grave.orders==[4,6] and grave.top.id==52 and opp_exile.orders==[5,7],"area badges and top")
	_check(item_pile != null and item_pile.count==1 and item_pile.actionable,"unified item pile shows count and highlight")
	await _capture("field-chain")
	await _click(board.chain_fx.tiles[0].get_global_rect().get_center())
	_check(panels.visible and panels.find_children("*","RichTextLabel",true,false).any(func(n): return n.get_parsed_text().contains("无名的武器工匠")),"inspect chain influences")
	_check(panels.find_children("*","Label",true,false).any(func(n):return "#3" in n.text and "#8" in n.text),"inspect all orders")
	await _capture("field-detail")
	panels.back()
	await _click(grave.get_global_rect().get_center())
	_check(board.drawer_tiles.size()==2 and board.drawer_tiles[0].card.id==52 and board.drawer_tiles[1].legal,"newest first with non-top active")
	await _capture("field-grave")
	for b in board.drawer.find_children("*","Button",true,false):
		if b.text=="仅看可发动" or b.get_meta("label","")=="仅看可发动":
			await _click(b.get_global_rect().get_center())
			break
	_check(board.drawer_filter and board.drawer_tiles.size()==1 and board.drawer_tiles[0].card.id==51,"filter by action")
	await _click(board.drawer_tiles[0].get_global_rect().get_center())
	_check(board.action_popup and board.action_popup.first.text=="发动","buried activation")
	if board.action_popup:
		await _click(board.action_popup.first.get_global_rect().get_center())
	_check(sent==[[851]] and not board.drawer,"grave command once "+str(sent))
	for physical in [20,41]:
		await _click(tiles[physical].get_global_rect().get_center())
		_check(board.action_popup and board.action_popup.first.text=="发动","zone action "+str(physical))
		if board.action_popup:
			await _click(board.action_popup.first.get_global_rect().get_center())
	await _click(item_pile.get_global_rect().get_center())
	_check(board.drawer and board.drawer_tiles.size()==1 and board.drawer_tiles[0].card.id==42,"item pile opens drawer")
	await _click(board.drawer_tiles[0].get_global_rect().get_center())
	_check(board.action_popup and board.action_popup.first.text=="发动","item drawer activation")
	if board.action_popup:
		await _click(board.action_popup.first.get_global_rect().get_center())
	_check(sent==[[851],[820],[841],[842]],"unit, erosion and item use command ids")
	sent.clear()
	mine.grave.pop_back()
	mine.grave_count=1
	rival.exile.append({"owner":1,"zone":"exile","id":0,"faceDown":true,"slot":2})
	mine.deck_count=0
	v.chain=v.chain.slice(0,1)
	rival.revealedHand=[]
	board.present(v,{},true)
	await process_frame
	deck = _stack(0,"deck")
	grave = _stack(0,"grave")
	opp_exile = _stack(1,"exile")
	_check(deck.face==null and deck.depth==0 and grave.top.id==51 and grave.depth==0,"zero, one and top removal")
	_check(opp_exile.face==Board.Pile.SLEEVE and not board.inspect_at(opp_exile.get_global_rect().get_center()),"concealed exile")
	_check(not board._visible_cards().has(35) and board.chain_fx.tiles.size()==1,"cover before chain ends")
	await _click(opp_exile.get_global_rect().get_center())
	_check(board.drawer_tiles[0].disabled and board.drawer_tiles[0].texture==Board.Pile.SLEEVE,"no hidden inspection")
	board.back()
	var pay := _view()
	pay.step="payment"
	pay.timing="支付费用"
	pay.max=2
	pay.min=0
	pay.buttons=[]
	pay.action="确认支付"
	pay.payment={"kind":"tap","cost":2,"remaining":2,"capacity":5}
	pay.pending=pay.players[0].hand[2]
	pay.options=pay.players[0].units.map(func(u):return u.merged({"kind":"tap","paymentMin":1,"paymentMax":1}))
	board.present(pay,{},true)
	await process_frame
	await _click(Vector2(358,528))
	_check(board.choices.position.y>board._visible_cards()[7].get_global_rect().end.y,"payment below units")
	await _capture("field-payment")
	await _click(board.choices.toggle.get_global_rect().get_center())
	_check(board.choices.collapsed and board.selected==[7],"collapse keeps payment")
	var touch := InputEventScreenTouch.new()
	touch.position=Vector2(534,534)
	touch.pressed=true
	await _mouse(touch.position,true)
	board.track_touch(touch,false)
	await create_timer(.55).timeout
	touch.pressed=false
	board.track_touch(touch,panels.visible)
	await _mouse(touch.position,false)
	_check(panels.visible and board.selected==[7] and not sent,"long press does not select")
	panels.back()
	await _capture("field-compact")
	await _click(Vector2(534,534))
	_check(board.choices.collapsed and board.selected==[7,8],"tap while collapsed")
	await _click(board.primary.get_global_rect().get_center())
	_check(sent==[[7,8]],"compact payment submits once")
	sent.clear()

func _motion_outcome() -> void:
	# Replay the same authoritative OHR entry and two public resolutions.
	# A target choice must be available even while a nonblocking banner fades.
	var before := _view()
	var card: Dictionary = before.players[0].hand[1]
	card.uniqueId="102050090:OHR:adjusted"
	card.rarity="OHR"
	before.options=[]
	var after := before.duplicate(true)
	after.revision=8
	var unit: Dictionary = after.players[0].hand.pop_at(1)
	after.players[0].hand_count-=1
	unit.zone="unit"
	after.players[0].units.append(unit)
	after.resolutions=[{"id":"r2","owner":1,"card":after.players[1].units[0],"result":"negated"},
		{"id":"r1","owner":0,"card":unit,"result":"resolved"}]
	after.step="query"
	after.queryType="SELECT_CARD"
	after.callbackKey="DECLARE_EFFECT_TARGETS"
	after.buttons=[]
	after.options=[unit.merged({"kind":"query","zone":"query"},true)]
	after.events=["对手效果无效","第二王女登场"]
	for mode in ["complete","skip","reduced"]:
		sent.clear()
		board.present(before.duplicate(true),{},false)
		board.present(after.duplicate(true),before,mode=="reduced")
		if mode=="reduced":
			_check(not board.flights and not board.chain_fx.pending,"reduced disables entry and chain")
		else:
			_check(board.flights.size()==1 and board.chain_fx.pending.size()==2,mode+" starts entry and chain")
			if board.flights:
				var motion=board.flights[0]
				motion._process(.16)
				if mode=="complete":
					motion._process(motion.duration)
					board.chain_fx._process(.5)
					board.chain_fx._process(.5)
					_check(not board.chain_fx.pending,"completed both resolutions")
				else:
					board.stop_motion()
		await process_frame
		_check(not board.flights and not sent and board.state==after,mode+" identical authoritative outcome and no extra command")
		var tile: Button=board._visible_cards().get(int(unit.id))
		_check(is_instance_valid(tile) and tile.visible and tile.modulate.a==1.0,mode+" landing restored")
		if is_instance_valid(tile):
			tile.pressed.emit()
		_check(sent==[[int(unit.id)]] and board.state==after,mode+" identical next legal target")
		print("MOTION ",mode," revision=",board.state.revision," results=",board.state.resolutions.size()," next=",sent)
	sent.clear()

func _card_face_and_menu_persistence() -> void:
	var v := _view()
	var u0: Dictionary = v.players[0].units[0]
	u0.uniqueId = "102050090:OHR"
	u0.rarity = "OHR"
	u0.rush = true
	u0.heroic = true
	u0.annihilation = true
	u0.shenyi = true
	u0.fresh = true
	u0.godMark = true
	v.players[0].goddess = true
	v.players[1].units[0].blocked = true
	v.players[1].units[0].godMark = true
	board.present(v, {}, true)
	await process_frame
	var tiles := board._visible_cards()
	var t0 = tiles[int(u0.id)]
	var labels: Array = t0._keywords().map(func(item): return item.text)
	_check(labels == ["速", "歼", "神", "勇"], "multi keyword icons " + str(labels))
	var opp_labels: Array = tiles[int(v.players[1].units[0].id)]._keywords().map(func(item): return item.text)
	_check(opp_labels == ["禁"], "blocked keyword icon " + str(opp_labels))
	await _capture("keywords-godmark")
	var opp_tile = tiles[int(v.players[1].units[0].id)]
	_check(not opp_tile.card.get("godMark",false) or opp_tile.position != Vector2.ZERO, "opponent godmark unit present")
	panels.online_menu({"room":"2043","seat":0,"mode":"match","players":[{"user":"A"},{"user":"B"}]}, "A", true, false)
	await process_frame
	_check(panels.visible and panels.is_persistent_overlay(), "online menu stays persistent")
	var p0_lbl := panels.find_child("MenuPlayer0", true, false) as Label
	var p1_lbl := panels.find_child("MenuPlayer1", true, false) as Label
	var vs_lbl := panels.find_child("MenuVS", true, false) as Label
	_check(p0_lbl != null and p0_lbl.text == "A" and p1_lbl != null and p1_lbl.text == "B" and vs_lbl != null and vs_lbl.text == "VS", "menu displays separate player IDs and VS")
	_check(p0_lbl.position.y < vs_lbl.position.y and vs_lbl.position.y < p1_lbl.position.y, "menu displays one ID per row")
	var menu_buttons: Array = panels.find_children("*", "Button", true, false).map(func(b): return b.text)
	var menu_texts: Array = panels.find_children("*", "Label", true, false).map(func(l): return l.text)
	for req_btn in ["返回", "返回牌桌", "关闭音效", "认输", "简易规则书"]:
		_check(req_btn in menu_buttons, "menu has button " + req_btn)
	for bad_text in ["服务器裁决", "联机对局", "换端登录"]:
		_check(not menu_texts.any(func(t): return bad_text in t), "menu omits " + bad_text)
	panels.confirm()
	await process_frame
	_check(panels.visible and panels.page_kind == "confirm" and panels.is_persistent_overlay(), "surrender confirm stays persistent")
	var next := v.duplicate(true)
	next.revision = 8
	next.players[1].hand_count = 4
	if not panels.is_persistent_overlay():
		panels.dismiss()
	board.present(next, v, true)
	await process_frame
	_check(panels.visible and panels.page_kind == "confirm", "opponent action does not dismiss surrender confirm")
	panels.dismiss()
	_check(board.timer_labels.size() == 2 and board.timer_labels[0].size.x >= 90 and board.timer_labels[0].autowrap_mode == TextServer.AUTOWRAP_OFF, "timer labels stay single-line for Android")
	_check(board.strategy_controls.find_children("*","Button",true,false).any(func(b): return b.text == "AUTO" and b.visible), "strategy buttons visible")

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--back="):
			UI.use_back(arg.trim_prefix("--back="))
		if arg.begins_with("--capture="):
			shots = arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
	UI.fonts()
	var arena := Arena.new()
	root.add_child(arena)
	arena.set_lobby(false)
	var layer := CanvasLayer.new()
	root.add_child(layer)
	layer.add_child(board)
	layer.add_child(panels)
	panels.z_index = 50
	board.inspect.connect(panels.inspect)
	board.command.connect(func(ids):sent.append(ids))
	await _spectator_checks()
	await _pet_checks()
	var v := _view()
	board.present(v,{},false)
	await process_frame
	await process_frame
	await _capture("battlefield")
	var point := Vector2(800,840)
	await _move(point)
	await create_timer(.28).timeout
	_check(board.lifted != null and board.lifted.card.id==3,"hand hover")
	await _mouse(point,true)
	await _move(point-Vector2(0,62))
	await _mouse(point-Vector2(0,62),false)
	_check(sent.is_empty() and board.action_popup==null,"drag never plays")
	await _click(point)
	await create_timer(.30).timeout
	_check(board.action_popup!=null and sent.is_empty(),"tap offers menu")
	await _capture("hand")
	_check(board.inspect_at(point) and panels.visible,"right click detail")
	panels.back()
	_check(not board.action_popup and sent.is_empty(),"inspection closes menu")
	await _click(point)
	if board.action_popup:
		await create_timer(.18).timeout
		await _click(board.action_popup.first.get_global_rect().get_center())
	_check(sent==[[3]],"one play "+str(sent))
	sent.clear()
	var crowded := _view()
	for i in 8:
		var more := _card(31+i,"101000105:U","宫廷信鸽")
		crowded.players[0].hand.append(more)
		crowded.options.append(more.merged({"kind":"play"}))
	crowded.players[0].hand_count=crowded.players[0].hand.size()
	board.present(crowded,{},true)
	await process_frame
	_check(crowded.players[0].hand_count==13 and board.pets[0].stage.get_global_rect().end.y<805,"platform clears wide hand")
	for point_x in [290,1260]:
		await _click(Vector2(point_x,864))
		_check(is_instance_valid(board.action_popup) and sent.is_empty(),"first and last hand card")
		board.back()
	await _click(Vector2(185,865))
	_check(board.page==1,"second hand page")
	await _click(Vector2(800,837))
	_check(is_instance_valid(board.action_popup) and sent.is_empty(),"last card on second page")
	board.back()
	v.step="query"
	v.action="选择保护单位"
	v.prompt="选择你的 1 个单位，防止它本回合下一次被破坏。"
	v.query="SELECT_CARD"
	v.callbackKey="DECLARE_EFFECT_TARGETS"
	v.buttons=[]
	v.options=[]
	for c in v.players[0].units:
		v.options.append(c.merged({"zone":"query","kind":"query"},true))
	board.present(v,{},false)
	await process_frame
	await _click(Vector2(994,470))
	_check(sent.is_empty(),"illegal target ignored")
	await _click(Vector2(358,537))
	_check(sent==[[7]],"single target click")
	sent.clear()
	v.max=2
	v.min=2
	board.present(v,{},false)
	await process_frame
	await _click(Vector2(358,537))
	_check(sent.is_empty() and board.selected==[7],"first of two")
	_check(board.inspect_at(Vector2(358,537)) and panels.visible,"open detail over selection")
	panels.back()
	_check(not panels.visible and board.selected==[7],"detail back preserves draft")
	_check(board.back() and not board.selected,"back pops uncommitted target")
	await _click(Vector2(358,537))
	await _click(Vector2(358,537))
	_check(not board.selected and sent.is_empty(),"toggle first target off")
	await _click(Vector2(358,537))
	await _click(Vector2(534,537))
	_check(sent==[[7,8]],"fixed targets auto commit")
	sent.clear()
	v.min=0
	v.prompt="可选择至多 2 个单位。"
	board.present(v,{},false)
	await process_frame
	await _click(Vector2(358,537))
	await _click(Vector2(534,537))
	_check(sent.is_empty() and board.selected==[7,8],"optional waits")
	await _capture("targets")
	_check(board.back() and board.selected==[7],"undo last")
	board._confirm()
	_check(sent==[[7]],"manual submit")
	sent.clear()
	for expected in [[],[7,8]]:
		board.present(v,{},false)
		await process_frame
		if expected:
			await _click(Vector2(358,537))
			await _click(Vector2(534,537))
		_check(sent.is_empty(),"optional selection remains editable")
		board._confirm()
		_check(sent==[expected],"submit zero or two targets "+str(expected))
		sent.clear()
	v.step="payment"
	v.action="确认支付"
	v.max=1
	v.min=1
	board.present(v,{},true)
	await process_frame
	await _click(Vector2(358,537))
	_check(sent.is_empty() and board.selected==[7],"payment is not a target")
	v.buttons=[{"id":1006,"kind":"cancel","label":"重新选择"}]
	_check(board.back() and board.back() and sent==[[1006]],"payment cancel only if supplied")
	var old := _view()
	var next := old.duplicate(true)
	next.revision=8
	next.resolutions=[{"id":"a","owner":1,"card":old.players[1].units[1],"result":"negated"},{"id":"b","owner":0,"card":old.players[0].units[0],"result":"resolved"}]
	board.present(next,old,false)
	_check(board.chain_fx.pending.size()==2,"two chain entries")
	board.chain_fx.set_process(false)
	board.chain_fx._process(.2)
	await _capture("chain")
	board.chain_fx._process(.4)
	_check(board.chain_fx.pending.size()==1 and board.chain_fx.pending[0].id=="b","server order")
	board.present(next,{},false)
	_check(board.chain_fx.pending.is_empty(),"no replay on resume")
	for base in UI.OHR_ART:
		var before := _view()
		before.players[0].hand[0] = _card(1,base+":SR",base)
		var rare := before.duplicate(true)
		rare.revision=8
		var sr: Dictionary = rare.players[0].hand.pop_front()
		sr.zone="unit"
		rare.players[0].units.append(sr)
		board.present(rare,before,false)
		_check(board.flights.size()==1 and not board.flights[0].hero,"SR never gets portrait "+base)
		if not ResourceLoader.exists("res://art/OHR/"+base+".png"):
			printerr("Missing OHR fixture "+base)
			failures+=1
			continue
		sr.uniqueId = base+":OHR"+(":adjusted" if base=="102050090" else "")
		sr.rarity = "OHR"
		_check(UI.face(sr)!=UI.art(base+":SR"),"printing-specific art "+base)
		board.present(rare,before,false)
		_check(board.flights.size()==1 and not board.flights[0].hero and not board.flights[0].portrait,"legacy snapshot lands once "+base)
		if board.flights:
			board.flights[0].set_process(false)
			board.flights[0]._process(.52)
			await _capture("ohr-"+base)
		board.present(rare,before,true)
		_check(board.flights.is_empty(),"reduced motion "+base)
	await _full_board()
	await _public_erosion()
	await _chain_and_piles()
	await _motion_outcome()
	await _card_face_and_menu_persistence()
	print("BATTLE UI failures ",failures)
	board.stop_motion()
	await process_frame
	quit(1 if failures else 0)
