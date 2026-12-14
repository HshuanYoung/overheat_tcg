extends Control

const UI := preload("res://duel_theme.gd")
const Format := preload("res://sandbox_file.gd")
const PAGE := 12
const FILES := "/api/sandbox/files"
const TYPES := {"":"全部","UNIT":"单位","ITEM":"道具","STORY":"故事"}
signal leave
signal inspect(card: Dictionary)
signal start_game(game_id: String)
var net
var cards: Dictionary
var codec := Format.new()
var doc: Dictionary
var side := "player"
var zone := "hand"
var offset := 0
var slot := -1
var query := ""
var kind := ""
var page := 0
var hard := false
var bot_profile := "adventurer-guild"
var status: Label
var board: Control
var library: Control
var modal: Control
var dialog: FileDialog
var busy := false
var generation := 0
var dirty := false

func _ready() -> void:
	size = UI.SCREEN.size
	hide()

func setup(connection, catalog: Dictionary) -> void:
	net = connection
	cards = catalog
	codec.load_catalog(cards)

func reset() -> void:
	generation += 1
	busy = false
	dirty = false
	doc = {}
	hard = false
	bot_profile = "adventurer-guild"
	query = ""
	if is_instance_valid(dialog):
		dialog.hide()
		dialog.queue_free()
	dialog = null
	_close()
	UI.clear(self)
	hide()

func open() -> void:
	if not doc:
		doc = Format.empty()
		codec.load_catalog(cards)
		side = "player"
		zone = "hand"
		slot = -1
		offset = 0
		page = 0
		kind = ""
	show()
	_screen()

func back() -> void:
	if busy: return
	if is_instance_valid(dialog) and dialog.visible:
		dialog.hide()
	elif is_instance_valid(modal):
		_close()
	elif slot >= 0:
		_select(-1)
	else:
		hide()
		leave.emit()

func _field(parent: Control, box: Rect2, value: String, hint: String, limit := 80) -> LineEdit:
	var editor := LineEdit.new()
	editor.placeholder_text = hint
	editor.text = value
	editor.max_length = limit
	editor.clear_button_enabled = true
	editor.add_theme_font_override("font",UI.body)
	editor.add_theme_font_size_override("font_size",20)
	for key in ["normal","focus"]:
		var style := UI.style(UI.INK,UI.GREEN if key=="focus" else UI.LINE,11,2)
		style.content_margin_left = 15
		editor.add_theme_stylebox_override(key,style)
	UI.place(parent,editor,box)
	editor.text_submitted.connect(func(_value):editor.release_focus())
	return editor

func _tell(text: String, bad := false) -> void:
	if is_instance_valid(status):
		status.text = text
		status.add_theme_color_override("font_color",UI.RED if bad else UI.GREEN)

func _screen() -> void:
	_close()
	UI.clear(self)
	UI.panel(self,UI.SCREEN,Color("060e1bf7"),Color.TRANSPARENT,0)
	UI.button(self,"返回",Rect2(24,22,106,60),_exit)
	UI.text(self,"沙盒模式",Rect2(153,20,162,64),30,UI.ICE,true)
	var name_input := _field(self,Rect2(315,22,271,60),doc.name,"局面名称")
	name_input.text_changed.connect(func(value):
		doc.name=value
		dirty=true)
	UI.button(self,"局面设置",Rect2(600,22,152,60),_settings,Color.TRANSPARENT,20)
	UI.button(self,"读取",Rect2(770,22,112,60),_browse,Color.TRANSPARENT,20)
	UI.button(self,"保存",Rect2(893,22,112,60),_save,UI.GREEN,20)
	UI.button(self,"导入",Rect2(1028,22,112,60),_file.bind(false),Color.TRANSPARENT,20)
	UI.button(self,"导出",Rect2(1151,22,112,60),_file.bind(true),Color.TRANSPARENT,20)
	UI.button(self,"开始人机对战",Rect2(1291,20,282,64),_play,UI.GOLD,24)
	UI.panel(self,Rect2(24,106,201,712),UI.GLASS,UI.LINE,17)
	UI.panel(self,Rect2(240,106,678,712),UI.GLASS,UI.LINE,17)
	UI.panel(self,Rect2(936,106,637,712),UI.GLASS,UI.LINE,17)
	board = UI.layer(self)
	var search := _field(self,Rect2(956,121,595,55),query,"按卡名、编号、稀有度或效果搜索")
	search.text_changed.connect(func(value):
		query=value
		page=0
		_library())
	library = UI.layer(self)
	status = UI.text(self,"",Rect2(28,827,1020,60),20,UI.GREEN)
	var overview := "第 %d 回合  ·  %s  ·  %s  ·  %s"%[doc.turnCount,Format.SIDES[doc.currentTurn],Format.PHASES[doc.phase],"AI" if hard else "简单"]
	UI.button(self,overview,Rect2(1060,831,513,51),_settings,Color.TRANSPARENT,19)
	_workspace()
	_library()
	_tell("点击右侧卡牌加入当前区域，右键查看详情。")

func _exit() -> void:
	slot = -1
	back()

func _change_zone(who: String, target: String) -> void:
	side = who
	zone = target
	slot = -1
	offset = 0
	page = 0
	kind = ""
	_workspace()
	_library()
	_tell("选择空位后添加，也可直接点右侧卡牌依次放入。")

func _entries() -> Array:
	return doc.players[side][zone]

func _workspace() -> void:
	UI.clear(board)
	var current: Dictionary = doc.players[side]
	var index := 0
	for who in Format.SIDES:
		UI.button(board,Format.SIDES[who],Rect2(34+index*93,122,88,56),_change_zone.bind(who,zone),UI.GREEN if who==side else Color.TRANSPARENT,20)
		index+=1
	index=0
	for key in Format.ZONES:
		var count: int = current[key].size()-current[key].count(null)
		var title := "%s   %d"%[Format.ZONES[key],count]
		UI.button(board,title,Rect2(35,202+index*76,179,63),_change_zone.bind(side,key),UI.GOLD if key==zone else Color.TRANSPARENT,20)
		index+=1
	var row := _entries()
	var heading := "%s   /   %s"%[Format.SIDES[side],Format.ZONES[zone]]
	UI.text(board,heading,Rect2(262,117,365,58),26,UI.ICE,true)
	_paging(board,615,120,offset,row.size(),_to_slot_page)
	var end := mini(row.size(),offset+PAGE)
	for i in range(offset,end):
		var n := i-offset
		var box := Rect2(261+(n%4)*162,188+floori(n/4.0)*165,150,155)
		var item = row[i]
		var node := UI.button(board,"",box,_select.bind(i))
		if i == slot:
			node.add_theme_stylebox_override("normal",UI.style(Color("243537"),UI.GOLD,10,3))
		if item:
			var card: Dictionary = cards[item.cardRef]
			_face(node,card)
			if item.isExhausted or item.displayState=="FRONT_HORIZONTAL":
				_tag(node,"横置",UI.RED)
			elif item.displayState=="FRONT_FACEDOWN":
				_tag(node,"盖放",UI.PALE)
			node.gui_input.connect(_detail.bind(card))
		else:
			UI.text(node,"＋",Rect2(0,23,150,104),39,UI.PALE,false,true)
		UI.text(node,str(i+1),Rect2(6,6,34,28),16,UI.PALE,true,true)
	if not row:
		UI.text(board,"从右侧选牌加入%s"%Format.ZONES[zone],Rect2(275,340,605,100),25,UI.PALE,false,true)
	if slot >= 0 and slot < row.size() and row[slot]:
		var entry: Dictionary = row[slot]
		var label := str(cards[entry.cardRef].name)
		UI.text(board,label,Rect2(258,685,345,49),21,UI.ICE,true)
		UI.button(board,"详情",Rect2(637,683,120,49),inspect.emit.bind(cards[entry.cardRef]),Color.TRANSPARENT,18)
		UI.button(board,"移除",Rect2(774,683,121,49),_remove,UI.RED,18)
		UI.button(board,"前移",Rect2(259,744,133,54),_move.bind(-1),Color.TRANSPARENT,19).disabled = slot == 0
		UI.button(board,"后移",Rect2(404,744,133,54),_move.bind(1),Color.TRANSPARENT,19).disabled = slot+1>=row.size()
		if zone in ["erosionFront","erosionBack"]:
			UI.button(board,"翻到另一面",Rect2(549,744,345,54),_flip,UI.GREEN,19)
		else:
			UI.button(board,"竖置" if entry.isExhausted else "横置",Rect2(549,744,157,54),_exhaust,Color.TRANSPARENT,19)
			UI.button(board,"翻开" if entry.displayState=="FRONT_FACEDOWN" else "盖放",Rect2(718,744,176,54),_conceal,Color.TRANSPARENT,19)
	else:
		var hint := "第 1 张为牌库顶，可选中卡牌调整顺序。" if zone=="deck" else "点选区域中的牌可调整位置、状态或移除。"
		if slot>=0:
			hint = "下一张牌将放入第 %d 格。"%(slot+1)
		UI.text(board,hint,Rect2(263,702,625,70),20,UI.PALE,false,true)

func _select(index: int) -> void:
	slot = -1 if index==slot else index
	_workspace()

func _to_slot_page(value: int) -> void:
	offset=value
	slot=-1
	_workspace()

func _to_catalog_page(value: int) -> void:
	page=value
	_library()

func _paging(parent: Control, x: int,y: int,start: int,count: int,callback: Callable) -> void:
	UI.button(parent,"上页",Rect2(x,y,84,49),callback.bind(start-PAGE),Color.TRANSPARENT,17).disabled=start==0
	UI.text(parent,"%d / %d"%[floori(start/float(PAGE))+1,maxi(1,ceili(count/float(PAGE)))],Rect2(x+85,y,105,49),18,UI.ICE,true,true)
	UI.button(parent,"下页",Rect2(x+193,y,84,49),callback.bind(start+PAGE),Color.TRANSPARENT,17).disabled=start+PAGE>=count

func _face(tile: Button, card: Dictionary) -> void:
	var picture := UI.face(card)
	if picture:
		UI.picture(tile,picture,Rect2(15,5,tile.size.x-30,110))
	var title := str(card.name)
	if "「" in title:
		title=title.get_slice("「",1).trim_suffix("」")
	UI.text(tile,title,Rect2(3,114,tile.size.x-6,36),17,UI.ICE,true,true)
	var tag := str(card.get("rarity",card.uniqueId.get_slice(":",1)))
	if str(card.uniqueId).ends_with(":adjusted"):
		tag += " 调"
	var badge := UI.text(tile,tag,Rect2(tile.size.x-64,5,58,27),16,UI.GOLD if tag.begins_with("OHR") else UI.GREEN,true,true)
	badge.add_theme_stylebox_override("normal",UI.style(Color("05101bef"),Color.TRANSPARENT,6))

func _tag(parent: Control, caption: String, color: Color) -> void:
	var text := UI.text(parent,caption,Rect2(17,77,111,34),18,color,true,true)
	text.add_theme_stylebox_override("normal",UI.style(UI.DEEP))

func _detail(event: InputEvent,card: Dictionary) -> void:
	if event is InputEventMouseButton and event.button_index==MOUSE_BUTTON_RIGHT and event.pressed:
		accept_event()
		inspect.emit(card)

func _filter(type: String) -> void:
	kind=type
	page=0
	_library()

func _library() -> void:
	UI.clear(library)
	var filter := kind
	if zone == "unitZone": filter="UNIT"
	if zone == "itemZone": filter="ITEM"
	var n := 0
	for key in TYPES:
		var btn := UI.button(library,TYPES[key],Rect2(956+n*151,186,140,46),_filter.bind(key),UI.GREEN if key==filter else Color.TRANSPARENT,18)
		btn.disabled=filter!=key and zone in ["unitZone","itemZone"]
		n+=1
	var refs: Array = []
	var needle := query.strip_edges().to_lower()
	for key in cards:
		var card: Dictionary = cards[key]
		if filter and card.type != filter: continue
		if needle and not needle in ("%s %s %s"%[card.name,key,card.get("desc","")]).to_lower(): continue
		refs.append(key)
	refs.sort()
	for i in range(page,mini(page+PAGE,refs.size())):
		n=i-page
		var card: Dictionary=cards[refs[i]]
		var tile := UI.button(library,"",Rect2(957+n%4*151,245+floori(n/4.0)*164,140,155),_add.bind(refs[i]))
		_face(tile,card)
		tile.gui_input.connect(_detail.bind(card))
	if not refs:
		UI.text(library,"没有匹配的卡牌",Rect2(940,420,620,70),21,UI.PALE,false,true)
	UI.text(library,"卡库    %d 个版本"%refs.size(),Rect2(961,746,265,51),19,UI.PALE)
	_paging(library,1270,746,page,refs.size(),_to_catalog_page)

func _changed() -> void:
	dirty=true
	_workspace()

func _add(ref: String) -> void:
	var row := _entries()
	var assigned := Format.entry(ref,zone)
	if zone in Format.SLOTS:
		var next := slot if slot>=0 and not row[slot] else row.find(null)
		if next < 0:
			_tell("这个区域已满，请先移除一张。",true)
			return
		row[next]=assigned
		slot=next
	else:
		if row.size()>=Format.LIMIT[zone]:
			_tell("这个区域已满。",true)
			return
		row.append(assigned)
		slot=row.size()-1
	offset=floori(slot/float(PAGE))*PAGE
	_changed()
	_tell("已将%s放入%s的%s。"%[cards[ref].name,Format.SIDES[side],Format.ZONES[zone]])

func _remove() -> void:
	var row := _entries()
	if zone in Format.SLOTS:
		row[slot]=null
	else:
		row.remove_at(slot)
	slot=-1
	offset=maxi(0,offset-PAGE) if offset>=row.size() else offset
	_changed()
	_tell("已移除所选卡牌。")

func _move(delta: int) -> void:
	var row := _entries()
	var target := slot+delta
	if target<0 or target>=row.size(): return
	var item = row[slot]
	row[slot]=row[target]
	row[target]=item
	slot=target
	offset=floori(slot/float(PAGE))*PAGE
	_changed()
	_tell("已移至第 %d 位。"%(slot+1))

func _flip() -> void:
	var alt := "erosionBack" if zone=="erosionFront" else "erosionFront"
	var dest: Array = doc.players[side][alt]
	if dest[slot]:
		_tell("另一面的对应位置已有卡牌。",true)
		return
	var row := _entries()
	dest[slot]=Format.entry(row[slot].cardRef,alt)
	row[slot]=null
	zone=alt
	_changed()
	_tell("已移至%s。"%Format.ZONES[zone])

func _exhaust() -> void:
	var item: Dictionary = _entries()[slot]
	item.isExhausted=not item.isExhausted
	item.displayState="FRONT_HORIZONTAL" if item.isExhausted else "FRONT_UPRIGHT"
	_changed()

func _conceal() -> void:
	var item: Dictionary = _entries()[slot]
	item.isExhausted=false
	item.displayState="FRONT_UPRIGHT" if item.displayState=="FRONT_FACEDOWN" else "FRONT_FACEDOWN"
	_changed()

func _close() -> void:
	if is_instance_valid(modal):
		modal.hide()
		modal.queue_free()
		modal=null

func _popup(title: String) -> void:
	_close()
	modal=UI.layer(self)
	modal.mouse_filter=MOUSE_FILTER_STOP
	UI.panel(modal,UI.SCREEN,Color("030812dd"))
	UI.panel(modal,Rect2(322,80,956,740),Color("102333"),UI.LINE,21)
	UI.text(modal,title,Rect2(366,106,690,61),29,UI.ICE,true)
	if not busy:
		UI.button(modal,"关闭",Rect2(1115,105,122,62),_close,Color.TRANSPARENT,21)

func _settings() -> void:
	_popup("局面设置")
	UI.text(modal,"当前回合",Rect2(367,202,144,60),21,UI.PALE)
	var turn := _field(modal,Rect2(519,202,144,60),str(doc.turnCount),"1–999",3)
	UI.text(modal,"计时（秒）",Rect2(735,202,165,60),21,UI.PALE)
	var seconds := _field(modal,Rect2(918,202,163,60),str(doc.turnTimerLimit),"180–999",3)
	var labels := ["行动方","阶段","人机难度","AI 备用策略"]
	var choices := [Format.SIDES.values(),Format.PHASES.values(),["简单人机","AI 对手"],["冒险家公会","纯黄钢兵"]]
	var index := [Format.SIDES.keys().find(doc.currentTurn), Format.PHASES.keys().find(doc.phase),1 if hard else 0, 1 if bot_profile=="pure-yellow-steel" else 0]
	var dropdowns: Array[OptionButton]=[]
	for i in labels.size():
		var y := 281+i*79
		UI.text(modal,labels[i],Rect2(367,y,152,60),21,UI.PALE)
		var menu := OptionButton.new()
		menu.add_theme_font_override("font",UI.body)
		menu.add_theme_font_size_override("font_size",21)
		menu.get_popup().add_theme_font_override("font",UI.body)
		menu.get_popup().add_theme_font_size_override("font_size",20)
		for text in choices[i]: menu.add_item(text)
		menu.select(index[i])
		UI.place(modal,menu,Rect2(519,y,562,60))
		dropdowns.append(menu)
	dropdowns[3].disabled=not hard
	dropdowns[2].item_selected.connect(func(id):dropdowns[3].disabled=id==0)
	UI.text(modal,"双方使用沙盒里设置的牌。站点未发布模型时，AI 对手采用备用策略。",Rect2(370,586,853,52),18,UI.PALE)
	var error := UI.text(modal,"",Rect2(370,640,816,47),19,UI.RED)
	var apply_settings := func():
		if not turn.text.is_valid_int() or int(turn.text)<1 or int(turn.text)>999 or not seconds.text.is_valid_int() or int(seconds.text)<180 or int(seconds.text)>999:
			error.text="回合须为 1 至 999，计时须为 180 至 999 秒。"
			return
		doc.turnCount=int(turn.text)
		doc.turnTimerLimit=int(seconds.text)
		doc.currentTurn=Format.SIDES.keys()[dropdowns[0].selected]
		doc.phase=Format.PHASES.keys()[dropdowns[1].selected]
		hard=dropdowns[2].selected==1
		bot_profile=["adventurer-guild","pure-yellow-steel"][dropdowns[3].selected]
		dirty=true
		_screen()
	UI.button(modal,"新建空白局面",Rect2(369,704,271,72),_replace.bind(Format.empty()),Color.TRANSPARENT,21)
	UI.button(modal,"应用设置",Rect2(889,704,328,72),apply_settings,UI.GREEN,23)

func _replace(data: Dictionary) -> void:
	if not dirty:
		_accept(data)
		return
	_popup("替换当前局面？")
	UI.text(modal,"当前的编辑尚未保存。继续将打开「%s」并放弃未保存的改动。"%data.name,Rect2(398,229,804,210),27,UI.ICE,false,true)
	UI.button(modal,"保留当前局面",Rect2(397,579,369,88),_close)
	UI.button(modal,"替换局面",Rect2(834,579,369,88),_accept.bind(data),UI.RED)

func _accept(data: Dictionary) -> void:
	doc=data
	dirty=false
	side="player"
	zone="hand"
	slot=-1
	offset=0
	page=0
	query=""
	kind=""
	_screen()
	_tell("已载入「%s」。"%doc.name)

func _load_data(raw: Variant) -> void:
	var data := codec.parse(raw)
	if not data:
		_tell(codec.error,true)
		return
	_replace(data)

func _fetch(path: String,payload: Variant=null) -> Dictionary:
	if busy: return {}
	busy=true
	_popup("正在连接站点…")
	var stamp := generation
	var res: Dictionary = await net.api(path,payload)
	if stamp!=generation: return {}
	busy=false
	_close()
	if res.get("error"):
		_tell(str(res.error),true)
		return {}
	return res

func _save() -> void:
	if not _named(): return
	var list := await _fetch(FILES)
	if not list: return
	var cleaned := RegEx.create_from_string("[^a-zA-Z0-9_一-龥-]")
	var base := str(doc.name)
	if base.to_lower().ends_with(".sbx"):
		base = base.left(-4)
	var file_name := cleaned.sub(base,"_",true).left(80)+".sbx"
	for item in list.get("files",[]):
		if item.name==file_name:
			_popup("更新已保存的局面？")
			UI.text(modal,"云端已有「%s」，继续会用当前的编辑覆盖它。"%file_name,Rect2(398,232,804,208),27,UI.ICE,false,true)
			UI.button(modal,"取消",Rect2(397,579,369,88),_close)
			UI.button(modal,"确认更新",Rect2(834,579,369,88),_write,UI.GOLD)
			return
	await _write()

func _named() -> bool:
	var label := str(doc.name).strip_edges()
	if not label or not label.is_valid_filename() or label.begins_with("."):
		_tell("请输入有效的局面名称，避免斜杠或特殊字符。",true)
		return false
	doc.name=label
	return true

func _write() -> void:
	doc.updatedAt=Format.now()
	var result := await _fetch(FILES,{"name":doc.name,"sandbox":doc})
	if result.get("ok"):
		dirty=false
		_tell("已保存至云端  "+str(result.name))

func _browse() -> void:
	var result := await _fetch(FILES)
	if result: _list_files(result.get("files",[]),0)

func _list_files(files: Array, index: int) -> void:
	_popup("云端沙盒")
	if not files:
		UI.text(modal,"还没有保存过局面。",Rect2(380,379,830,81),25,UI.PALE,false,true)
		return
	for i in range(index,mini(files.size(),index+7)):
		var n := str(files[i].name)
		UI.button(modal,n,Rect2(370,198+70*(i-index),855,61),_read.bind(n),Color.TRANSPARENT,20)
	UI.button(modal,"上一页",Rect2(371,712,226,60),_list_files.bind(files,index-7)).disabled=index==0
	UI.text(modal,"%d / %d"%[floori(index/7.0)+1,ceili(files.size()/7.0)],Rect2(601,714,393,57),21,UI.PALE,false,true)
	UI.button(modal,"下一页",Rect2(997,712,226,60),_list_files.bind(files,index+7)).disabled=index+7>=files.size()

func _read(file_name: String) -> void:
	var result := await _fetch(FILES+"/"+file_name.uri_encode())
	if result: _load_data(result.get("sandbox"))

func _play() -> void:
	var payload := {"sandbox":doc,"botDifficulty":"hard" if hard else "simple"}
	if hard: payload.botDeckProfileId=bot_profile
	var result := await _fetch("/api/games/sandbox/bot",payload)
	if result.get("gameId"):
		start_game.emit(str(result.gameId))

func _file(exporting: bool) -> void:
	if exporting and not _named(): return
	if is_instance_valid(dialog): dialog.queue_free()
	dialog=FileDialog.new()
	dialog.file_mode=FileDialog.FILE_MODE_SAVE_FILE if exporting else FileDialog.FILE_MODE_OPEN_FILE
	dialog.access=FileDialog.ACCESS_FILESYSTEM
	dialog.use_native_dialog=true
	dialog.title="导出沙盒" if exporting else "导入沙盒"
	dialog.filters=PackedStringArray(["*.sbx ; Overheat 沙盒"])
	add_child(dialog)
	if exporting:
		dialog.current_file=str(doc.name).trim_suffix(".sbx")+".sbx"
	dialog.file_selected.connect(_local.bind(exporting))
	dialog.popup_centered_ratio(.78)

func _local(path: String, exporting: bool) -> void:
	if path.get_extension().to_lower()!="sbx":
		if exporting: path+=".sbx"
		else:
			_tell("请选择 .sbx 格式的沙盒文件。",true)
			return
	var file := FileAccess.open(path,FileAccess.WRITE if exporting else FileAccess.READ)
	if not file:
		_tell("无法打开文件，请检查位置和权限。",true)
		return
	if exporting:
		doc.updatedAt=Format.now()
		var ok := file.store_string(JSON.stringify(doc,"  ",false,true))
		file.flush()
		ok=ok and file.get_error()==OK
		file.close()
		_tell("已导出 "+path.get_file() if ok else "文件写入失败。",not ok)
		return
	if file.get_length()>4194304:
		file.close()
		_tell("文件超过合法沙盒的大小，请核实内容。",true)
		return
	var raw := file.get_as_text()
	file.close()
	var parser := JSON.new()
	if parser.parse(raw)!=OK:
		_tell("文件内容无法读取，请检查 .sbx 格式。",true)
		return
	_load_data(parser.data)
