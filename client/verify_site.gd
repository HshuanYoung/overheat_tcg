extends SceneTree

# Integration fixture is outside res:// and is never exported.
var main
var dir := ""
var failed := false

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, label: String) -> void:
	if not ok:
		failed=true
		printerr("FAIL: "+label)
	else:
		print("PASS: "+label)

func _until(test: Callable, label: String) -> bool:
	var end := Time.get_ticks_msec()+12000
	while not test.call() and Time.get_ticks_msec()<end:
		await create_timer(0.06).timeout
	var ok: bool = test.call()
	_check(ok,label)
	return ok

func _capture(title: String) -> void:
	if not dir:
		return
	await create_timer(.38).timeout
	await RenderingServer.frame_post_draw
	var img := root.get_texture().get_image()
	_check(img.save_png(dir.path_join(title+".png"))==OK,title+" capture")

func _run() -> void:
	dir=OS.get_environment("P5_CAPTURE")
	main=load("res://main.tscn").instantiate()
	root.add_child(main)
	var local_port := OS.get_environment("CROSSPLAY_PORT").to_int()
	main.net.site="http://127.0.0.1:"+str(local_port if local_port > 0 else 33470)
	await process_frame
	_check(main.front.visible and not main.net.authenticated and not main.board.visible,"login first")
	main._action("practice")
	main._back()
	_check(not main.front.active and not main.board.visible,"login guard")
	await _capture("login")
	main.front._switch()
	_check(main.front.fields.has("verificationCode"),"register form")
	main._back()
	main.front.fields.username.text="p5test"
	main.front.fields.password.text="invalid"
	await main.front._auth(false)
	_check(not main.net.authenticated and not main.front.busy,"invalid password")
	main.front.fields.password.text=OS.get_environment("CROSSPLAY_PASSWORD")
	await main.front._auth(false)
	if not await _until(func():return main.net.online and main.play.deck and main.front.profile,"authenticated library"):
		print(main.front.notice.text, " catalog=",main.full.cards.size())
		quit(1)
		return
	var expected := 654 if OS.get_environment("P5_CATALOG_SIZE")=="654" else 657
	_check(main.full.cards.size()==expected,str(expected)+" versions")
	_check(main.market.cards.size()==expected,"store uses site catalog")
	_check(main.full.engine.decode_code("GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw").size()==50,"legacy deck code")
	await _capture("lobby")
	main._action("inventory")
	await _until(func():return not main.library.loading,"library loaded")
	_check(main.library.inventory and main.library.decks.size()==1 and main.library.owned.size()>=3,"inventory and decks")
	await _capture("inventory")
	main._back()
	_check(main.front.visible and not main.front.active and not main.library.visible,"inventory closes to home")
	main._action("library")
	await _until(func():return not main.library.loading,"deck list loaded")
	_check(main.library.visible and not main.library.inventory and not main.library.editor,"manage decks directly")
	main.library._switch_tab("pets")
	_check(main.custom.active=="pets" and main.custom.visible and not main.library.visible,"collection opens pets")
	main.custom._switch("backs")
	_check(main.custom.active=="backs" and main.custom.visible and not main.library.visible,"collection opens card backs")
	main._action("ray")
	_check(main.custom.active=="ray" and main.custom.visible,"collection opens background")
	main._back()
	_check(main.front.visible and not main.custom.visible,"close customization")
	main._action("practice")
	_check(main.front.active=="practice","practice page")
	await _capture("practice")
	main.play._local()
	if await _until(func():return main.board.visible and main.state,"local game"):
		_check(main.state.step=="mulligan" or main.state.buttons.size()>0,"local opening")
		main.net._drop()
		_check(not main.net.online,"disconnect")
		await main._submit(main.state.suggested)
		_check(main.state.revision>0,"local offline action")
		await _capture("local")
		main._home()
	await _until(func():return main.net.online,"reconnected")
	main._action("battle")
	_check(not main.play.queued and main.front.active=="battle","enter match page without queue")
	await main.play._match()
	_check(main.play.queued,"matchmaking queued")
	await main.play.cancel_match()
	_check(not main.play.queued,"queue cancelled")
	main._back()
	main._action("friend")
	_check(main.front.active=="friend","separate friend page")
	await main.play._friend("",{"turnTimerLimit":300})
	if main.play.room:
		_check(str(main.play.room.roomCode).length()==8,"friend room")
		await main.play._select(main.play.deck)
		_check(main.play.room.friendDeckSelections.get(main.net.account)==main.play.deck.id and not main.play.room.friendReady.get(main.net.account),"room deck without automatic ready")
		await _capture("friend")
		await main.play.leave_room()
	else:
		_check(false,"friend room "+main.front.notice.text)
	main._back()
	main._action("store")
	await _capture("store")
	var before: int = int(main.front.profile.coins)
	await main.market._buy(1)
	_check(main.market.packs.size()==1,"pack purchase "+main.front.notice.text)
	_check(int(main.front.profile.coins)==before-10,"purchased one basic pack")
	await _capture("pack")
	main._back()
	main._back()
	main.front._account()
	var balance: Label = main.front.account_panel.find_child("CoinBalance",true,false)
	_check(balance and int(balance.text)==before-10,"account menu shows latest coins")
	main._back()
	main._action("sandbox")
	_check(main.sandbox.visible and main.sandbox.cards.size()==expected,"sandbox")
	main._back()
	_check(not main.sandbox.visible and main.front.visible and not main.front.active,"sandbox returns home")
	main._action("practice")
	await main.play._ai()
	if await _until(func():return main.board.visible and main.state,"AI game"):
		await _capture("ai")
		var id: String=main.game_id
		var current: Dictionary=await main.net.api("/api/games/current")
		_check(id==current.get("gameId"),"current game")
		main.net._drop()
		await _until(func():return main.net.online and not main.thinking,"AI reconnect")
		_check(main.game_id==id and main.board.visible,"same seat")
		if main.board.cinema.active:
			await main.board.cinema.finished
		main._submit([9999])
		await _until(func():return main.state.get("done",false),"surrender result")
		main._home()
	else:
		print(main.front.notice.text)
	# Suspend reconnects for the whole native match, including payment and CPU turns.
	main._action("practice")
	main.play._local()
	if await _until(func():return main.board.visible and main.state,"second local game"):
		main.net._drop()
		main.net.set_process(false)
		var stages := {}
		for i in 250:
			main.board.opening.skip()
			if main.board.cinema.active:
				main.board.cinema.skip_button.pressed.emit()
			var view: Dictionary = main.state
			stages[view.step] = true
			if view.done or view.get("error") or main.net.online:
				break
			await main._submit(view.suggested)
			await process_frame
		_check(not main.net.online and stages.has("done") and stages.has("payment") and stages.has("attack"),"entire offline battle %s"%str(stages))
		var other := preload("res://site_session.gd").new()
		root.add_child(other)
		other.site=main.net.site
		var login := await other.api("/api/login", {"username":"p5test","password":OS.get_environment("CROSSPLAY_PASSWORD")})
		_check(login.has("token") and main.net.authenticated and not main.net.online,"second login during disconnection")
		other.queue_free()
		main.net.set_process(true)
		await _until(func():return not main.net.authenticated and main.front.visible,"displaced client returns to login")
		main._back()
		main._action("practice")
		_check(not main.full.current and not main.play.deck and not main.board.visible,"expired client cannot resume")
	main.front.fields.username.text="p5guest"
	main.front.fields.password.text=OS.get_environment("CROSSPLAY_PASSWORD")
	await main.front._auth(false)
	if await _until(func():return main.net.online and main.play.deck and main.front.profile,"practice printing account"):
		await main.play.load_deck("p5guestohr")
		var post: Dictionary=await main.net.api("/api/deck-square/publish",{"deckId":"p5guestohr","tags":["P5-Search"]})
		_check(post.has("id"),"publish local deck")
		await main.market.square()
		main.market._filter("p5-search")
		_check(main.market.results.size()==1,"square case insensitive tag search")
		if main.market.results.size()==1:
			main.market._preview(main.market.results[0],0)
			_check(main.market.selected.id==post.get("id") and main.market.selected.cards.count("102050090:OHR")==3,"square preview keeps OHR count")
		main._back()
		main._back()
		main._action("practice")
		main.play._local()
		if await _until(func():return main.board.visible and main.state,"mixed deck local game"):
			main.net._drop()
			main.net.set_process(false)
			await main._submit(main.state.suggested)
			_check(main.full.current.deck.count("102050090:OHR")==3 and not main.net.online and main.state.revision>0,"all three local OHR copies offline")
	main.net.reset("test")
	_check(main.front.visible and not main.board.visible and not main.state and not main.net.account and not main.play.deck,"logout cleanup")
	await create_timer(.3).timeout
	quit(1 if failed else 0)
