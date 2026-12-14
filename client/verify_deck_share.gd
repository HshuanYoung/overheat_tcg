extends SceneTree

const UI := preload("res://duel_theme.gd")
const Catalog := preload("res://full_lobby.gd")
const Library := preload("res://site_library.gd")
const Collation := preload("res://deck_collation.gd")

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
	var rows := []
	var inventory := {}
	var posted := {}
	var calls := []
	var balance := 2100
	var fail_code := 0
	var cloud:
		get: return self
	func can_select_deck() -> bool: return true
	func library(_device: String) -> void:
		library_ready.emit({"decks":rows,"inventory":inventory.duplicate()})
	func api(path: String, data: Variant=null, method:="") -> Dictionary:
		calls.append([path,data,method])
		if fail_code:
			return {"error":"测试冲突","statusCode":fail_code}
		match path:
			"/api/user/profile": return {"cardCrystals":balance}
			"/api/user/client-library": return {"decks":rows,"inventory":inventory}
			"/api/cards/meta": return {"cards":[{"uniqueId":"102050090:SR","specialName":"测试特殊名"}]}
			"/api/deck-square/publish":
				if data.get("revision")!=rows[0].revision: return {"error":"卡组已更新","statusCode":409}
				var exists:=posted.has(data.deckId)
				posted[data.deckId]=true
				return {"updated":exists,"published":not exists}
			"/api/user/craft","/api/user/decompose":
				var step:=1 if path.ends_with("craft") else -1
				inventory[data.cardId]=int(inventory.get(data.cardId,0))+step
				balance+=-80 if step>0 else 20
				return {"success":true,"newCardCrystals":balance,"newQuantity":inventory[data.cardId]}
		if method=="DELETE":
			for d in rows:
				if path.ends_with("/"+d.id) and data.revision==d.revision:
					rows.erase(d)
					return {"success":true}
		return {"error":"unhandled fixture"}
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
	await process_frame
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(name+".png"))==OK,"capture "+name)

func _button(parent: Node,label: String) -> Button:
	for b in parent.find_children("*","Button",true,false):
		if b.visible and b.is_visible_in_tree() and b.text==label:
			return b
	_check(false,"missing "+label)
	return null

func _press(parent: Node,label: String) -> void:
	var b:=_button(parent,label)
	if b and not b.disabled:
		b.pressed.emit()
	else:
		_check(false,"disabled "+label)

func _tap(center: Vector2) -> void:
	for flag in [true,false]:
		var event:=InputEventMouseButton.new()
		event.position=root.get_final_transform()*center
		event.global_position=event.position
		event.button_index=MOUSE_BUTTON_LEFT
		event.pressed=flag
		event.button_mask=MOUSE_BUTTON_MASK_LEFT if flag else 0
		root.push_input(event,false)
		await process_frame

func _touch(button: Button) -> void:
	await process_frame
	var point:=root.get_final_transform()*button.get_global_rect().get_center()
	for down in [true,false]:
		var event:=InputEventScreenTouch.new()
		event.position=point
		event.pressed=down
		Input.parse_input_event(event)
		await process_frame
	await process_frame
	await process_frame

func _site(lib: Library,session: Session,refs: PackedStringArray,code: String) -> void:
	var complete:={"name":"白银之誓","id":"deck-1","editable":true,"revision":"a".repeat(64),
		"usable":true,"code":code,"count":50,"cards":Array(refs).map(func(ref):return {"id":ref})}
	var short:=complete.duplicate(true)
	short.merge({"name":"钢铁阵线","id":"deck-2","count":49,"code":"","usable":false},true)
	short.cards.pop_back()
	session.rows=[complete,short]
	session.inventory={"102050090:SR":2}
	lib.open("")
	await process_frame
	await _capture("decks")
	_check(lib.decks[0].refs.size()==50 and not lib.decks[1].refs,"playable and draft")
	_check(_button(lib.content.get_child(1),"发布").disabled and _button(lib.content.get_child(1),"分享").disabled,"draft actions locked")
	await _tap(Vector2(1198,308))
	_check(lib.share!=null and lib.share.visible and not lib.editor,"share action stays in list")
	if lib.share:
		lib.close()
	await _tap(Vector2(1198,432))
	_check(not lib.editor,"disabled share does not open another view")
	_press(lib.content.get_child(0),"发布")
	_press(lib.content.get_child(0),"发布")
	_check(session.posted.size()==1 and lib.editor==null,"publish same id twice without opening editor")
	_press(lib.content.get_child(0),"删除")
	_check(session.rows.size()==2 and lib.popup.visible,"delete waits for confirmation")
	lib.close()
	await _tap(Vector2(309,307))
	_check(lib.editor!=null,"click list row to edit")
	if not lib.editor:
		return
	var edit=lib.editor
	await _capture("deck-editor")
	_check(edit.cards.size()==50 and not edit.dirty(),"clean full deck")
	edit._manage()
	_check(edit.menu_buttons.keys()==["新建","重命名","保存","清空","删除","打乱","排序","导入","分享"],"nine manage actions")
	await _capture("deck-menu")
	edit.menu_buttons["清空"].pressed.emit()
	_check(edit.cards.size()==50,"clear waits for confirmation")
	_press(edit.dialog,"确认清空")
	_check(edit.cards.is_empty() and session.rows[0].cards.size()==50,"clear leaves saved copy")
	await _capture("deck-empty")
	for l in edit.find_children("*","Label",true,false):
		if l.is_visible_in_tree():
			_check("点卡" not in l.text and "从右" not in l.text and "从左" not in l.text and "最多" not in l.text,"no card instructions")
	if not edit.narrow:
		await _tap(Vector2(1520,421))
		_check(edit.cards.size()==1 and not edit.browser.detail_ref,"plus adds exactly one card")
		await _tap(Vector2(97,126))
		_check(edit.cards.is_empty() and not edit.browser.detail_ref,"remove button does not show detail")
	edit._switch_deck("deck-2")
	_check(edit.dialog.visible,"switch deck guard")
	_press(edit.dialog,"取消")
	_check(lib.editor==edit and edit.original.id=="deck-1","cancel preserves editor")
	edit._run_action("重命名")
	edit.name_input.text="圣女真理"
	_press(edit.dialog,"确认重命名")
	_check(edit.title=="圣女真理" and session.rows[0].name=="白银之誓","rename stays local")
	edit._run_action("新建")
	edit.name_input.text="我的练习"
	_press(edit.dialog,"保留卡牌并创建")
	_check(not edit.original and edit.title=="我的练习","new copy detached")
	edit.browser.set_filter("测试特殊名","query")
	_check(edit.browser.matches.size()==1,"special name search")
	var test_card: Dictionary=edit.catalog["102050090:SR"]
	for key in ["cost","type","damage","power","pack","color","rarity","ownership","faction"]:
		var value:="owned" if key=="ownership" else (str(int(test_card[key])) if key in ["cost","damage","power"] else str(test_card[key]))
		edit.browser.set_filter(value,key)
		_check(edit.browser.matches.size()==1,"compound filter "+key)
	edit.browser.set_filter("missing","ownership")
	_check(edit.browser.matches.is_empty(),"unowned filter")
	edit.browser.reset_filters()
	edit._change("102050090:SR",1)
	edit._change("102050090:OHR",1)
	edit.browser.switch_version("102050090:SR",true)
	_check(edit.cards==[{"id":"102050090:SR:adjusted"},{"id":"102050090:OHR:adjusted"}],"switch mixed rarities together")
	edit._change("102050090:SR:adjusted",1)
	edit._change("102050090:SR:adjusted",1)
	edit._change("102050090:SR:adjusted",1)
	_check(edit.cards.size()==4,"reject fifth card")
	edit._remove_at(1)
	_check(edit.cards.size()==3 and not edit.counts.has("102050090:OHR:adjusted"),"remove specific copy")
	edit.browser.show_card("102050090:SR:adjusted")
	if shots:
		await create_timer(2.5).timeout
	await _capture("deck-detail")
	session.inventory["102050090:SR"]=5
	await edit.browser._trade(true)
	_check(lib.profile.cardCrystals==2020 and edit._stock("102050090:SR")==6,"craft respects changes from web and shared printing")
	session.inventory["102050090:SR"]=3
	await edit.browser._trade(false)
	_check(lib.profile.cardCrystals==2040 and edit._stock("102050090:SR")==2,"decompose updates stock and balance")
	edit.back()
	edit._clear_deck()
	for ref in edit.catalog:
		if edit.catalog[ref].godMark and not str(ref).ends_with(":adjusted"):
			edit._change(ref,1)
			if edit.cards.size()==10:
				edit._change(ref,1)
				break
	_check(edit.marks==10 and edit.cards.size()==10,"reject eleventh mark")
	edit._run_action("打乱")
	edit._run_action("排序")
	_check(edit.cards.size()==10 and edit.cards[0].id in edit.catalog,"sort and shuffle retain cards")
	edit._layout(true)
	_check(not edit.browser.view.visible,"narrow drawer starts closed")
	await _touch(_button(edit,"搜索卡牌"))
	_check(edit.browser.view.visible,"narrow drawer opens")
	if shots:
		await create_timer(2.5).timeout
	await _capture("deck-narrow")
	edit.back()
	_check(not edit.browser.view.visible,"narrow back closes drawer")
	edit.back()
	_check(edit.dialog.visible,"unsaved guard")
	_press(edit.dialog,"放弃修改")
	await process_frame
	lib._edit(lib.decks[1])
	edit=lib.editor
	edit.title="旧版本"
	edit._run_action("保存")
	_check(session.saved.id=="deck-2" and session.saved.cards.size()==49,"save draft")
	session.deck_error.emit(409,"卡组已变动")
	_check(edit.conflict and edit.cards.size()==49 and edit.dialog.visible,"conflict retains local copy")
	_press(edit.dialog,"重新读取")
	_check(lib.editor.title=="钢铁阵线" and not lib.editor.dirty(),"reload current revision")
	lib.editor._run_action("删除")
	session.fail_code=409
	_press(lib.editor.dialog,"确认删除")
	_check(lib.editor.conflict and lib.editor.cards.size()==49,"stale delete retains edited contents")
	session.fail_code=0
	_press(lib.editor.dialog,"另存副本")
	_press(lib.editor.dialog,"保存副本")
	_check(not session.saved.has("id") and not session.saved.has("revision"),"save as copy creates new id")
	var copy:=short.duplicate(true)
	copy.id="copy"
	copy.name=session.saved.name
	session.rows.push_front(copy)
	session.deck_saved.emit(copy)
	_check(not lib.editor.dirty() and lib.editor.original.id=="copy","save keeps editor open")
	lib.editor._run_action("删除")
	_press(lib.editor.dialog,"确认删除")
	_check(not lib.editor and lib.decks.size()==2,"confirmed delete refreshes list")
	lib._switch_tab("inventory")
	_check(lib.cards_page.matches.size()>600,"all printings visible")
	await _capture("collection-cards")
	lib.cards_page.set_filter("owned","ownership")
	_check(lib.cards_page.matches.size()==1,"ownership filter in collection")
	lib.cards_page.show_card("102050090:OHR")
	var count:=session.calls.size()
	await lib.cards_page._trade(true)
	_check(session.calls.size()==count,"OHR never tradable")
	lib.close()
	_check(lib.visible and not lib.cards_page.detail_ref,"back closes detail")
	lib.close()
	_check(not lib.visible,"collection back")
	lib.open("")
	await _tap(Vector2(350,188))
	_check(lib.editor and lib.editor.cards.is_empty() and not lib.editor.original,"empty deck from new button")
	if lib.editor:
		await _capture("deck-new")
		lib.editor._run_action("导入")
		lib.editor.share.field.text=code
		lib.editor.share._import()
		_check(lib.editor.cards.size()==50 and lib.editor.dirty() and not lib.editor.original,"import menu creates new draft")
		lib.editor._run_action("分享")
		_check(lib.editor.share.field.text==code,"share menu preserves printing")
	lib.close(true)

func _run() -> void:
	_check(Collation.less("阿","白") and Collation.less("白","真理") and Collation.less("真","真理"),"web Chinese collation")
	_check(Collation.less("白","🃏") and Collation.less("🃏","🂮")==false,"unknown glyph fallback")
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
	var fixture: PackedStringArray=catalog.engine.decode_code("GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw")
	var current:=catalog.encode_code(fixture)
	_check(not catalog.select_site_catalog(655) and catalog.cards.size()==657,"reject unknown release")
	_check(catalog.select_site_catalog(654) and not catalog.cards.has("103000082:OHR"),"earlier station hides newer cards")
	var earlier:=catalog.encode_code(fixture)
	_check(earlier!="" and current!=earlier and catalog.engine.decode_code(earlier)==fixture,"earlier share-code directory")
	_check(catalog.select_site_catalog(657) and catalog.cards.has_all(Catalog.SECOND_OHR) and catalog.encode_code(fixture)==current,"restore current catalog")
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
	lib._interrupted.clear()
	await _site(lib,session,refs,code)
	await process_frame
	print("DECK SHARE failures ",int(failed))
	quit(1 if failed else 0)
