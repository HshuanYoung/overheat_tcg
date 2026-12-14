extends SceneTree

# Deterministic client-only receipt fixture. No HTTP session, account, or database.
const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
const Market := preload("res://site_market.gd")
const Receipt := preload("res://pack_receipt.gd")
const Stage := preload("res://pack_stage.gd")
const Catalog := preload("res://full_lobby.gd")
const PR := ["101000487:PR","101000488:PR","101130267:PR","101130458:PR","101150260:PR","102000483:PR","102000486:PR","102040456:PR"]
const COMMON := ["101000063:U","101000106:C","101130154:U","101000158:C","101130231:C","101140099:U","101130103:U","101130153:C"]
const SPECIAL := {0:"105110115:SR",1:"101060059:UR",2:"101060059:UR",3:"101130380:UR",4:"105110115:SR",5:"101100096:SR",6:"102050090:SR",7:"101140152:SR",11:"101140347:UR",24:"101000379:SER",48:"101100342:SER"}
const FPS := 30

class FakeSite extends Node:
	var authenticated := true
	var online := true
	var user := {"username":"local"}
	var reply := {}
	var orders := []
	var settled := {}
	var lost := false
	var corrupt := false
	var rejected := false
	var balance := 100000
	var inventory := {}
	var total := 0
	var posts := []
	var copied := 0

	func api(path: String, data: Variant = null) -> Dictionary:
		if path=="/api/deck-square":
			return {"posts":posts}
		if path=="/api/deck-square/sample-6/copy":
			copied+=1
			return {"ok":true}
		assert(path=="/api/store/buy-pack")
		orders.append(data.duplicate(true))
		await get_tree().process_frame
		if rejected:
			return {"statusCode":400, "error":"金币不足"}
		if not settled.has(data.requestId):
			balance -= data.count*(10 if data.packType=="basic" else 20)
			if data.packType=="basic":
				total += data.count
			for group in reply.packs:
				for card in group:
					var ref := Receipt.key(card)
					inventory[ref] = inventory.get(ref,0)+1
			settled[data.requestId] = {"packs":reply.packs.duplicate(true),"newCoins":balance,"totalPacks":total,"packsSinceSR":3,"packsSinceUR":8}
		if lost:
			lost = false
			return {"error":"测试回执丢失","status":0}
		if corrupt:
			corrupt = false
			return {"packs":[[{}]]}
		return settled[data.requestId].duplicate(true)

var net := FakeSite.new()
var front := Front.new()
var market := Market.new()
var catalog := Catalog.new()
var failures := 0
var checks := 0
var shots := ""
var record := ""
var frame := 0
var audio_cues := []
var recorded_voice := 0
var inspected := []
var selected := []

func _initialize() -> void:
	_run.call_deferred()

func check(ok: bool, message: String) -> void:
	checks += 1
	if not ok:
		failures += 1
		printerr("FAIL: ",message)

func card(ref: String) -> Dictionary:
	return {"id":ref.get_slice(":",0),"rarity":ref.get_slice(":",1),"uniqueId":ref}

func groups(count: int, prize := false, extras := true) -> Array:
	var packs := []
	for n in count:
		if prize:
			packs.append([card(PR[n%PR.size()])])
			continue
		var pack := []
		for i in 4:
			pack.append(card(COMMON[(n+i)%COMMON.size()]))
		pack.append(card(SPECIAL.get(n,"101000159:R")))
		if extras and (n==0 or n==11):
			pack.append(card("105110115:OHR" if n==0 else "102050090:OHR"))
		packs.append(pack)
	return packs

func _tap(button: Button) -> void:
	var point := button.get_global_rect().get_center()
	for pressed in [true,false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = pressed
		event.position = point
		event.global_position = point
		root.push_input(event,true)

func _capture(label: String) -> void:
	if not shots:
		return
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	check(image.save_png(shots.path_join("store-"+label+".png"))==OK,"screenshot "+label)

func _frames(seconds: float, player: Control) -> void:
	if not record:
		player._process(seconds)
		return
	for i in roundi(seconds*FPS):
		player._process(1.0/FPS)
		# Keep a cue sheet for encoding the fixed-step recording without
		# capturing desktop audio or the variable PNG compression time.
		if player is Stage:
			while recorded_voice<player._voice:
				var voice: AudioStreamPlayer = player._voices[recorded_voice%player._voices.size()]
				audio_cues.append({"frame":frame,"file":voice.stream.resource_path.get_file(),
					"pitch":voice.pitch_scale,"gain":voice.volume_db})
				recorded_voice += 1
		await process_frame
		await RenderingServer.frame_post_draw
		var image := root.get_texture().get_image()
		if image.save_png(record.path_join("%04d.png"%frame))!=OK:
			check(false,"recording frame")
			return
		frame += 1

func _buy(count: int, prize := false, extras := true) -> Stage:
	market.store("prize" if prize else "basic")
	net.reply = {"packs":groups(count,prize,extras)}
	await market._buy(count)
	var player := market.stage
	player.set_process(false)
	return player

func _test_selection() -> void:
	var a := card("105110115:SR")
	var b := card("101100096:SR")
	var c := card("102050090:SR")
	var ua := card("101060059:UR")
	var ub := card("101130380:UR")
	check(Receipt.highlights([[a,a,b,c]],3).map(func(x):return x.slot)==[0,2,3],"SR AABC picks ABC")
	check(Receipt.highlights([[ua,ua,ub,c]],3).map(func(x):return x.slot)==[0,2,1],"UR AAB before SR")
	var alts := Receipt.highlights([[a,card("105110115:OHR")]])
	check(alts.size()==2 and alts[0].ref!=alts[1].ref,"alternate art")
	var prize := Receipt.highlights(groups(50,true))
	check(prize.map(func(x):return x.pack)==[0,1,2,3,4,5,6,7,8,9],"eight PR artworks plus two copies")
	var mixed := groups(50)
	selected = Receipt.highlights(mixed)
	var seen := {}
	var previous := 0
	for pick in selected:
		var id := Vector2i(pick.pack,pick.slot)
		var item: Dictionary = mixed[pick.pack][pick.slot]
		var rank: int = Receipt.LEVELS[item.rarity][1]
		check(not seen.has(id) and item.uniqueId==pick.ref and rank>=previous,"receipt position, identity and order")
		seen[id] = true
		previous = rank
	check(selected.size()==10 and seen.has(Vector2i(0,5)) and seen.has(Vector2i(11,5)),"two bonus OHR included")
	check(selected.map(func(x):return x.pack)==[0,5,1,3,11,2,24,48,0,11],"exact featured order")
	print("STORE highlights ",JSON.stringify(selected))
	if shots:
		var file := FileAccess.open(shots.path_join("store-selection.json"),FileAccess.WRITE)
		file.store_string(JSON.stringify({"page":12,"displayed":selected,"zeroBased":true,"total":252},"  "))
		file.close()

func _test_order() -> void:
	market.store()
	net.reply = {"packs":groups(1,false,false)}
	net.lost = true
	_tap(market.offers.buy_buttons[0])
	market._buy(1)
	check(market.back() and net.orders.size()==1,"double purchase and back blocked")
	await process_frame
	await process_frame
	check(not market.pending.is_empty() and not market.stage and net.balance==99990,"unconfirmed order")
	net.corrupt = true
	await market._buy(1)
	check(not market.pending.is_empty() and not market.stage,"invalid receipt not animated")
	await market._buy(1)
	check(net.orders.size()==3 and net.orders[0]==net.orders[1] and net.orders[1]==net.orders[2],"same retry ID")
	check(net.balance==99990 and net.total==1 and net.inventory.size()==5 and front.profile.coins==99990,"one settlement")
	var player := market.stage
	player.set_process(false)
	player._process(.9)
	check(player.cards.size()==5 and not player._quick,"single basic pack")
	_tap(player._targets[0])
	check(not is_inf(player.cards[0].start) and is_inf(player.cards[1].start),"individual click")
	var begin: float = player.cards[0].start
	_tap(player._targets[0])
	check(begin==player.cards[0].start and not inspected,"repeat flip ignored")
	_tap(player._primary)
	player._process(2)
	_tap(player._targets[0])
	check(inspected.size()==1 and player._primary.text=="确认","inspect a revealed card")
	_tap(player._primary)
	check(not market.stage and not market.packs,"confirm returns to offers")
	net.rejected = true
	await market._buy(1)
	check(not market.pending and not market.stage and front.notice.text=="金币不足","definitive rejected purchase")
	net.rejected = false

func _test_regular() -> void:
	var player := await _buy(1,true)
	check(not player._quick and player.cards.size()==1 and player.cards[0].rarity=="PR","single prize pack")
	player._process(.85)
	player.proceed()
	player._process(.44)
	if shots:
		await create_timer(.18).timeout
	await _capture("prize")
	player._process(1)
	player.proceed()
	player = await _buy(10)
	check(not player._quick and player.cards.size()==6,"ten packs, bonus OHR and no quick finish")
	player._process(1.0)
	player.proceed()
	player.proceed()
	check(player.index==0 and player._primary.disabled,"cannot skip animations")
	player._process(2)
	player.proceed()
	check(player.index==1 and player.cards.all(func(x):return is_inf(x.start)),"only current pack revealed")
	player._process(1)
	_tap(player._previous)
	check(player.index==0 and player.cards.all(func(x):return x.start<0),"previous pack retains faces")
	_step_to(player,9)
	player._process(1)
	player.proceed()
	player._process(2)
	player.proceed()
	check(not market.packs and market.offers.visible,"regular finish")

func _step_to(player: Stage, at: int) -> void:
	for i in range(player.index,at):
		player._process(1)
		if player._primary.text=="全部揭开":
			player.proceed()
			player._process(2)
		player.proceed()
		check(player.index==i+1,"advance page "+str(i+1))

func _test_fifty() -> void:
	var before := net.balance
	var original := net.inventory.duplicate()
	var expected := groups(50)
	for pack in expected:
		for item in pack:
			original[item.uniqueId] = original.get(item.uniqueId,0)+1
	var complete := await _buy(50)
	_step_to(complete,49)
	complete._process(1)
	complete.proceed()
	complete._process(2)
	complete.proceed()
	check(not market.stage and net.balance==before-500 and net.inventory==original,"full 50-pack cost and inventory")
	for at in [0,11,49]:
		var player := await _buy(50)
		_step_to(player,at)
		player._process(.8)
		player.proceed()
		player._process(.24)
		var previous := [net.orders.size(),net.balance,net.total,net.inventory.duplicate(),front.profile.duplicate()]
		_tap(player._quick)
		player.fast_finish()
		check(player.highlights==selected and player.reel_index==0 and not player._quick.visible,"fast finish from page "+str(at+1))
		var reel := []
		for i in 10:
			reel.append(player.reel_index)
			player._process(Stage.BEAT+.001)
		check(reel==range(10) and player.summary and player.cards.size()==10,"one showcase, ten animations")
		check(market.packs==expected and previous==[net.orders.size(),net.balance,net.total,net.inventory,front.profile],"presentation leaves server receipt, stock and balance untouched")
		player.proceed()
		check(not market.packs,"exit summary")
	var prize := await _buy(50,true)
	prize.fast_finish()
	check(prize.total==50 and prize.cards.map(func(x):return x.ref)==PR+[PR[0],PR[1]],"50 PR cards, eight artworks")
	check(market.back() and not market.stage,"back cancels playback")

func _test_square() -> void:
	for n in 7:
		net.posts.append({"id":"sample-"+str(n),"name":"套牌 "+str(n),"authorName":"local","description":"",
			"tags":["P9"],"cards":PR+["105110115:OHR","105110115:OHR"]})
	await market.square()
	market._filter("p9")
	check(market.results.size()==7,"square search")
	_tap(front.panel.get_node("next"))
	_tap(front.panel.get_node("post_0"))
	check(market.selected.id=="sample-6","second page preview")
	_tap(front.panel.get_node("next"))
	_tap(front.panel.get_node("card_0"))
	check(inspected.back().uniqueId=="105110115:OHR","OHR card detail")
	_tap(front.panel.get_node("copy"))
	check(net.copied==1 and market.back() and market.page==1 and not market.selected,"copy and restore listing")

func _demo() -> void:
	market.store()
	var offers := market.offers
	offers.set_process(false)
	await create_timer(.2).timeout
	_tap(offers.selectors[0][2])
	check(offers.counts[0]==50,"choose 50")
	await _capture("offers")
	await _frames(.85,offers)
	net.reply = {"packs":groups(50)}
	_tap(offers.buy_buttons[0])
	await process_frame
	await process_frame
	var player := market.stage
	player.set_process(false)
	check(player.packs.size()==50 and player.cards.size()==6 and player.BACK==UI.CLASSIC,"classic back and 50 packs")
	await _frames(.9,player)
	await _capture("backs")
	_tap(player._targets[0])
	await _frames(.7,player)
	await _capture("single")
	_tap(player._primary)
	await _frames(.67,player)
	await _capture("flip")
	await _frames(.27,player)
	await _capture("ohr")
	await _frames(1.0,player)
	await _capture("revealed")
	_step_to(player,11)
	recorded_voice = player._voice
	await _frames(.9,player)
	_tap(player._primary)
	await _frames(.5,player)
	await _capture("page12")
	_tap(player._quick)
	check(player.highlights==selected,"quick finish mid-animation")
	for i in 10:
		await _frames(.44,player)
		if i in [0,3,6,9]:
			await _capture("feature-%02d"%(i+1))
		await _frames(.40,player)
	await _frames(1.2,player)
	await _capture("summary")
	check(player.summary,"showcase ends with ten cards")
	if record:
		var sheet := FileAccess.open(record.path_join("cues.json"),FileAccess.WRITE)
		sheet.store_string(JSON.stringify({"fps":FPS,"frames":frame,"cues":audio_cues},"  "))
		sheet.close()
	print("STORE frames ",frame)

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="):
			shots = arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
		if arg.begins_with("--record="):
			record = arg.trim_prefix("--record=")
			DirAccess.make_dir_recursive_absolute(record)
	UI.fonts()
	for item in [net,front,market,catalog]:
		root.add_child(item)
	front.setup(net)
	front.profile = {"coins":net.balance,"ohrDropsEnabled":true}
	check(catalog.prepare(""),"load local card catalog")
	market.setup(net,front,catalog.cards)
	market.inspect.connect(func(c):inspected.append(c))
	await process_frame
	_test_selection()
	await _test_order()
	await _test_regular()
	await _test_fifty()
	await _test_square()
	if shots or record:
		await _demo()
	market.reset()
	check(not market.pending and not market.packs and not market.stage,"session reset")
	await process_frame
	print("STORE checks ",checks)
	print("STORE failures ",failures)
	quit(1 if failures else 0)
