extends Control

# A working copy is always separate from the lobby's selected share code.
const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Piece := preload("res://duel_piece.gd")
const Catalog := preload("res://full_lobby.gd")
const Share := preload("res://deck_share.gd")
const BROWSE_PAGE := 10
const LIST_PAGE := 6

signal save_requested(request: Dictionary)
signal inspect(card: Dictionary)
signal leave

var catalog: Dictionary
var source: Catalog
var share: Share
var stock: Dictionary
var original: Dictionary
var cards: Array
var title := ""
var conflict := false
var saving := false
var pending := {}
var counts := {}
var versions := {}
var groups := {}
var marks := 0
var missing := 0
var violation := ""
var query := ""
var kind := ""
var tone := ""
var rarity := ""
var owned_only := false
var marked_only := false
var matches: Array
var page := 0
var list_page := 0
var name_field: LineEdit
var search_field: LineEdit
var copy_field: LineEdit
var save_button: Button
var copy_button: Button
var summary: Control
var browse: Control
var list: Control
var filters: Control
var dialog: Control
var status: Label
var accepting_quit := true
var guarding := false

func open(all_cards: Dictionary, inventory: Dictionary, deck: Dictionary, recovered := {}) -> void:
	catalog = all_cards
	stock = inventory
	original = deck
	cards = recovered.get("cards",deck.get("cards",[])).duplicate(true)
	title = recovered.get("title",deck.get("title",""))
	conflict = recovered.get("conflict",false)
	pending = recovered.get("pending",{})
	size = UI.SCREEN.size
	mouse_filter = Control.MOUSE_FILTER_STOP
	accepting_quit = get_tree().auto_accept_quit
	get_tree().auto_accept_quit = false
	guarding=true
	visibility_changed.connect(func():
		if not is_visible_in_tree():
			_release_guard())
	UI.panel(self,UI.SCREEN.grow(4),UI.DEEP)
	UI.panel(self,Rect2(-3,-4,1606,100),Color("0e2333"),UI.LINE)
	UI.button(self,"返回卡库",Rect2(30,15,159,65),back)
	name_field = _field(self,Rect2(206,15,489,65),title,"输入卡组名称",255)
	name_field.text_changed.connect(func(value): title=value; _actions())
	summary = UI.layer(self)
	copy_button = UI.button(self,"另存为",Rect2(1160,15,172,65),_copy_dialog)
	copy_button.visible = not original.is_empty()
	save_button = UI.button(self,"保存",Rect2(1347,15,219,65),_save,UI.GOLD,26)
	search_field = _field(self,Rect2(32,116,458,64),"","搜索名称、编号、效果、稀有度",80)
	search_field.text_changed.connect(_search)
	filters=UI.layer(self)
	browse=UI.layer(self)
	list=UI.layer(self)
	status=UI.text(self,"",Rect2(34,834,1534,56),21,UI.PALE,false,true)
	dialog = UI.layer(self)
	dialog.mouse_filter=Control.MOUSE_FILTER_STOP
	dialog.hide()
	_tally()
	_filters()
	_filter()
	_refresh()
	if recovered.get("imported",false):
		_message("已导入 50 张牌，可修改名称和卡牌。保存后才会新建卡组。",UI.GREEN)
	elif recovered:
		_message("已恢复未保存的编辑内容。提交前请核对名称和卡牌。",UI.GOLD)

func _release_guard() -> void:
	if guarding:
		guarding=false
		get_tree().auto_accept_quit = accepting_quit

func _exit_tree() -> void:
	_release_guard()

func _notification(what: int) -> void:
	if what==NOTIFICATION_WM_CLOSE_REQUEST and is_visible_in_tree():
		back()

func dirty() -> bool:
	return title!=original.get("title","") or cards!=original.get("cards",[]) or not pending.is_empty()

func snapshot() -> Dictionary:
	return {"original":original,"title":title,"cards":cards,"conflict":conflict,"pending":pending}

func _field(parent: Control, box: Rect2, value: String, hint: String, limit: int) -> LineEdit:
	var edit := LineEdit.new()
	edit.add_theme_font_override("font",UI.body)
	edit.add_theme_font_size_override("font_size",23)
	for key in ["normal","focus"]:
		var shape := UI.style(Color("081927"),UI.GREEN if key=="focus" else UI.LINE,11,2)
		shape.content_margin_left=15
		shape.content_margin_right=13
		edit.add_theme_stylebox_override(key,shape)
	edit.max_length=limit
	edit.placeholder_text=hint
	edit.text=value
	edit.clear_button_enabled=true
	edit.text_submitted.connect(func(_value):edit.release_focus())
	UI.place(parent,edit,box)
	return edit

func _message(text: String, tint:=UI.PALE) -> void:
	status.text=text
	status.add_theme_color_override("font_color",tint)

func _actions() -> void:
	save_button.text="保存卡组" if cards.size()==50 else "保存草稿"
	save_button.disabled=saving or conflict or not title.strip_edges() or not violation.is_empty() or (not dirty() and not original.is_empty())
	copy_button.disabled=saving or not violation.is_empty()
	if violation:
		_message(violation,UI.RED)
		return
	if conflict:
		_message("原卡组已变动，编辑内容仍保留。请另存为新卡组。",UI.GOLD)
	elif not title.strip_edges():
		_message("在顶部填写卡组名称。未满 50 张也能保存为草稿。")
	else:
		_message("同编号合计最多 4 张，原版与调整版不能混用。普通版可自由使用，联机时未持有的 OHR 自动以普通版出战。")

func _stock(ref: String) -> int:
	return int(stock.get(ref.trim_suffix(":adjusted"),0))

func _tally() -> void:
	counts={}
	versions={}
	groups={}
	marks=0
	missing=0
	violation=""
	for entry in cards:
		var ref: String = entry.id
		var base := ref.left(9)
		var reason:=_why(ref,true)
		if reason:
			violation=reason
		counts[ref]=int(counts.get(ref,0))+1
		versions[base]=ref.ends_with(":adjusted")
		groups[base]=int(groups.get(base,0))+1
		if catalog[ref].godMark:
			marks+=1
		if catalog[ref].rarity=="OHR" and counts[ref]>_stock(ref):
			missing+=1

func _why(ref: String, counting:=false) -> String:
	var base:=ref.left(9)
	if versions.has(base) and versions[base]!=ref.ends_with(":adjusted"):
		return "原版和调整版不能混用。请先移除卡组中同编号的另一版本。"
	if int(groups.get(base,0))>=4:
		return "同编号的不同稀有度合计最多 4 张。"
	if catalog[ref].godMark and marks>=10:
		return "神蚀卡最多 10 张。"
	if not counting and cards.size()>=50:
		return "卡组已满 50 张，请先移除一张。"
	return ""

func _change(ref: String, delta: int) -> void:
	if saving or dialog.visible:
		return
	if delta>0:
		var reason:=_why(ref)
		if reason:
			_message(reason,UI.RED)
			return
		cards.append({"id":ref})
		list_page=floori(counts.keys().find(ref)/float(LIST_PAGE)) if counts.has(ref) else floori(counts.size()/float(LIST_PAGE))
	else:
		# Remove the most recently added, unskinned copy first.
		var index:=-1
		for i in range(cards.size()-1,-1,-1):
			if cards[i].id==ref:
				if not cards[i].get("skinEnabled",false):
					index=i
					break
				if index<0:
					index=i
		if index<0:
			return
		cards.remove_at(index)
	_tally()
	_refresh()

func _refresh() -> void:
	UI.clear(summary)
	UI.text(summary,"%d / 50 张" % cards.size(),Rect2(707,14,170,66),27,UI.GREEN if cards.size()==50 else UI.ICE,true,true)
	UI.text(summary,"神蚀 %d / 10" % marks,Rect2(878,14,167,66),22,UI.GOLD if marks else UI.PALE,true,true)
	UI.text(summary,"缺 %d OHR" % missing if missing else "",Rect2(1045,14,112,66),19,UI.GOLD,true,true)
	_grid()
	_deck()
	_actions()

func _filters() -> void:
	UI.clear(filters)
	var x := 506
	for key in Catalog.TYPES:
		UI.button(filters,Catalog.TYPES[key],Rect2(x,116,115,64),_switch.bind("kind",key),UI.GREEN if kind==key else Color.TRANSPARENT,22)
		x+=125
	x=32
	for key in ["","WHITE","RED","GREEN","BLUE","YELLOW"]:
		var caption: String = Board.COLORS[key]+"色" if key else "全色"
		var tint: Color = Piece.TONES.get(key,UI.GREEN)
		UI.button(filters,caption,Rect2(x,194,74,56),_switch.bind("tone",key),tint if tone==key else Color.TRANSPARENT,20)
		x+=83
	UI.button(filters,rarity if rarity else "稀有度",Rect2(532,194,146,56),_rarities,UI.GOLD if rarity else Color.TRANSPARENT,20)
	UI.button(filters,"仅神蚀",Rect2(689,194,141,56),_switch.bind("marked",not marked_only),UI.GOLD if marked_only else Color.TRANSPARENT,20)
	UI.button(filters,"仅已拥有",Rect2(841,194,155,56),_switch.bind("owned",not owned_only),UI.GOLD if owned_only else Color.TRANSPARENT,20)

func _rarities() -> void:
	_modal("选择稀有度","不同稀有度分别统计库存，同编号合计最多加入 4 张。")
	var values:=[""]
	for card in catalog.values():
		if card.rarity not in values:
			values.append(card.rarity)
	for i in range(values.size()):
		var value: String=values[i]
		var box:=Rect2(404+(i%5)*160,391+floori(i/5.0)*74,148,63)
		UI.button(dialog,value if value else "全部",box,_switch.bind("rarity",value),UI.GREEN if rarity==value else Color.TRANSPARENT)
	UI.button(dialog,"返回",Rect2(1035,226,158,62),_dismiss)

func _switch(key: String, value: Variant) -> void:
	match key:
		"kind": kind=value
		"tone": tone=value
		"rarity":
			rarity=value
			_dismiss()
		"owned": owned_only=value
		"marked": marked_only=value
	_filters()
	_filter()
	_grid()

func _search(text: String) -> void:
	query=text
	_filter()
	_grid()

func _filter() -> void:
	page=0
	matches=[]
	var needle:=query.strip_edges().to_lower()
	for ref in catalog:
		var card: Dictionary=catalog[ref]
		if (kind and card.type!=kind) or (tone and card.color!=tone) or (rarity and card.rarity!=rarity):
			continue
		if (owned_only and _stock(ref)<=0) or (marked_only and not card.godMark):
			continue
		if needle:
			var terms: String="%s %s %s %s %s" % [card.name,ref,card.pack,card.faction,card.desc]
			if str(ref).ends_with(":adjusted"):
				terms+=" 调整版"
			if needle not in terms.to_lower():
				continue
		matches.append(ref)

func _page(delta: int, deck: bool) -> void:
	if deck:
		list_page+=delta
		_deck()
	else:
		page+=delta
		_grid()

func _pager(parent: Control, deck: bool, index: int, pages: int, x: int, width: int) -> void:
	UI.button(parent,"上一页",Rect2(x,774,130,56),_page.bind(-1,deck),Color.TRANSPARENT,20).disabled=index<=0
	UI.text(parent,"%d / %d" % [index+1,pages],Rect2(x+130,774,width-260,56),21,UI.PALE,true,true)
	UI.button(parent,"下一页",Rect2(x+width-130,774,130,56),_page.bind(1,deck),Color.TRANSPARENT,20).disabled=index+1>=pages

func _adjust(parent: Control, ref: String, x: int, y: int, width: int) -> void:
	var qty:=int(counts.get(ref,0))
	var minus := UI.button(parent,"−",Rect2(x,y,65,57),_change.bind(ref,-1),Color.TRANSPARENT,32)
	minus.disabled=not qty
	minus.set_meta("remove",ref)
	UI.text(parent,str(qty),Rect2(x+65,y,width-130,57),23,UI.GOLD if qty else UI.PALE,true,true)
	var plus:=UI.button(parent,"+",Rect2(x+width-65,y,65,57),_change.bind(ref,1),UI.GREEN if not _why(ref) else Color.TRANSPARENT,30)
	plus.set_meta("add",ref)

func _grid() -> void:
	UI.clear(browse)
	if not matches:
		UI.text(browse,"未找到匹配卡牌，请调整搜索或筛选条件。",Rect2(55,386,911,163),27,UI.PALE,true,true)
		return
	var offset:=page*BROWSE_PAGE
	for i in range(mini(BROWSE_PAGE,matches.size()-offset)):
		var ref: String=matches[i+offset]
		var card: Dictionary=catalog[ref]
		var x:=32+(i%5)*195
		var y:=264+floori(i/5.0)*251
		var tile:=UI.button(browse,"",Rect2(x,y,184,178),inspect.emit.bind(card))
		tile.set_meta("printing",ref)
		UI.picture(tile,UI.face(card),Rect2(38,6,108,135))
		var stamp:=str(card.rarity)+(" 调整" if ref.ends_with(":adjusted") else "")
		UI.panel(tile,Rect2(4,4,87 if ref.ends_with(":adjusted") else 49,31),UI.DEEP,UI.LINE)
		UI.text(tile,stamp,Rect2(4,4,87 if ref.ends_with(":adjusted") else 49,31),17,UI.GOLD,true,true)
		var amount:=_stock(ref)
		UI.panel(tile,Rect2(117,105,63,31),UI.DEEP,UI.LINE)
		UI.text(tile,"库 %d" % amount,Rect2(117,105,63,31),17,UI.PALE if card.rarity!="OHR" or amount>=int(counts.get(ref,0)) else UI.RED,true,true)
		UI.text(tile,card.name,Rect2(4,134,176,43),18,UI.ICE,true,true)
		_adjust(browse,ref,x,y+181,184)
	UI.text(browse,"%d 个版本   ·   点卡图查看效果" % matches.size(),Rect2(33,774,494,56),21,UI.PALE)
	_pager(browse,false,page,ceili(matches.size()/float(BROWSE_PAGE)),535,461)

func _deck() -> void:
	UI.clear(list)
	UI.panel(list,Rect2(1018,116,550,724),UI.INK,UI.LINE,18)
	UI.text(list,"当前卡组  /  %d 种" % counts.size(),Rect2(1044,124,236,65),24,UI.ICE,true)
	UI.button(list,"分享码",Rect2(1286,128,133,55),_share,Color.TRANSPARENT,20).disabled=not source or cards.size()!=50 or not violation.is_empty()
	var phase: String="需调整" if violation else ("已满" if cards.size()==50 else "草稿")
	UI.text(list,phase,Rect2(1414,124,131,65),22,UI.RED if violation else (UI.GREEN if cards.size()==50 else UI.GOLD),true,true)
	if not counts:
		UI.text(list,"从左侧选牌\n点 + 加入卡组",Rect2(1041,308,497,203),30,UI.PALE,true,true)
		return
	var pages:=ceili(counts.size()/float(LIST_PAGE))
	list_page=clampi(list_page,0,pages-1)
	var offset:=list_page*LIST_PAGE
	var refs:=counts.keys()
	for i in range(mini(LIST_PAGE,refs.size()-offset)):
		var ref: String=refs[offset+i]
		var card: Dictionary=catalog[ref]
		var y:=192+i*96
		var tile:=UI.button(list,"",Rect2(1032,y,320,87),inspect.emit.bind(card))
		UI.picture(tile,UI.face(card),Rect2(6,4,56,79))
		UI.text(tile,card.name,Rect2(70,4,242,41),20,UI.ICE,true)
		var badge:=str(card.rarity)+(" 调整" if ref.ends_with(":adjusted") else "")
		if card.godMark:
			badge+=" · 神蚀"
		var ink:=UI.RED if card.rarity=="OHR" and counts[ref]>_stock(ref) else UI.PALE
		UI.text(tile,"%s   库存 %d" % [badge,_stock(ref)],Rect2(71,46,244,36),18,ink,true)
		_adjust(list,ref,1364,y+14,188)
	_pager(list,true,list_page,pages,1035,515)

func _share() -> void:
	if not source or saving or violation or dialog.visible:
		return
	var refs := PackedStringArray(cards.map(func(entry): return entry.id))
	var code := str(source.engine.encode_code(refs))
	if not code:
		_message(Catalog.ERRORS.get(source.engine.last_error(),"请核对卡组后重试。"),UI.RED)
		return
	share=Share.new()
	add_child(share)
	share.open(source,code)

func _modal(heading: String, text: String, y:=184) -> void:
	if get_viewport().gui_get_focus_owner():
		get_viewport().gui_release_focus()
	UI.clear(dialog)
	dialog.show()
	UI.panel(dialog,UI.SCREEN.grow(4),Color("010b14db"))
	UI.panel(dialog,Rect2(345,y,910,470),UI.INK,UI.LINE,22)
	UI.text(dialog,heading,Rect2(404,y+30,625,79),35,UI.ICE,true)
	UI.text(dialog,text,Rect2(404,y+118,792,84),24,UI.PALE)

func _dismiss() -> void:
	dialog.hide()
	UI.clear(dialog)

func _copy_dialog() -> void:
	if saving or not original:
		return
	_modal("另存为新卡组","新建一个独立副本，原卡组保持不变。",44)
	var proposed:=title.strip_edges().left(250)+" · 副本"
	if pending and not pending.has("id"):
		proposed=pending.name
	copy_field=_field(dialog,Rect2(404,259,792,77),proposed,"输入副本名称",255)
	UI.button(dialog,"取消",Rect2(404,384,371,72),_dismiss)
	var create:=UI.button(dialog,"保存副本",Rect2(800,384,396,72),_save.bind(true),UI.GOLD,25)
	copy_field.text_changed.connect(func(value): create.disabled=not value.strip_edges())

func _save(copy:=false) -> void:
	if saving or violation or (not copy and (conflict or dialog.visible)):
		return
	var label: String = (copy_field.text if copy else title).strip_edges()
	if not label:
		_message("请填写卡组名称。",UI.RED)
		return
	var body := {"name":label,"cards":cards.duplicate(true)}
	if original and not copy:
		body.id=original.id
		body.revision=original.revision
	# The same retry must not create a second copy after a lost response.
	var prior:=pending.duplicate()
	prior.erase("requestId")
	if prior!=body:
		pending=body
		pending.requestId=Crypto.new().generate_random_bytes(16).hex_encode()
	saving=true
	_modal("正在保存","正在核对卡组版本，请稍候…")
	save_requested.emit(pending)

func rejected(code: int, text: String) -> void:
	saving=false
	_dismiss()
	if original and pending.has("id") and code in [404,409]:
		conflict=true
		_actions()
		_modal("卡组已变动",text+" 草稿已保留，继续编辑或另存为新卡组。")
		UI.button(dialog,"继续编辑",Rect2(404,520,371,76),_dismiss)
		UI.button(dialog,"另存为",Rect2(800,520,396,76),_copy_dialog,UI.GOLD)
		return
	_actions()
	_message(text,UI.RED)

func back() -> void:
	if saving:
		return
	if is_instance_valid(share) and share.visible:
		share.dismiss()
		return
	if dialog.visible:
		_dismiss()
		return
	if not dirty():
		leave.emit()
		return
	_modal("放弃未保存的修改？","离开后将丢失这次编辑。可以继续修改，或先保存到备用站。")
	UI.button(dialog,"放弃修改",Rect2(404,520,371,76),leave.emit,UI.RED)
	UI.button(dialog,"继续编辑",Rect2(800,520,396,76),_dismiss,UI.GREEN)
