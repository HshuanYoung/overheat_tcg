extends SceneTree

# Reproduce the six featured battles with the actual offline extension. The
# optional 60 Hz image sequence contains only rendered frames, not saved views.
const Match := preload("res://duel.tscn")
const Signature := preload("res://duel_signature.gd")
const UI := preload("res://duel_theme.gd")
const GAMES := [
	["102050090:SR", 20261213, 13, [[],[3],[],[4],[3],[2],[4],[12],[2],[1005],[12],[10000],[13],[],[25],[1005],[1],[8]]], # 赛利亚
	["101100342:SER", 20261213, 18, [[],[3],[],[4],[3],[2],[4],[12],[2],[1005],[12],[14],[27],[],[28],[27],[1],[28],[1005],[1]]], # 柯莉尔
	["105110445:SER", 20261214, 14, [[],[2],[3],[4],[2],[11],[4],[1005],[11],[12],[24],[],[1],[24],[1005],[1],[7]]], # 真理
	["104010449:SER", 20261213, 18, [[],[3],[],[4],[3],[2],[4],[12],[2],[1005],[12],[13],[27],[],[28],[27],[1],[28,3],[1005],[1],[8]]], # 风花
	["101140437:SER", 20261213, 18, [[],[3],[],[4],[3],[2],[4],[12],[2],[1005],[12],[14],[27],[],[28],[27],[1],[28,3],[1005],[1],[8]]], # 丝梅特
	["103000426:SER", 20261213, 16, [[],[3],[],[4],[3],[2],[4],[12],[2],[1005],[12],[15],[28],[],[1],[28,3],[1005],[1],[8]]], # 萨拉拉
]
var game
var frames := "--frames" in OS.get_cmdline_user_args()
var capture := frames or "--capture" in OS.get_cmdline_user_args()
var output := ProjectSettings.globalize_path("res://../../reports/P4-motion/verification/")
var sequence := ProjectSettings.globalize_path("res://../../build/p4-motion/frames/")
var counter := 0
var failures := 0

func _initialize() -> void:
	call_deferred("_run")

func _check(condition: bool, label: String) -> void:
	if not condition:
		failures += 1
		printerr("FAIL ", label)

func _hold(total: int, shot := "", at := -1) -> void:
	if not capture:
		return
	for i in total:
		await process_frame
		await RenderingServer.frame_post_draw
		if frames or i == at:
			var image := root.get_texture().get_image()
			if i == at:
				_check(image.save_png(output+shot+".png")==OK,"save "+shot)
			if frames:
				_check(image.save_jpg(sequence+"%05d.jpg"%counter,.98)==OK,"save frame")
				counter += 1

func _render(before: Dictionary, after: Dictionary, index: int, entering: bool) -> void:
	var key: String = GAMES[index][0]
	var kind := "enter" if entering else "leave"
	game.state = before
	game._resume()
	await _hold(10)
	game.state = after
	game._resume(before)
	var heroes: Array = game.board.flights.filter(func(f): return f.hero)
	_check(heroes.size() == 1, key+" featured "+kind)
	if heroes.size() != 1:
		return
	var f = heroes[0]
	_check(f.signature != null and f.signature.style == index, key+" style "+kind)
	_check(f.signature.closing != entering and f.change.card.uniqueId == key and f.change.kind == kind,
		key+" correct instance "+kind)
	await _hold(85 if entering else 58, key.left(9)+"-"+kind, 26 if entering else 13)
	if capture:
		_check(not is_instance_valid(f), "flight freed "+key+" "+kind)
		_check(game.board.flights.is_empty(), "batch released "+kind)
		_check(game.board.pieces.all(func(p): return p.modulate.a == 1), "restored "+kind)
	print("SIGNATURE ",key," ",kind," revision=",int(after.revision))

func _run() -> void:
	if capture:
		DirAccess.make_dir_recursive_absolute(output)
	if frames:
		DirAccess.make_dir_recursive_absolute(sequence)
	game = Match.instantiate()
	game.slot = "user://qa-signatures-"+str(OS.get_process_id())
	root.add_child(game)
	await process_frame
	var full = game.full
	_check(full.prepare(game.session.share_code("offline-plain")), "card catalog")
	game.board.faces = full.cards
	game.board.deck_title = "单卡试用"
	var coverage := [0,0,0,0,0,0]
	for card in full.cards.values():
		var theme := Signature.profile(card)
		if theme:
			_check(card.godMark and UI.face(card) != null, card.uniqueId+" art and mark")
			coverage[theme[0]] += 1
			_check(Signature.profile(card.merged({"godMark":false},true)).is_empty(),"removed mark")
	_check(coverage == [4,4,2,4,2,3], "catalog coverage "+str(coverage))
	for index in GAMES.size():
		var record: Array = GAMES[index]
		var cards: Array = full.starter.duplicate()
		cards[0] = record[0]
		var state: Dictionary = full._request({"op":"start","deck":cards,"practice":record[0],
			"opponent":full.starter,"seed":record[1],"order":"second","auto":true})
		for i in record[3].size():
			var before := state
			state = full._request({"op":"act","revision":before.revision,"ids":record[3][i]})
			_check(not state.get("error",""), "replay "+record[0]+" step "+str(i))
			if failures:
				break
			if i+1 == record[2] or i+1 == record[3].size():
				await _render(before, state, index, i+1==record[2])
		await process_frame
	game.board.stop_motion()
	print("SIGNATURES coverage=",coverage," frames=",counter," failures=",failures)
	quit(1 if failures else 0)
