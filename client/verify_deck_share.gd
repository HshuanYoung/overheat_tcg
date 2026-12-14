extends SceneTree

const UI := preload("res://duel_theme.gd")
const Catalog := preload("res://full_lobby.gd")
const Library := preload("res://cloud_library.gd")

class Session extends RefCounted:
	signal library_ready(data: Dictionary)
	@warning_ignore("unused_signal")
	signal library_error(text: String)
	@warning_ignore("unused_signal")
	signal deck_saved(deck: Dictionary)
	@warning_ignore("unused_signal")
	signal deck_error(code: int, text: String)
	var codec: Object
	var account := "fixture"
	var device := "fixture"
	var room := {}
	var saved := {}
	var cloud:
		get: return self
	func can_select_deck() -> bool: return true
	func library(_device: String) -> void:
		library_ready.emit({"decks":[],"inventory":{}})
	func save_deck(_device: String, payload: Dictionary) -> void:
		saved=payload
	func cancel() -> void: pass

var failed := false
var shots := ""

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, name: String) -> void:
	if not ok:
		failed=true
		printerr("FAIL: "+name)

func _capture(name: String) -> void:
	if not shots: return
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(name+".png"))==OK,"capture "+name)

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="):
			shots = arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
	UI.fonts()
	var lib := Library.new()
	var catalog := Catalog.new()
	root.add_child(catalog)
	root.add_child(lib)
	if not catalog.prepare(""):
		printerr("FAIL: native catalog")
		quit(1)
		return
	var session := Session.new()
	session.codec=catalog.engine
	lib.setup(session,catalog)
	lib.open("")
	var rare := "102050090:OHR:adjusted"
	var refs:=PackedStringArray([rare])
	for ref in catalog.cards:
		if not catalog.cards[ref].godMark and not str(ref).ends_with(":adjusted"):
			refs.append(ref)
			if refs.size()==50:
				break
	var code := str(catalog.engine.encode_code(refs))
	_check(code!="","native encoding")
	lib._share()
	lib.share.field.text="invalid"
	lib.share._import()
	_check(lib.share.visible and lib.share.notice.text!="" and not lib.editor,"reject invalid input")
	catalog.read_clipboard=func(): return " "+code+" "
	lib.share._paste()
	_check(lib.share.field.text==code,"paste and trim")
	await _capture("share-import")
	lib.share._import()
	_check(lib.editor!=null and lib.editor.dirty() and lib.editor.cards.size()==50,"editable draft")
	_check(lib.editor.counts.get(rare)==1 and session.saved.is_empty(),"OHR adjusted preserved without saving")
	_check(lib.editor.missing==1,"only OHR contributes to online replacement count")
	await _capture("share-draft")
	lib.editor._share()
	_check(lib.editor.share.field.text==code and not lib.editor.share.field.editable,"share from draft")
	await _capture("share-export")
	lib.close()
	_check(lib.editor!=null and not lib.editor.share.visible,"back closes share only")
	lib.editor._change(rare,-1)
	lib.editor._save()
	_check(not session.saved.has("id") and session.saved.cards.size()==49,"save modified draft as new deck")
	lib.close(true)
	await process_frame
	print("DECK SHARE failures ",int(failed))
	quit(1 if failed else 0)
