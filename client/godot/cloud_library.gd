extends Control

const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Link := preload("res://online_link.gd")
const Catalog := preload("res://full_lobby.gd")
const DECK_PAGE := 5
const CARD_PAGE := 12
const STOCK_PAGE := 18
const TYPES := {"":"全部","UNIT":"单位","STORY":"故事","ITEM":"道具"}
signal selected(code: String, title: String)
signal inspect(card: Dictionary)

var link: Link
var catalog: Catalog
var decks: Array = []
var owned: Array = []
var counts := {}
var filtered: Array = []
var preview := {}
var content: Control
var results: Control
var field: LineEdit
var loading := false
var inventory := false
var deck_index := 0
var deck_page := 0
var card_page := 0
var category := ""
var query := ""
var error := ""
var _room := ""

func setup(connection: Link, data: Catalog) -> void:
	link = connection
	catalog = data
	link.cloud.library_ready.connect(_received)
	link.cloud.library_error.connect(_failed)
	size = UI.SCREEN.size
	mouse_filter = Control.MOUSE_FILTER_STOP
	hide()

func open(starter: String) -> void:
	if not link.can_select_deck() or not catalog.prepare(starter):
		return
	if get_viewport().gui_get_focus_owner():
		get_viewport().gui_release_focus()
	_room = str(link.room.get("room",""))
	inventory = false
	category = ""
	query = ""
	show()
	_refresh()

func current() -> bool:
	return visible and link.can_select_deck() and _room==str(link.room.get("room",""))

func close() -> void:
	if loading:
		link.cloud.cancel()
	loading = false
	hide()
	_reset()
	query = ""
	UI.clear(self)

func _reset() -> void:
	decks = []
	owned = []
	counts = {}
	filtered = []
	preview = {}
	error = ""
	deck_index = 0
	deck_page = 0
	card_page = 0

func _refresh() -> void:
	if not current() or loading:
		return
	_reset()
	loading = true
	_screen()
	link.cloud.library(link.device)

func _failed(text: String) -> void:
	if not current():
		return
	loading = false
	error = text
	_screen()

func _received(data: Dictionary) -> void:
	if not current() or not loading:
		return
	loading = false
	for row in data.decks:
		if not row is Dictionary or not row.get("name") is String or not row.get("code") is String:
			continue
		var refs := []
		var reason := str(row.get("reason",""))
		if row.get("usable")==true and row.code:
			refs = Array(link.codec.decode_code(row.code))
			if refs.size()!=50 or not refs.all(func(ref):return catalog.cards.has(ref)):
				refs = []
				reason = "本机未能通过牌组校验"
		if not refs and not reason:
			reason="卡组不可用"
		var title := str(row.name).strip_edges().replace("\n"," ").replace("\r"," ").left(80)
		decks.append({"title":title if title else "未命名卡组","refs":refs, "code":row.code if refs else "",
			"count":int(row.get("count",0)), "reason":reason, "missing":int(row.get("missingCount",0))})
	for t in TYPES:
		counts[t] = {"kinds":0,"copies":0}
	# Iterate catalog order. The service represents a printing and its
	# adjusted version with a single shared inventory count.
	for ref in catalog.cards:
		var amount := int(data.inventory.get(ref,0))
		if amount<=0 or str(ref).ends_with(":adjusted"):
			continue
		var card: Dictionary = catalog.cards[ref].duplicate()
		card.copies = amount
		owned.append(card)
		for t in ["",card.type]:
			counts[t].kinds+=1
			counts[t].copies+=amount
	_screen()

func _tab(stock: bool) -> void:
	inventory = stock
	card_page = 0
	_screen()

func _screen() -> void:
	UI.clear(self)
	UI.panel(self,UI.SCREEN.grow(4),Color("061420"))
	UI.picture(self,preload("res://mark.svg"),Rect2(40,29,50,50))
	UI.text(self,"我的卡库",Rect2(108,17,243,77),37,UI.ICE,true)
	UI.text(self,"备用站   /   只读",Rect2(326,20,257,69),22,UI.PALE)
	for i in range(2):
		var tint := UI.GOLD if inventory==(i==1) else Color.TRANSPARENT
		UI.button(self,"卡牌库存" if i else "网页卡组",Rect2(593+i*210,21,197,68),_tab.bind(i==1),tint,24)
	UI.button(self,"重新读取",Rect2(1178,21,181,68),_refresh,Color.TRANSPARENT,22).disabled=loading
	UI.button(self,"返回",Rect2(1374,21,183,68),close,Color.TRANSPARENT,22)
	if loading or error:
		UI.text(self,error if error else "正在读取备用站卡库…",Rect2(144,319,1312,200),31,UI.RED if error else UI.PALE,true,true)
		return
	if inventory:
		_inventory()
	elif decks:
		_decks()
	else:
		UI.text(self,"还没有网页卡组",Rect2(248,325,1104,97),38,UI.ICE,true,true)
		UI.text(self,"在备用站保存卡组后，点「重新读取」查看。",Rect2(157,445,1286,86),25,UI.PALE,false,true)

func _decks() -> void:
	UI.panel(self,Rect2(39,122,495,739),UI.INK,UI.LINE,19)
	var usable := decks.filter(func(d):return not d.refs.is_empty()).size()
	UI.text(self,"共 %d 套    /    %d 套可用" % [decks.size(),usable],Rect2(70,142,439,69),26,UI.PALE,true)
	var offset := deck_page*DECK_PAGE
	for n in range(mini(DECK_PAGE,decks.size()-offset)):
		var i := n+offset
		var deck: Dictionary = decks[i]
		var active := i==deck_index
		var row := UI.button(self,"",Rect2(60,226+n*109,451,98),_pick.bind(i))
		if active:
			row.add_theme_stylebox_override("normal",UI.style(Color("173843"),UI.GREEN,10,2))
		UI.text(row,deck.title,Rect2(18,7,416,47),23,UI.ICE,true)
		var detail := "可用" if deck.refs else "不可用"
		UI.text(row,"%d 张   ·   %s" % [deck.count,detail],Rect2(18,54,409,36),19,UI.GREEN if deck.refs else UI.RED,true)
	_pager(self,Rect2(61,782,450,57),deck_page,decks.size(),DECK_PAGE,_goto_deck)
	content=UI.layer(self)
	_preview()

func _pick(index: int) -> void:
	deck_index=index
	card_page=0
	_screen()

func _goto_deck(index: int) -> void:
	deck_page=index
	_pick(index*DECK_PAGE)

func _preview() -> void:
	UI.clear(content)
	preview = decks[deck_index]
	UI.text(content,preview.title,Rect2(567,116,986,74),32,UI.ICE,true)
	if preview.refs:
		var cards := catalog._group(preview.refs)
		var missing := int(preview.missing)
		var message := "50 张    /    %d 种" % cards.size()
		if missing>0:
			message += "      ·      库存缺 %d 张，测试对战仍可使用" % missing
		UI.text(content,message,Rect2(570,187,987,48),21,UI.GOLD if missing else UI.GREEN,true)
		_cards(content,cards,6,567,252)
		_pager(content,Rect2(567,726,455,59),card_page,cards.size(),CARD_PAGE,_goto_preview)
	else:
		UI.text(content,preview.reason,Rect2(613,323,864,151),30,UI.RED,true,true)
		UI.text(content,"请在备用站修改并保存卡组，再重新读取。",Rect2(570,472,983,92),24,UI.PALE,false,true)
	UI.button(content,"选用此卡组" if preview.refs else "不可选用",Rect2(1104,718,447,74),_choose,UI.GOLD,27).disabled=not preview.refs
	UI.text(content,"仅用于下次准备或匹配。不会修改网页卡组。",Rect2(569,806,983,61),22,UI.PALE)

func _goto_preview(index: int) -> void:
	card_page = index
	_preview()

func _choose() -> void:
	if not current() or loading or not preview.get("refs",[]):
		return
	var code: String=preview.code
	var title: String=preview.title
	close()
	selected.emit(code,title)

func _inventory() -> void:
	field=LineEdit.new()
	field.add_theme_font_override("font",UI.body)
	field.add_theme_font_size_override("font_size",23)
	for key in ["normal","focus"]:
		var style := UI.style(UI.INK,UI.GREEN if key=="focus" else UI.LINE,11,2)
		style.content_margin_left=16
		field.add_theme_stylebox_override(key,style)
	field.text=query
	field.max_length=80
	field.placeholder_text="搜索卡名、编号、系列或效果"
	field.clear_button_enabled=true
	field.text_changed.connect(_search)
	field.text_submitted.connect(func(_value):field.release_focus())
	UI.place(self,field,Rect2(40,124,473,96))
	var x := 536
	for kind in TYPES:
		var count: Dictionary=counts[kind]
		var box:=UI.button(self,"",Rect2(x,124,244,96),_filter.bind(kind))
		if kind==category:
			box.add_theme_stylebox_override("normal",UI.style(Color("1d4149"),UI.GREEN,11,2))
		UI.text(box,TYPES[kind],Rect2(7,7,230,40),24,UI.GREEN if category==kind else UI.ICE,true,true)
		UI.text(box,"%d 种   /   %d 张" % [count.kinds,count.copies],Rect2(7,48,230,39),19,UI.PALE,false,true)
		x+=258
	results=UI.layer(self)
	_results()

func _filter(kind: String) -> void:
	category=kind
	card_page=0
	_screen()

func _search(value: String) -> void:
	query=value
	card_page=0
	_results()

func _results() -> void:
	UI.clear(results)
	var needle:=query.strip_edges().to_lower()
	filtered=[]
	var copies:=0
	for card in owned:
		if category and card.type!=category:
			continue
		var search := "%s %s %s %s %s" % [card.name,card.uniqueId,card.pack,card.faction,card.desc]
		if needle and needle not in search.to_lower():
			continue
		filtered.append(card)
		copies+=int(card.copies)
	if filtered:
		_cards(results,filtered,9,40,266)
		_pager(results,Rect2(1041,771,496,65),card_page,filtered.size(),STOCK_PAGE,_goto_stock)
	else:
		var tip := "未找到匹配卡牌，请更换关键词或类型。" if owned else "当前账号尚无库存。"
		UI.text(results,tip,Rect2(248,321,1104,169),30,UI.PALE,true,true)
	UI.text(results,"当前显示  %d 种  /  %d 张     ·     点卡牌查看详情" % [filtered.size(),copies],Rect2(42,759,970,68),23,UI.ICE,true)
	UI.text(results,"原版和调整版共用库存，只统计一次。",Rect2(43,823,969,45),20,UI.PALE)

func _goto_stock(index: int) -> void:
	card_page=index
	_results()

func _cards(parent: Control, cards: Array, columns: int, x: int, y: int) -> void:
	var first:=card_page*columns*2
	var pitch:=169 if columns==9 else 165
	for i in range(mini(columns*2,cards.size()-first)):
		var card: Dictionary=cards[first+i]
		var tile:=UI.button(parent,"",Rect2(x+i%columns*pitch,y+floori(i/float(columns))*226,153,217),inspect.emit.bind(card))
		tile.set_meta("printing",card.uniqueId)
		UI.picture(tile,UI.face(card),Rect2(16,7,121,165))
		UI.panel(tile,Rect2(5,5,75,32),UI.DEEP,UI.LINE)
		UI.text(tile,"× %d"%int(card.copies),Rect2(7,5,71,32),18,UI.GOLD,true,true)
		UI.text(tile,card.name,Rect2(3,166,147,49),18,UI.ICE,true,true)

func _pager(parent: Control, box: Rect2, index: int, count: int, size_per_page: int, callback: Callable) -> void:
	var pages:=ceili(count/float(size_per_page))
	var x:=box.position.x
	var y:=box.position.y
	UI.button(parent,"上一页",Rect2(x,y,143,box.size.y),callback.bind(index-1),Color.TRANSPARENT,20).disabled=index<=0
	UI.text(parent,"%d / %d" % [index+1,pages],box,22,UI.PALE,true,true)
	UI.button(parent,"下一页",Rect2(x+box.size.x-143,y,143,box.size.y),callback.bind(index+1),Color.TRANSPARENT,20).disabled=index+1>=pages
