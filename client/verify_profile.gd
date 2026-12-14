extends SceneTree

# Run only with the disposable local P5 fixture. This exercises real client
# writes and checks the results through the endpoints also used by the web UI.
const UI := preload("res://duel_theme.gd")
const PROFILE := "/api/user/profile"
var main
var failures := 0

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, label: String) -> bool:
	if ok:
		print("PASS: ",label)
	else:
		printerr("FAIL: ",label)
		failures += 1
	return ok

func _wait(test: Callable, label: String) -> bool:
	var deadline := Time.get_ticks_msec()+12000
	while not test.call() and Time.get_ticks_msec()<deadline:
		await create_timer(.04).timeout
	return _check(bool(test.call()),label)

func _run() -> void:
	var passphrase := OS.get_environment("CROSSPLAY_PASSWORD")
	if not passphrase or OS.get_environment("CROSSPLAY_PORT")!="33470":
		printerr("Local P5 test setup required.")
		quit(1)
		return
	main=load("res://main.tscn").instantiate()
	main.net.site="http://127.0.0.1:33470"
	root.add_child(main)
	main.front.fields.username.text="p5bob"
	main.front.fields.password.text=passphrase
	await main.front._auth(false)
	if not await _wait(func():return main.net.online and main.play.deck and main.front.profile,"fixture login"):
		quit(1)
		return
	await _appearance()
	await _decks()
	await _packs()
	main.net.reset()
	_check(UI.sleeve==UI.CLASSIC and not main.front.profile,"reset appearance on logout")
	await create_timer(.4).timeout
	print("PROFILE failures ",failures)
	quit(int(failures>0))

func _appearance() -> void:
	var coins := int(main.front.profile.coins)
	main._action("backs")
	await main.custom._choose("back_3")
	main.custom._switch("ray")
	await main.custom._choose("fav_card_2")
	main.custom._switch("pets")
	await main.custom._choose("sarara")
	var data: Dictionary=await main.net.api(PROFILE)
	_check(data.get("favoriteBackId")=="back_3" and data.get("favoriteCardId")=="fav_card_2" and data.get("coins")==coins,"client settings visible in web profile")
	_check(data.get("favoritePetId")=="sarara","save pet to account")
	main._back()
	await main.net.api(PROFILE,{"favoriteBackId":"back_4","favoriteCardId":"fav_card_1"},"PUT")
	await main._refresh()
	_check(main.front.profile.favoriteCardId=="fav_card_1" and UI.sleeve is AtlasTexture and UI.sleeve.atlas.resource_path.ends_with("back_4.jpg"),"web profile visible in client")
	_check(main.custom.selected_pet()=="sarara","pet survives a change to the back and background")
	main._action("practice")
	main.play._local()
	if await _wait(func():return main.board.visible and main.state,"practice with selected back"):
		_check(main.state.players[0].get("petId")=="sarara" and main.state.players[1].get("petId")=="truth","local practice uses selected pet and default opponent")
		await _capture("selected-back")
		main._home()

func _capture(label: String) -> void:
	var dir := OS.get_environment("P5_CAPTURE")
	if dir and DisplayServer.get_name()!="headless":
		await create_timer(.5).timeout
		await RenderingServer.frame_post_draw
		_check(root.get_texture().get_image().save_png(dir.path_join(label+".png"))==OK,label+" capture")

func _decks() -> void:
	main._action("library")
	var lib=main.library
	if not await _wait(func():return lib.visible and not lib.loading and lib.decks and lib.profile.has("cardCrystals"),"load decks and inventory"):
		return
	lib.profile.erase("cardCrystals")
	lib._refresh_collection()
	if not await _wait(func():return not lib.loading and lib.decks and lib.profile.has("cardCrystals"),"refresh missing balance"):
		return
	var source: Dictionary=lib.decks[0]
	lib._edit(source)
	var edit=lib.editor
	var browser=edit.browser
	var ref := "105110115:SR"
	var before := int(browser.stock.get(ref,0))
	browser.show_card(ref)
	await browser._trade(true)
	_check(browser.stock.get(ref)==before+1,"craft in detail")
	await browser._trade(false)
	var account: Dictionary=await main.net.api(PROFILE)
	_check(browser.stock.get(ref)==before and account.cardCrystals==lib.profile.cardCrystals,"decompose and refresh card crystals")
	browser.close_detail()
	var copy: Array=source.cards.duplicate(true)
	var last: Dictionary=copy.pop_back()
	edit._replace("临时卡组",copy)
	edit._save()
	if not await _wait(func():return not edit.saving and not edit.dirty() and edit.original.id!=source.id,"new 49-card draft"):
		return
	var id: String=edit.original.id
	_check(not edit.original.refs,"draft not playable")
	edit._change(last.id,1)
	edit._save()
	if not await _wait(func():return not edit.saving and not edit.dirty() and edit.original.refs.size()==50,"complete and save"):
		return
	var deck: Dictionary=edit.original
	_check(main.full.encode_code(PackedStringArray(deck.refs))==deck.code,"share code matches web catalog")
	edit.back()
	await _wait(func():return not lib.loading and not lib.editor,"back to collection")
	await lib._publish(deck)
	await lib._publish(deck)
	var square: Dictionary=await main.net.api("/api/deck-square")
	_check(square.get("posts",[]).filter(func(item):return item.name=="临时卡组").size()==1,"publish and update one post")
	var response: Dictionary=await main.net.api("/api/user/decks/"+id,{"name":"新名称","revision":deck.revision},"PUT")
	_check(response.get("success",false),"web edit")
	await lib._delete_deck(deck)
	await _wait(func():return not lib.loading,"refresh after conflict")
	var updated: Array=lib.decks.filter(func(row):return row.id==id and row.title=="新名称")
	if _check(updated.size()==1,"stale delete cannot remove changed deck"):
		await lib._delete_deck(updated[0])
		await _wait(func():return not lib.loading and lib.decks.all(func(row):return row.id!=id),"delete with current revision")
	main._back()
	await main._refresh()

func _packs() -> void:
	var coins := int(main.front.profile.coins)
	var total := int(main.front.profile.totalPacks)
	for kind in ["basic","prize"]:
		var library: Dictionary=await main.net.api("/api/user/client-library")
		var expected: Dictionary=library.inventory.duplicate()
		main.market.store(kind)
		await main.market._buy(50)
		if not _check(main.market.packs.size()==50,"50 "+kind+" packs"):
			return
		var stage=main.market.stage
		for group in main.market.packs:
			for item in group:
				expected[item.uniqueId]=int(expected.get(item.uniqueId,0))+1
		await _capture(kind+"-classic")
		stage.fast_finish()
		stage.fast_finish()
		_check(stage.highlights.size()==10,"10 highlights "+kind)
		var account: Dictionary=await main.net.api(PROFILE)
		var current: Dictionary=await main.net.api("/api/user/client-library")
		# JSON represents quantities as floats, the expected increments are integers.
		var mismatch := expected.keys().filter(func(ref):return int(current.inventory.get(ref,-1))!=int(expected[ref]))
		_check(not mismatch and current.inventory.size()==expected.size(),"all received cards in inventory "+kind)
		if mismatch:
			var ref: String=mismatch[0]
			printerr(ref," expected ",expected[ref]," got ",current.inventory.get(ref,-1))
		_check(account.packsSinceSR==main.front.profile.packsSinceSR and account.packsSinceUR==main.front.profile.packsSinceUR,"pity counters "+kind)
		coins-=500 if kind=="basic" else 1000
		_check(int(account.coins)==coins and int(main.front.profile.coins)==coins and int(account.totalPacks)==total+50,"one purchase and correct pity "+kind)
		main._back()
		main._back()
		await main._refresh()
