extends Control

# Shared catalogue for the collection grid and the editor drawer. Load artwork
# only for the visible rows, including a small margin for inertial scrolling.
const UI := preload("res://duel_theme.gd")
const C := preload("res://collection_ui.gd")
const TYPES := {"":"全部类型","UNIT":"单位","STORY":"故事","ITEM":"道具"}
const COLORS := {"":"全部颜色","RED":"红色","BLUE":"蓝色","YELLOW":"黄色","GREEN":"绿色","WHITE":"白色"}
const RARITY := {"":"全部稀有度","C":"C","U":"U","R":"R","SR":"SR","UR":"UR","SER":"SER","PR":"PR","OHR":"OHR"}
const OWNERSHIP := {"":"全部状态","owned":"已拥有","missing":"未拥有"}
const MARKS := {"":"全部神蚀","yes":"神蚀卡","no":"非神蚀卡"}
const PRICES := {"C":[1,5],"U":[1,5],"R":[5,20],"SR":[20,80],"UR":[100,400],"SER":[400,1600],"PR":[100,400]}

signal add_requested(ref: String)
signal version_changed(base: String, adjusted: bool)
signal inventory_changed
signal drawer_closed

var catalog: Dictionary
var stock: Dictionary
var profile: Dictionary
var session
var deck_counts := {}
var preferences := {}
var filters := {}
var choices := {"type":TYPES,"color":COLORS,"rarity":RARITY,"ownership":OWNERSHIP,"mark":MARKS}
var matches: Array[String] = []
var embedded := false
var narrow := false
var x := 0
var width := 0
var columns := 1
var pitch := 140
var entry_width := 0
var detail: Control
var detail_ref := ""
var busy := false
var view: ScrollContainer
var canvas: Control
var rows := {}
var form: Control
var counter: Label

func setup(data: Dictionary, inventory: Dictionary, account: Dictionary, api, editor := false, drawer := false) -> void:
	catalog=data
	stock=inventory
	profile=account
	session=api
	embedded=editor
	narrow=drawer
	mouse_filter=Control.MOUSE_FILTER_IGNORE
	size=UI.SCREEN.size
	x=820 if drawer else (1040 if editor else 38)
	width=1600-x if editor else 1524
	if embedded:
		if drawer:
			var shield:=UI.panel(self,UI.SCREEN,Color("000000ad"))
			shield.mouse_filter=Control.MOUSE_FILTER_STOP
			shield.gui_input.connect(func(event):
				if event is InputEventMouseButton and event.pressed and event.button_index==MOUSE_BUTTON_LEFT:
					close_drawer())
		UI.panel(self,Rect2(x,0,width,900),C.CARD,C.EDGE,0).mouse_filter=Control.MOUSE_FILTER_STOP
	var y:=15 if embedded else 119
	C.line(self,"卡牌库" if embedded else "全部卡牌",Rect2(x+16,y,178,46),25,Color.WHITE,true)
	counter=C.line(self,"",Rect2(x+157,y,158,46),19,C.MUTED,true)
	if drawer:
		C.button(self,"返回",Rect2(x+width-134,y,110,46),close_drawer)
	C.button(self,"重置",Rect2(x+width-(260 if drawer else 126),y,106,46),reset_filters,C.BUTTON,Color.WHITE,19)
	choices.pack={"":"全部卡包"}
	choices.faction={"":"全部势力"}
	for card in catalog.values():
		for category in ["pack","faction"]:
			if card.get(category,""):
				choices[category][card[category]]=card[category]
	form=UI.layer(self)
	_build_filters()
	var top:=382 if embedded else 293
	columns=1 if embedded else 7
	pitch=143 if embedded else 300
	entry_width=floori((width-42)/float(columns))
	view=C.scroll(self,Rect2(x+12,top,width-24,900-top-12),1)
	canvas=view.get_child(0)
	view.get_v_scroll_bar().value_changed.connect(_render_visible)
	apply_filters()

func close_drawer() -> void:
	if busy:
		return
	hide()
	drawer_closed.emit()

func reset_filters() -> void:
	filters.clear()
	_build_filters()
	apply_filters()

func _build_filters() -> void:
	UI.clear(form)
	var cols:=2 if embedded else 6
	var left:=x+16
	var top:=72 if embedded else 174
	var step:=floori((width-22)/float(cols))
	var positions:=["query","cost","type","damage","power","pack","color","rarity","ownership","faction","mark"]
	var inputs:={"query":"搜索卡名或特殊名","cost":"AC 费用","damage":"伤害","power":"力量"}
	for i in positions.size():
		var key: String=positions[i]
		if key in ["damage","power"] and filters.get("type","") in ["STORY","ITEM"]:
			continue
		var index:=i+1 if i>0 else 0
		var box:=Rect2(left+step*(index%cols),top+floori(index/float(cols))*(51 if embedded else 55),step*(2 if i==0 else 1)-10,44 if embedded else 48)
		var value:=str(filters.get(key,""))
		if inputs.has(key):
			var input:=C.field(form,box,inputs[key],value)
			input.set_meta("key",key)
			if key!="query":
				input.virtual_keyboard_type=LineEdit.KEYBOARD_TYPE_NUMBER
			input.text_changed.connect(set_filter.bind(key))
		else:
			C.selector(form,box,choices[key],value,set_filter.bind(key)).set_meta("key",key)

func set_filter(value: String, key: String) -> void:
	filters[key]=value.strip_edges()
	if key=="type":
		filters.erase("power")
		filters.erase("damage")
		_build_filters()
	apply_filters()

func _matches(card: Dictionary, qty: int) -> bool:
	for key in filters:
		var value: String=filters[key]
		if not value:
			continue
		match key:
			"query":
				if not (value.to_lower() in (str(card.name)+" "+str(card.get("specialName",""))+" "+str(card.uniqueId)).to_lower()):
					return false
			"mark":
				if (value=="yes")!=bool(card.godMark):
					return false
			"ownership":
				if (value=="owned")!=(qty>0):
					return false
			"damage","power","cost":
				if (key=="cost" or card.type=="UNIT") and str(int(card[key]))!=value:
					return false
			_:
				if card.get(key,"")!=value:
					return false
	return true

func selected_version(ref: String) -> String:
	var normal:=ref.trim_suffix(":adjusted")
	var adjusted:=normal+":adjusted"
	if preferences.get(normal.left(9),ref.ends_with(":adjusted")) and catalog.has(adjusted):
		return adjusted
	return normal

func apply_filters(reset_scroll:=true) -> void:
	matches.clear()
	for ref in catalog:
		if str(ref).ends_with(":adjusted"):
			continue
		var display:=selected_version(ref)
		if _matches(catalog[display],int(stock.get(ref,0))):
			matches.append(display)
	counter.text="%d 种"%matches.size()
	if reset_scroll:
		view.scroll_vertical=0
	UI.clear(canvas)
	rows.clear()
	canvas.custom_minimum_size.y=maxi(1,ceili(matches.size()/float(columns))*pitch)
	if matches.is_empty():
		C.line(canvas,"无匹配卡牌",Rect2(0,30,entry_width*columns,80),22,C.MUTED,false,true)
	_render_visible(view.scroll_vertical)

func _render_visible(offset: float) -> void:
	var first:=maxi(0,floori(offset/pitch)-1)
	var last:=mini(ceili((offset+view.size.y)/pitch)+1,ceili(matches.size()/float(columns)))
	for row in rows.keys():
		if row<first or row>=last:
			rows[row].hide()
			rows[row].queue_free()
			rows.erase(row)
	for row in range(first,last):
		if rows.has(row):
			continue
		var slot:=Control.new()
		slot.mouse_filter=Control.MOUSE_FILTER_PASS
		UI.place(canvas,slot,Rect2(0,row*pitch,entry_width*columns,pitch))
		rows[row]=slot
		for col in columns:
			var index:=row*columns+col
			if index<matches.size():
				_item(slot,matches[index],col*entry_width)

func _item(parent: Control, ref: String, left: int) -> void:
	var card: Dictionary=catalog[ref]
	var normal:=ref.trim_suffix(":adjusted")
	var qty:=int(stock.get(normal,0))
	var w:=entry_width-10
	var base:=C.button(parent,"",Rect2(left+5,5,w,pitch-12),show_card.bind(ref),C.BG if embedded else C.CARD)
	base.set_meta("printing",ref)
	var image:=UI.picture(base,UI.face(card),Rect2(8,7,83,116) if embedded else Rect2(10,8,w-20,228))
	if not qty:
		image.modulate=Color("898990")
	var variant:=catalog.has(normal+":adjusted")
	if embedded:
		C.line(base,card.name,Rect2(106,8,w-172,37),21,Color.WHITE,true)
		C.line(base,"%s  ·  %s  ·  AC %d  ·  ×%d"%[TYPES[card.type],card.rarity,card.cost,qty],Rect2(106,47,w-174,32),18,C.MUTED)
		if variant:
			_versions(base,ref,Rect2(106,83,235,39))
		else:
			C.line(base,card.pack,Rect2(106,84,w-170,32),17,C.MUTED)
		C.button(base,"+",Rect2(w-61,12,49,49),add_requested.emit.bind(ref),C.RED,Color.WHITE,31).set_meta("add",ref)
	else:
		UI.panel(base,Rect2(w-62,5,57,36),C.RED if qty else C.BUTTON,C.EDGE)
		C.line(base,"×%d"%qty,Rect2(w-62,5,57,36),19,Color.WHITE,true,true)
		C.line(base,card.name,Rect2(7,240,w-14,36),20,Color.WHITE,true,true)
		if variant:
			_versions(base,ref,Rect2(5,193,w-10,42))
		else:
			UI.panel(base,Rect2(10,10,58,33),Color("09090bdc"),C.EDGE,7)
			C.line(base,card.rarity,Rect2(10,10,58,33),16,C.CYAN,true,true)

func _versions(parent: Control, ref: String, box: Rect2) -> void:
	var w: float=box.size.x/2
	for i in 2:
		C.button(parent,["原版","调整后"][i],Rect2(box.position.x+w*i,box.position.y,w-2,box.size.y),switch_version.bind(ref,i==1),Color("0e7490") if ref.ends_with(":adjusted")==(i==1) else C.BUTTON,Color.WHITE,18)

func switch_version(ref: String, adjusted: bool) -> void:
	if busy:
		return
	var base:=ref.left(9)
	preferences[base]=adjusted
	version_changed.emit(base,adjusted)
	apply_filters(false)
	if detail_ref:
		show_card(selected_version(detail_ref))

func close_detail() -> bool:
	if not is_instance_valid(detail) or not detail.visible:
		return false
	if not busy:
		detail.hide()
		detail.queue_free()
		detail_ref=""
	return true

func show_card(ref: String) -> void:
	if busy:
		return
	if is_instance_valid(detail):
		detail.hide()
		detail.queue_free()
	detail_ref=ref
	var card: Dictionary=catalog[ref]
	var normal:=ref.trim_suffix(":adjusted")
	var qty:=int(stock.get(normal,0))
	var crystals:=int(profile.get("cardCrystals",-1))
	detail=C.shade(self)
	UI.panel(detail,Rect2(169,73,1262,754),C.BG,C.EDGE,22)
	C.button(detail,"返回",Rect2(198,98,116,54),close_detail)
	UI.picture(detail,UI.face(card),Rect2(221,166,434,609))
	C.line(detail,card.name,Rect2(708,110,578,65),35,Color.WHITE,true)
	C.line(detail,"%s   /   %s   /   AC %d   /   %s"%[card.rarity,TYPES[card.type],card.cost,card.faction],Rect2(710,175,660,44),21,C.CYAN,true)
	var stats: String=card.pack
	if card.type=="UNIT":
		stats+="   ·   伤害 %d    力量 %d"%[card.damage,card.power]
	C.line(detail,stats,Rect2(710,218,650,42),19,C.MUTED)
	var description:=str(card.desc)
	if card.get("adjustmentDescription",""):
		description+="\n"+str(card.adjustmentDescription)
	var body:=C.scroll(detail,Rect2(710,274,665,198),198)
	var prose:=UI.text(body.get_child(0),"",Rect2(0,0,634,196),20,Color("d4d4d8"))
	prose.vertical_alignment=VERTICAL_ALIGNMENT_TOP
	prose.text=description
	prose.clip_text=false
	body.get_child(0).custom_minimum_size.y=maxf(198,prose.get_line_height()*prose.get_line_count()+15)
	if catalog.has(normal+":adjusted"):
		_versions(detail,ref,Rect2(710,489,257,50))
	C.line(detail,"持有 × %d"%qty,Rect2(993,490,156,48),21,Color.WHITE,true)
	C.line(detail,"卡晶  %s"%(str(crystals) if crystals>=0 else "—"),Rect2(1147,490,227,48),22,C.CYAN,true)
	if embedded:
		C.line(detail,"已加入  %d / 4"%int(deck_counts.get(ref.left(9),0)),Rect2(1175,107,213,49),19,C.MUTED,true,true)
	UI.panel(detail,Rect2(710,562,662,2),C.EDGE)
	if card.rarity=="OHR":
		UI.text(detail,"联机时，超出持有量的 OHR 将换成普通版。",Rect2(710,592,655,90),23,C.CYAN)
	elif PRICES.has(card.rarity):
		var price: Array=PRICES[card.rarity]
		C.button(detail,"分解   +%d 卡晶"%price[0],Rect2(710,602,315,77),_trade.bind(false),C.BUTTON).disabled=qty<1
		C.button(detail,"制作   −%d 卡晶"%price[1],Rect2(1041,602,331,77),_trade.bind(true),C.RED).disabled=crystals<int(price[1])
	if embedded:
		C.button(detail,"＋  加入卡组",Rect2(710,703,662,70),add_requested.emit.bind(ref),C.BUTTON)

func _trade(craft: bool) -> void:
	if busy or not detail_ref:
		return
	var normal:=detail_ref.trim_suffix(":adjusted")
	if not PRICES.has(catalog[normal].rarity):
		return
	busy=true
	var blocker:=C.shade(detail)
	C.line(blocker,"处理中…",Rect2(500,405,600,90),26,Color.WHITE,true,true)
	var response: Dictionary=await session.api("/api/user/"+("craft" if craft else "decompose"),{"cardId":normal})
	if not is_inside_tree() or not is_visible_in_tree():
		return
	busy=false
	blocker.queue_free()
	if not response.get("success") or not response.has("newCardCrystals"):
		C.toast(self,response.get("error","交易结果未确认，请刷新卡库。"),C.ERROR)
		return
	profile.cardCrystals=int(response.newCardCrystals)
	# Another active client can change ownership before this transaction commits.
	stock[normal]=int(response.get("newQuantity",maxi(0,int(stock.get(normal,0))+(1 if craft else -1))))
	inventory_changed.emit()
	apply_filters(false)
	show_card(detail_ref)
	C.toast(self,"制作成功" if craft else "已分解",C.CYAN)
