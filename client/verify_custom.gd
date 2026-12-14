extends SceneTree

const UI := preload("res://duel_theme.gd")
const Custom := preload("res://site_custom.gd")
const Slots := preload("res://duel_slots.gd")
const Pile := preload("res://duel_pile.gd")
const Piece := preload("res://duel_piece.gd")

class Session extends Node:
	var authenticated := true
	var account := "fixture"
	var requests: Array = []
	var fail := false
	func api(path: String, data: Dictionary, verb: String) -> Dictionary:
		assert(path=="/api/user/profile" and verb=="PUT" and data.size()==1)
		requests.append(data)
		await get_tree().process_frame
		return {"error":"保存失败"} if fail else {"success":true}

class Lobby extends Control:
	signal action(key: String)
	var profile := {"favoriteBackId":"default","favoriteCardId":"fav_card","coins":137}

var session := Session.new()
var front := Lobby.new()
var custom := Custom.new()
var failures := 0
var shots := ""
var dest := ""

func _initialize() -> void:
	call_deferred("_run")

func _check(ok: bool, label: String) -> void:
	if not ok:
		printerr("FAIL: ",label)
		failures += 1

func _capture(label: String) -> void:
	if not shots: return
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(label+".png"))==OK,label)

func _click(name: String) -> void:
	await process_frame
	var control := custom.content.find_child(name,false,false) as Button
	if not control:
		_check(false,"Button missing "+name)
		return
	for down in [true,false]:
		var e := InputEventMouseButton.new()
		e.position = root.get_final_transform()*control.get_global_rect().get_center()
		e.global_position = e.position
		e.button_index = MOUSE_BUTTON_LEFT
		e.pressed = down
		e.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		root.push_input(e,false)
		await process_frame
	await process_frame

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="): shots = arg.trim_prefix("--capture=")
	UI.fonts()
	root.add_child(front)
	root.add_child(session)
	root.add_child(custom)
	front.action.connect(func(key):dest=key)
	custom.setup(session,front)
	custom.open("backs")
	_check(UI.BACKS.size()==5 and UI.RAY_CARDS.size()==6,"all artwork choices")
	for key in ["back_1","back_2","back_4","default","back_3"]:
		await _click("Use_"+key)
		_check(front.profile.favoriteBackId==key and session.requests.back()=={"favoriteBackId":key},"save "+key)
		var art := UI.back_art(key)
		_check(art.resource_path.ends_with(key+".jpg") if key!="default" else art==UI.CLASSIC,"source "+key)
		var pile := Pile.new()
		pile.setup(0,"deck",[],20,Vector2.ZERO,false)
		var piece := Piece.new()
		piece.setup({"faceDown":true},Rect2(0,0,110,160),false,"",false)
		_check(pile.face==UI.sleeve and piece.texture==UI.sleeve and Slots.BACK==UI.sleeve,"sleeves "+key)
		pile.free()
		piece.free()
	await _capture("collection-backs")
	session.fail = true
	await _click("Use_back_1")
	_check(front.profile.favoriteBackId=="back_3" and custom.notice.text=="保存失败","failed update")
	session.fail = false
	await _click("Tab_ray")
	_check(dest=="ray","switch tab")
	custom.open("ray")
	for key in ["fav_card_1","fav_card_3","fav_card_4","fav_card_5","fav_card","fav_card_2"]:
		await _click("Use_"+key)
		_check(front.profile.favoriteCardId==key and session.requests.back()=={"favoriteCardId":key},"background "+key)
		_check(front.profile.favoriteBackId=="back_3" and front.profile.coins==137,"preserve other fields")
	await _capture("collection-backgrounds")
	custom._choose("fav_card_5")
	custom._choose("fav_card_3")
	custom.close()
	session.account = "other"
	await process_frame
	_check(front.profile.favoriteCardId=="fav_card_2" and session.requests.size()==13,"ignore double click and stale response")
	UI.use_back("unknown")
	_check(UI.sleeve==UI.CLASSIC,"unknown back fallback")
	print("CUSTOM failures ",failures)
	quit(int(failures>0))
