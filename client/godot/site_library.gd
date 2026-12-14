extends "res://cloud_library.gd"

const Tabs := preload("res://collection_tabs.gd")
const C := preload("res://collection_ui.gd")
const Browser := preload("res://collection_cards.gd")
const SiteEditor := preload("res://site_editor.gd")

signal closed
signal tab_requested(key: String)
signal decks_changed

var profile := {}
var cards_page: Browser
var popup: Control
var busy := false
var generation := 0
var _balance_request := 0
var metadata_loaded := false
var refresh_on_return := false

func current() -> bool:
	# Collection requests use the HTTP login. A temporary Socket.IO outage
	# must not strand a draft in the saving state after the HTTP reply.
	return visible and not _owner.is_empty() and _owner==link.cloud.account

func open(starter: String, stock := false) -> void:
	if not link.can_select_deck():
		return
	generation+=1
	profile={}
	refresh_on_return=false
	super.open(starter,stock)
	if visible:
		_load_profile(generation)
		if not metadata_loaded:
			_load_metadata(generation)

func _load_profile(ticket: int) -> void:
	_balance_request+=1
	var request:=_balance_request
	var result: Dictionary=await link.api("/api/user/profile")
	if ticket!=generation or request!=_balance_request or not current():
		return
	if result.has("cardCrystals"):
		profile.cardCrystals=int(result.cardCrystals)
		var browser: Browser=editor.browser if editor else cards_page
		if is_instance_valid(browser) and browser.detail_ref and not browser.busy:
			browser.show_card(browser.detail_ref)
	else:
		C.toast(self,result.get("error","卡晶余额暂不可用"),C.ERROR)

func _load_metadata(ticket: int) -> void:
	# The local engine has all playable cards, but its public battle projection
	# omits alternate names and adjustment notes.
	var result: Dictionary=await link.api("/api/cards/meta")
	if ticket!=generation or not visible or not result.get("cards") is Array:
		return
	for row in result.cards:
		if row is Dictionary and catalog.cards.has(row.get("uniqueId")):
			var card: Dictionary=catalog.cards[row.uniqueId]
			for field_name in ["specialName","adjustmentDescription"]:
				if row.get(field_name):
					card[field_name]=row[field_name]
	metadata_loaded=true
	var browser: Browser=editor.browser if editor else cards_page
	if is_instance_valid(browser):
		browser.apply_filters(false)

func close(forced:=false) -> void:
	if not forced:
		if busy:
			return
		if is_instance_valid(popup) and popup.visible:
			_dismiss_popup()
			return
		if is_instance_valid(cards_page) and cards_page.close_detail():
			return
		if editor or (is_instance_valid(share) and share.visible):
			super.close(false)
			return
	generation+=1
	busy=false
	super.close(forced)
	cards_page=null
	popup=null
	profile={}
	if not forced:
		closed.emit()

func _switch_tab(key: String) -> void:
	if busy:
		return
	if key in ["backs","ray","pets"]:
		close(true)
		tab_requested.emit(key)
	elif inventory!=(key=="inventory"):
		inventory=key=="inventory"
		_refresh_collection()

func refresh_visible() -> void:
	if not current() or busy or loading or is_instance_valid(popup) or (is_instance_valid(share) and share.visible):
		return
	# Keep an unsaved draft, its revision and the player's current filters.
	var browser: Browser=editor.browser if editor else cards_page
	if not is_instance_valid(browser):
		_refresh_collection()
		return
	if browser.busy or (editor and editor.saving):
		return
	_load_profile(generation)
	var ticket := _balance_request
	var result: Dictionary=await link.api("/api/user/client-library")
	if not current() or ticket!=_balance_request or not is_instance_valid(browser) or browser.busy or not browser.is_visible_in_tree():
		return
	if result.get("inventory") is Dictionary:
		_inventory_counts.clear()
		_inventory_counts.merge(result.inventory)
		if editor:
			editor._tally()
			editor._refresh()
			refresh_on_return=true
		browser.apply_filters(false)
		if browser.detail_ref:
			browser.show_card(browser.detail_ref)

func _refresh_collection() -> void:
	if loading or busy or editor or not current():
		return
	_load_profile(generation)
	if not metadata_loaded:
		_load_metadata(generation)
	_refresh()

func _screen() -> void:
	UI.clear(self)
	cards_page=null
	popup=null
	UI.panel(self,UI.SCREEN,C.BG,Color.TRANSPARENT,0)
	Tabs.draw_bar(self,"inventory" if inventory else "library",close,_switch_tab)
	C.button(self,"刷新",Rect2(1428,22,131,59),_refresh_collection).disabled=loading
	if loading or error:
		UI.text(self,error if error else "加载中…",Rect2(180,340,1240,140),26,C.ERROR if error else C.MUTED,true,true)
		return
	if inventory:
		cards_page=Browser.new()
		add_child(cards_page)
		cards_page.setup(catalog.cards,_inventory_counts,profile,link)
		cards_page.inventory_changed.connect(_inventory_changed)
	else:
		C.button(self,"导入分享码",Rect2(1238,22,175,59),_share)
		_decks()
	if _notice:
		C.toast(self,_notice,C.CYAN)
		_notice=""

func _decks() -> void:
	var start:=C.button(self,"",Rect2(114,141,1372,98),_edit.bind({}),Color("2b1115"))
	start.add_theme_stylebox_override("normal",UI.style(Color("291215"),Color("782028"),15))
	C.line(start,"＋",Rect2(18,10,74,78),41,Color("f87171"),true,true)
	C.line(start,"创建新卡组",Rect2(99,18,866,62),27,Color.WHITE,true)
	C.line(start,"›",Rect2(1281,10,72,74),37,Color("f87171"),true,true)
	start.set_meta("action","新建")
	var viewer:=C.scroll(self,Rect2(114,258,1390,620),maxi(1,decks.size()*124))
	content=viewer.get_child(0)
	for index in decks.size():
		var deck: Dictionary=decks[index]
		var row:=C.button(content,"",Rect2(0,index*124,1372,110),_edit.bind(deck),C.CARD)
		row.set_meta("deck",deck.id)
		C.line(row,deck.title,Rect2(33,10,774,50),26,Color.WHITE,true)
		var label:="%d/50"%deck.count
		if not deck.refs:
			label+="   ·   草稿" if deck.count<50 and deck.editable else "   ·   "+str(deck.reason)
		elif deck.missing:
			label+="   ·   联机将替换 %d 张 OHR"%deck.missing
		C.line(row,label,Rect2(34,57,805,37),19,C.MUTED if deck.refs else UI.GOLD)
		_row_action(row,"删除",855,_confirm_delete.bind(deck),true)
		_row_action(row,"分享",1018,_share.bind(deck.code),not deck.refs.is_empty())
		_row_action(row,"发布",1181,_publish.bind(deck),not deck.refs.is_empty())

func _row_action(row: Button,label: String,x: int,action: Callable,enabled: bool) -> void:
	var color:=C.ERROR if label=="删除" else Color.WHITE
	var button:=C.button(row,label,Rect2(x,23,144,64),action,C.RED if label=="发布" else C.BUTTON,color)
	button.disabled=not enabled
	for state in ["normal","hover","pressed","disabled","focus"]:
		button.get_theme_stylebox(state).content_margin_left=31
	C.action_icon(button,label,Rect2(27,20,24,24),color if enabled else C.MUTED)

func _dismiss_popup() -> void:
	if is_instance_valid(popup):
		popup.hide()
		popup.queue_free()
	popup=null

func _confirm_delete(deck: Dictionary) -> void:
	popup=C.shade(self)
	UI.panel(popup,Rect2(412,233,776,422),C.CARD,C.EDGE,22)
	C.line(popup,"删除卡组？",Rect2(462,277,674,64),32,Color.WHITE,true)
	C.line(popup,deck.title,Rect2(462,351,674,57),26,Color.WHITE,true)
	C.line(popup,"删除后无法恢复。",Rect2(462,417,674,42),22,C.MUTED)
	C.button(popup,"取消",Rect2(462,520,316,76),_dismiss_popup)
	C.button(popup,"确认删除",Rect2(802,520,330,76),_delete_deck.bind(deck),C.RED)

func _write(path: String, data: Dictionary, method: String) -> Dictionary:
	var ticket:=generation
	busy=true
	_dismiss_popup()
	popup=C.shade(self)
	C.line(popup,"处理中…",Rect2(500,405,600,90),26,Color.WHITE,true,true)
	var result: Dictionary=await link.api(path,null if method=="GET" else data,method)
	if ticket!=generation or not visible:
		return {}
	busy=false
	_dismiss_popup()
	if not result:
		return {"error":"操作结果未确认，请刷新卡库。"}
	return result

func _publish(deck: Dictionary) -> void:
	if busy or not current() or not deck.refs or not deck.id:
		return
	var result:=await _write("/api/deck-square/publish",{"deckId":deck.id,"revision":deck.revision},"POST")
	if not result:
		return
	if result.get("published") or result.get("updated"):
		C.toast(self,"已更新广场套牌" if result.get("updated") else "已发布到套牌广场",C.CYAN)
	else:
		if int(result.get("statusCode",0)) in [404,409]:
			_refresh()
		C.toast(self,result.get("error","发布结果未确认。"),C.ERROR)

func _delete_deck(deck: Dictionary) -> void:
	if busy or not current() or not deck.id or not deck.revision:
		return
	var result:=await _write("/api/user/decks/"+str(deck.id).uri_encode(),{"revision":deck.revision},"DELETE")
	if not result:
		return
	if not result.get("success"):
		var code:=int(result.get("statusCode",0))
		var message:=str(result.get("error","删除结果未确认，请刷新卡库。"))
		if editor:
			editor.rejected(code,message)
		else:
			if code in [404,409]:
				_refresh()
			C.toast(self,message,C.ERROR)
		return
	if editor:
		editor.hide()
		editor=null
	_notice="已删除卡组"
	decks_changed.emit()
	_refresh(true)

func _edit(deck: Dictionary,recovered:={}) -> void:
	if not current() or loading or busy:
		return
	if deck and not deck.get("editable",false):
		C.toast(self,deck.get("reason","卡组当前不可编辑"),C.ERROR)
		return
	UI.clear(self)
	cards_page=null
	var working:=SiteEditor.new()
	editor=working
	add_child(working)
	working.source=catalog
	working.session=link
	working.account=profile
	working.saved_rows=decks
	working.leave.connect(_end_edit)
	working.save_requested.connect(_submit)
	working.deck_requested.connect(_edit)
	working.delete_requested.connect(_delete_deck)
	working.reload_requested.connect(_reload_deck)
	working.open(catalog.cards,_inventory_counts,deck,recovered)
	working.stock_changed.connect(_inventory_changed)

func _inventory_changed() -> void:
	_balance_request+=1
	refresh_on_return=true

func _end_edit() -> void:
	editor=null
	if refresh_on_return:
		refresh_on_return=false
		_refresh()
	else:
		_screen()

func _reload_deck(deck: Dictionary) -> void:
	if not editor or busy:
		return
	var result:=await _write("/api/user/client-library",{},"GET")
	if not result or not editor:
		return
	for row in result.get("decks",[]):
		if row.id==deck.id and row.get("editable"):
			var latest:=_update_row(row)
			_edit(latest)
			return
	C.toast(self,result.get("error","找不到原卡组，编辑内容已保留。"),C.ERROR)

func _update_row(row: Dictionary) -> Dictionary:
	var deck:={"id":row.id,"title":row.name,"revision":row.revision,"cards":row.cards.duplicate(true),
		"editable":true,"code":row.get("code",""),"count":row.cards.size(),"reason":row.get("reason",""),
		"missing":int(row.get("ohrReplacementCount",0)),"refs":[]}
	if row.get("usable") and deck.code:
		deck.refs=Array(link.codec.decode_code(deck.code))
	for index in decks.size():
		if decks[index].id==deck.id:
			decks[index]=deck
			return deck
	decks.push_front(deck)
	return deck

func _saved_deck(deck: Dictionary) -> void:
	if not current() or not editor or not editor.saving:
		return
	var request:=editor.pending
	if not deck.get("id") or not deck.get("revision") is String or deck.revision.length()!=64 or (
			deck.get("name")!=request.name or deck.get("cards")!=request.cards or (request.has("id") and request.id!=deck.id)):
		editor.rejected(0,"保存结果未确认，编辑内容已保留。")
		return
	editor.accept_saved(_update_row(deck))
	decks_changed.emit()
