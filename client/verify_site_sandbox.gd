extends SceneTree

const Sandbox := preload("res://site_sandbox.gd")
const UI := preload("res://duel_theme.gd")
var editor := Sandbox.new()
var files := {}
var payload := {}
var started := ""
var failures := 0
var shots := ""

func api(path: String, data: Variant = null, _verb := "") -> Dictionary:
	await process_frame
	if path==Sandbox.FILES:
		if data:
			var key := str(data.name)+".sbx"
			files[key]=data.sandbox.duplicate(true)
			return {"ok":true,"name":key}
		var list := []
		for key in files: list.append({"name":key})
		return {"files":list}
	if path.begins_with(Sandbox.FILES+"/"):
		return {"sandbox":files.get(path.get_file().uri_decode())}
	if path=="/api/games/sandbox/bot":
		payload=data.duplicate(true)
		return {"gameId":"sandbox_test"}
	return {"error":"unexpected request"}

func _initialize() -> void:
	call_deferred("_run")

func check(ok: bool, label: String) -> void:
	if not ok:
		printerr("FAIL ",label)
		failures+=1

func capture(key: String) -> void:
	if not shots: return
	await process_frame
	await RenderingServer.frame_post_draw
	check(root.get_texture().get_image().save_png(shots.path_join("sandbox-"+key+".png"))==OK,"capture")

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="):
			shots = arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
	UI.fonts()
	root.add_child(editor)
	var catalog := {}
	for pair in [["102050090:OHR","第二王女「赛利亚」"],["102050090:SR","第二王女「赛利亚」"],["102050090:OHR:adjusted","第二王女「赛利亚」"],["101100096:SR","女神的微笑「柯莉尔」"],["101100096:OHR","女神的微笑「柯莉尔」"],["105110115:OHR","阿卡迪亚圣女「真理」"],["103000334:PR","白色异兽「奇美拉」"],["103000334:UR","白色异兽「奇美拉」"],["105110115:SR","阿卡迪亚圣女「真理」"],["201000059:R","骑士的誓言"],["101140152:SR","未来先读「莉薇安」"],["102050145:SR","血焰督军「凯萨琳」"]]:
		catalog[pair[0]]={"uniqueId":pair[0],"name":pair[1],"type":"STORY" if str(pair[0]).begins_with("2") else "UNIT"}
	editor.setup(self,catalog)
	editor.start_game.connect(func(id): started=id)
	editor.open()
	await process_frame
	editor.doc.name="回合测试"
	editor._add("102050090:OHR:adjusted")
	editor._add("103000334:UR")
	editor._add("201000059:R")
	editor._move(-1)
	check(editor.doc.players.player.hand[1].cardRef=="201000059:R","reorder")
	await capture("main")
	editor._change_zone("opponent","unitZone")
	editor._select(4)
	editor._add("105110115:OHR")
	editor._exhaust()
	check(editor.doc.players.opponent.unitZone[4].isExhausted,"tap")
	editor._change_zone("player","erosionFront")
	editor._select(8)
	editor._add("102050090:SR")
	editor._flip()
	check(editor.doc.players.player.erosionFront[8]==null and editor.doc.players.player.erosionBack[8].displayState=="BACK_UPRIGHT","fixed slots")
	editor._settings()
	await capture("settings")
	editor.back()
	await editor._save()
	check(files.has("回合测试.sbx") and not editor.dirty,"cloud save")
	await editor._save()
	check(editor.modal!=null,"overwrite requires selection")
	editor.back()
	await editor._browse()
	await editor._read("回合测试.sbx")
	check(editor.doc.players.opponent.unitZone[4].isExhausted,"reload cloud")
	var local := "user://sandbox-test-%d.sbx"%OS.get_process_id()
	editor._local(local,true)
	var original := editor.doc.duplicate(true)
	editor._accept(editor.Format.empty())
	editor._local(local,false)
	check(editor.doc==original,"file round trip")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(local))
	var legacy := original.duplicate(true)
	legacy.players.player.hand=[{"id":"102050090"},{"uniqueId":"103000334"}]
	editor._load_data(legacy)
	check(editor.doc.players.player.hand[0].cardRef=="102050090:SR" and editor.doc.players.player.hand[1].cardRef=="103000334:UR","legacy ids")
	legacy.players.player.hand=[{"cardRef":"102050090:UNKNOWN"}]
	editor._load_data(legacy)
	check(editor.doc.players.player.hand[0].cardRef=="102050090:SR","reject unsupported printing without clobber")
	await editor._play()
	check(started=="sandbox_test" and payload.botDifficulty=="simple","new game")
	editor.hard=true
	await editor._play()
	check(payload.botDifficulty=="hard" and payload.sandbox.players.player.hand[0].cardRef=="102050090:SR","AI payload")
	editor.reset()
	check(editor.doc.is_empty() and not editor.visible,"logout clears editor")
	print("SANDBOX failures ",failures)
	quit(1 if failures else 0)
