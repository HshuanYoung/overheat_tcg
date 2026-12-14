extends "res://cloud_editor.gd"

# Keep the existing draft, validation and versioned save protocol. The site
# editor only owns the working copy. Selection for play belongs to site_play.
const C := preload("res://collection_ui.gd")
const Browser := preload("res://collection_cards.gd")
const Collation := preload("res://deck_collation.gd")
const ACTIONS := ["新建","重命名","保存","清空","删除","打乱","排序","导入","分享"]

signal delete_requested(deck: Dictionary)
signal reload_requested(deck: Dictionary)
signal deck_requested(deck: Dictionary)
signal stock_changed

var session
var account: Dictionary
var saved_rows: Array
var browser: Browser
var narrow := false
var deck_view: ScrollContainer
var menu_buttons := {}
var header: Control
var initial_title := ""
var name_input: LineEdit

func open(all_cards: Dictionary, inventory: Dictionary, deck: Dictionary, recovered := {}) -> void:
	catalog=all_cards
	stock=inventory
	original=deck
	cards=recovered.get("cards",deck.get("cards",[])).duplicate(true)
	initial_title=deck.get("title","我的新卡组")
	title=recovered.get("title",initial_title)
	conflict=recovered.get("conflict",false)
	pending=recovered.get("pending",{}).duplicate(true)
	size=UI.SCREEN.size
	mouse_filter=Control.MOUSE_FILTER_STOP
	accepting_quit=get_tree().auto_accept_quit
	get_tree().auto_accept_quit=false
	guarding=true
	visibility_changed.connect(func():
		if not is_visible_in_tree():
			_release_guard())
	UI.panel(self,UI.SCREEN,C.BG,Color.TRANSPARENT,0)
	_tally()
	_layout(_is_narrow())
	dialog=UI.layer(self)
	dialog.mouse_filter=Control.MOUSE_FILTER_STOP
	dialog.hide()
	get_viewport().size_changed.connect(_resize)
	if recovered:
		_message("已导入，尚未保存" if recovered.get("imported") else "已恢复未保存的修改",C.CYAN)

func dirty() -> bool:
	return title!=initial_title or cards!=original.get("cards",[]) or not pending.is_empty()

func _is_narrow() -> bool:
	return OS.has_feature("android") or get_window().size.x<1100

func _resize() -> void:
	if not is_visible_in_tree() or narrow==_is_narrow() or browser.busy:
		return
	_layout(_is_narrow())

func _layout(small: bool) -> void:
	var previous: Dictionary={}
	if is_instance_valid(browser):
		previous=browser.filters.duplicate()
		for child in [browser,header,deck_view]:
			child.hide()
			child.queue_free()
	narrow=small
	header=UI.layer(self)
	deck_view=C.scroll(self,Rect2(16,107,1568 if narrow else 1005,778),1)
	list=deck_view.get_child(0)
	browser=Browser.new()
	add_child(browser)
	browser.filters=previous
	for entry in cards:
		browser.preferences[entry.id.left(9)]=entry.id.ends_with(":adjusted")
	browser.setup(catalog,stock,account,session,true,narrow)
	browser.add_requested.connect(_change.bind(1))
	browser.version_changed.connect(_version)
	browser.inventory_changed.connect(func():_tally();_refresh();stock_changed.emit())
	browser.drawer_closed.connect(func(): _drawer(false))
	if narrow:
		_drawer(false)
	if is_instance_valid(dialog):
		move_child(dialog,-1)
	if is_instance_valid(share):
		move_child(share,-1)
	_refresh()

func _drawer(value: bool) -> void:
	if not narrow:
		return
	browser.show()
	for child in browser.get_children():
		if child!=browser.detail:
			child.visible=value
	if value:
		browser.apply_filters(false)

func _message(text: String, tint:=UI.PALE) -> void:
	C.toast(self,text,tint)

func _actions() -> void:
	_refresh()

func _refresh() -> void:
	UI.clear(header)
	UI.panel(header,Rect2(0,0,1600 if narrow else 1040,94),Color("111114"),C.EDGE,0)
	C.button(header,"‹  返回",Rect2(18,18,117,58),back)
	var labels:={"":title if not original else "我的新卡组"}
	for deck in saved_rows:
		if deck.editable:
			labels[deck.id]=title if original.get("id")==deck.id else deck.title
	var id:=str(original.get("id",""))
	if id:
		labels.erase("")
	C.selector(header,Rect2(147,18,454 if narrow else 319,58),labels,id,_switch_deck)
	C.button(header,"☰  管理",Rect2(615 if narrow else 479,18,143,58),_manage,C.RED)
	var x:=783 if narrow else 640
	C.line(header,"%d/50  ·  神蚀 %d/10"%[cards.size(),marks],Rect2(x,15,252,63),20,Color.WHITE,true)
	var phase:="冲突" if conflict else ("需调整" if violation else ("草稿" if cards.size()<50 else "可用"))
	if dirty():
		phase+="  •"
	C.line(header,phase,Rect2(x+255,16,115,61),20,C.ERROR if violation or conflict else (UI.GOLD if cards.size()<50 else C.CYAN),true,true)
	if narrow:
		C.button(header,"搜索卡牌",Rect2(1354,16,219,62),_drawer.bind(true))
	browser.deck_counts=groups
	_deck()

func _deck() -> void:
	UI.clear(list)
	var columns:=8 if narrow else 10
	var width:=int(list.custom_minimum_size.x/columns)
	var height:=roundi(width*1.41)
	list.custom_minimum_size.y=maxi(1,ceili(cards.size()/float(columns))*height+5)
	var seen:={}
	for i in cards.size():
		var ref: String=cards[i].id
		var tile:=C.button(list,"",Rect2(i%columns*width+2,floori(i/float(columns))*height+5,width-8,height-9),browser.show_card.bind(ref),C.CARD)
		tile.set_meta("printing",ref)
		var image:=UI.picture(tile,UI.art(ref),Rect2(1,1,width-10,height-11))
		seen[ref]=int(seen.get(ref,0))+1
		if seen[ref]>_stock(ref):
			image.modulate=Color("939396")
			if catalog[ref].rarity=="OHR":
				UI.panel(tile,Rect2(0,height-41,width-8,31),Color("951c29e6"))
				C.line(tile,"联机替换",Rect2(0,height-41,width-8,30),16,Color.WHITE,true,true)
		if ref.ends_with(":adjusted"):
			UI.panel(tile,Rect2(0,0,44,26),Color("0e7490"))
			C.line(tile,"调整",Rect2(0,0,44,26),16,Color.WHITE,true,true)
		var remove:=C.button(tile,"×",Rect2(width-37,-2,32,32),_remove_at.bind(i),C.RED,Color.WHITE,23)
		remove.set_meta("remove",ref)

func _remove_at(index: int) -> void:
	if saving or dialog.visible or index<0 or index>=cards.size():
		return
	cards.remove_at(index)
	_tally()
	_refresh()

func _change(ref: String, delta: int) -> void:
	if saving or dialog.visible:
		return
	var before:=cards.size()
	super._change(ref,delta)
	if cards.size()>before:
		if browser.detail_ref:
			browser.show_card(browser.detail_ref)
		_message("%s    %d/4"%[catalog[ref].name,groups[ref.left(9)]],C.CYAN)
		deck_view.set_deferred("scroll_vertical",int(list.custom_minimum_size.y))

func _version(base: String, adjusted: bool) -> void:
	var next:=cards.duplicate(true)
	for entry in next:
		if entry.id.left(9)==base:
			var ref: String=entry.id.trim_suffix(":adjusted")+(":adjusted" if adjusted else "")
			if not catalog.has(ref):
				browser.preferences[base]=not adjusted
				_message("此稀有度没有对应版本",C.ERROR)
				return
			entry.id=ref
	cards=next
	_tally()
	_refresh()

func _modal(heading: String, text: String, y:=184) -> void:
	get_viewport().gui_release_focus()
	UI.clear(dialog)
	dialog.show()
	UI.panel(dialog,UI.SCREEN,Color("000000d4"),Color.TRANSPARENT,0)
	UI.panel(dialog,Rect2(345,y,910,470),C.CARD,C.EDGE,22)
	C.line(dialog,heading,Rect2(396,y+38,794,72),33,Color.WHITE,true)
	UI.text(dialog,text,Rect2(396,y+122,799,93),23,C.MUTED)

func _manage() -> void:
	UI.clear(dialog)
	dialog.show()
	menu_buttons.clear()
	UI.panel(dialog,UI.SCREEN,Color("000000da"),Color.TRANSPARENT,0)
	UI.panel(dialog,Rect2(465,94,670,712),C.CARD,C.EDGE,22)
	C.line(dialog,"管理卡组",Rect2(501,123,392,58),33,Color.WHITE,true)
	C.line(dialog,"%s   ·   %d/50   ·   神蚀 %d/10"%[title,cards.size(),marks],Rect2(501,181,526,39),20,C.MUTED,true)
	C.button(dialog,"×",Rect2(1034,131,61,61),_dismiss,C.BUTTON,Color.WHITE,29)
	var tones:=[UI.GREEN,Color("bef264"),Color.WHITE,UI.GOLD,C.ERROR,Color("c4b5fd"),Color("7dd3fc"),C.CYAN,Color("f0abfc")]
	for i in ACTIONS.size():
		var action: String=ACTIONS[i]
		var tile:=C.button(dialog,"",Rect2(501+i%3*204,243+floori(i/3.0)*177,190,162),_run_action.bind(action),C.RED if action=="保存" else C.BUTTON)
		tile.set_meta("action",action)
		menu_buttons[action]=tile
		tile.disabled=(action=="删除" and not original) or (action=="分享" and (cards.size()!=50 or not violation.is_empty()))
		var ink: Color=C.MUTED if tile.disabled else tones[i]
		C.action_icon(tile,action,Rect2(74,32,42,42),ink)
		C.line(tile,action,Rect2(0,86,190,52),24,ink,true,true)

func _run_action(action: String) -> void:
	if saving:
		return
	_dismiss()
	match action:
		"新建","重命名": _name_dialog(action)
		"保存":
			if conflict:
				_conflict("原卡组已变动。")
			elif violation:
				_message(violation,C.ERROR)
			else:
				_save()
		"清空": _confirm("清空卡组？","仅清空当前编辑内容，已保存的卡组保持不变。","确认清空",_clear_deck)
		"删除":
			if original:
				_confirm("删除卡组？","将永久删除《%s》，此操作无法撤销。"%original.title,"确认删除",delete_requested.emit.bind(original))
		"打乱":
			cards.shuffle()
			_refresh()
		"排序":
			cards.sort_custom(_compare)
			_refresh()
		"导入": _import_dialog()
		"分享": _share()

func _compare(a: Dictionary,b: Dictionary) -> bool:
	var left: Dictionary=catalog[a.id]
	var right: Dictionary=catalog[b.id]
	if left.godMark!=right.godMark:
		return left.godMark
	if left.type!=right.type:
		return Browser.TYPES.keys().find(left.type)<Browser.TYPES.keys().find(right.type)
	if left.cost!=right.cost:
		return left.cost<right.cost
	if left.name!=right.name:
		return Collation.less(left.name,right.name)
	return a.id<b.id

func _name_dialog(action: String) -> void:
	var create:=action=="新建"
	_modal(action+"卡组","")
	name_input=C.field(dialog,Rect2(397,325,805,72),"卡组名称","新卡组" if create else title,255)
	name_input.grab_focus()
	name_input.select_all()
	C.button(dialog,"取消",Rect2(397,501,195,77),_dismiss)
	if create:
		C.button(dialog,"保留卡牌并创建",Rect2(607,501,290,77),_name_confirmed.bind(true,true),C.BUTTON,C.CYAN)
		C.button(dialog,"清空卡牌并创建",Rect2(912,501,290,77),_name_confirmed.bind(true,false),C.RED)
	else:
		C.button(dialog,"确认重命名",Rect2(607,501,595,77),_name_confirmed.bind(false,false),C.RED)
		name_input.text_submitted.connect(func(_text):_name_confirmed(false,false))

func _name_confirmed(create: bool,keep: bool) -> void:
	var value:=name_input.text.strip_edges()
	if value.is_empty():
		_message("卡组名不能为空",C.ERROR)
		return
	_dismiss()
	if create:
		var copy:=cards.duplicate(true) if keep else []
		if keep:
			_replace(value,copy)
		else:
			_guard(_replace.bind(value,copy))
	else:
		title=value
		_refresh()

func _replace(value: String,entries: Array) -> void:
	original={}
	initial_title=""
	title=value
	cards=entries
	conflict=false
	pending={}
	_tally()
	browser.preferences.clear()
	for entry in cards:
		browser.preferences[entry.id.left(9)]=entry.id.ends_with(":adjusted")
	browser.apply_filters()
	_refresh()

func _clear_deck() -> void:
	cards=[]
	_tally()
	_refresh()

func _import_dialog() -> void:
	share=Share.new()
	add_child(share)
	share.imported.connect(func(entries): _guard(_replace.bind("导入的卡组",entries)))
	share.open(source)

func _confirm(heading: String, body: String, label: String, accepted: Callable) -> void:
	_modal(heading,body)
	C.button(dialog,"取消",Rect2(398,505,385,76),_dismiss)
	C.button(dialog,label,Rect2(806,505,395,76),func(): _dismiss(); accepted.call(),C.RED)

func _guard(callback: Callable) -> void:
	if not dirty():
		callback.call()
		return
	_confirm("放弃未保存的修改？","当前编辑内容将丢失。","放弃修改",callback)

func _switch_deck(id: String) -> void:
	if not id or id==original.get("id"):
		return
	_refresh()
	for deck in saved_rows:
		if deck.id==id and deck.editable:
			_guard(deck_requested.emit.bind(deck))
			return

func _copy_dialog() -> void:
	_modal("另存副本","")
	var proposed:=title.left(250)+"（副本）"
	if pending and not pending.has("id"):
		proposed=pending.name
	copy_field=C.field(dialog,Rect2(397,325,805,70),"卡组名称",proposed,255)
	C.button(dialog,"取消",Rect2(396,505,388,74),_dismiss)
	C.button(dialog,"保存副本",Rect2(806,505,396,74),_save.bind(true),C.RED)

func _conflict(text: String) -> void:
	conflict=true
	_refresh()
	_modal("卡组已变动",text+" 本地编辑已保留，重新读取将替换当前编辑内容。")
	C.button(dialog,"继续编辑",Rect2(397,505,243,74),_dismiss)
	C.button(dialog,"重新读取",Rect2(660,505,243,74),reload_requested.emit.bind(original))
	C.button(dialog,"另存副本",Rect2(923,505,279,74),_copy_dialog,C.RED)

func rejected(code: int, text: String) -> void:
	saving=false
	_dismiss()
	if original and code in [404,409]:
		_conflict(text)
	else:
		_message(text,C.ERROR)

func accept_saved(deck: Dictionary) -> void:
	saving=false
	conflict=false
	pending={}
	original=deck
	initial_title=deck.title
	title=initial_title
	_dismiss()
	_refresh()
	_message("卡组已保存" if cards.size()==50 else "草稿已保存",C.CYAN)

func back() -> void:
	if saving or browser.busy:
		return
	if is_instance_valid(share) and share.visible:
		share.dismiss()
	elif dialog.visible:
		_dismiss()
	elif browser.close_detail():
		return
	elif narrow and browser.view.visible:
		_drawer(false)
	else:
		_guard(leave.emit)
