extends Control

const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Piece := preload("res://duel_piece.gd")
const PAGE := 12
const TYPES := {"":"全部", "UNIT":"单位", "STORY":"故事", "ITEM":"道具"}
const ERRORS := {"god":"神蚀卡不能超过 10 张", "copies":"同编号的卡合计不能超过 4 张",
	"versions":"同一张牌的原版和调整版不能混用", "unknown":"牌表中含有未收录的卡", "size":"牌组必须有 50 张"}

signal leave
signal battle(view: Dictionary)
signal details(card: Dictionary)
signal problem(message: String)

var engine: Object
var checkpoint: String
var starter: Array
var current: Dictionary
var cards := {}
const SECOND_OHR := ["101140098:OHR","103000082:OHR","104010124:OHR"]
var _later_printings := {}
var decklist: Array
var filtered: Array
var imported: Array
var preview: Dictionary
var code := ""
var search := ""
var category := ""
var color := ""
var page := 0
var importing := false
var order := "first"
var grid: Control
var detail: Control
var field: LineEdit
var read_clipboard: Callable = DisplayServer.clipboard_get
var worker: Thread

func _ready() -> void:
	size = UI.SCREEN.size
	hide()

func _request(request: Dictionary) -> Dictionary:
	return _decode(engine.dispatch(JSON.stringify(request,"",false,true)))

func _decode(raw: String) -> Dictionary:
	var output: Variant = JSON.parse_string(raw) if raw else null
	if output is Dictionary:
		return output
	return {"error": engine.last_error() if engine.last_error() else "对战内核未返回有效结果。"}

func open(path: String, default_code: String) -> void:
	checkpoint = path
	if prepare(default_code):
		_screen()

func select_site_catalog(count: int) -> bool:
	# Store, collection and sandbox hold this dictionary by reference.
	# Restrict only the known earlier release, never truncate by position.
	if count not in [654,657]:
		return false
	if count==654 and cards.size()==657:
		if not cards.has_all(SECOND_OHR):
			return false
		for ref in SECOND_OHR:
			_later_printings[ref]=cards[ref]
			cards.erase(ref)
	elif count==657 and _later_printings:
		cards.merge(_later_printings)
		_later_printings.clear()
	return cards.size()==count

func encode_code(refs: PackedStringArray) -> String:
	if _later_printings:
		return engine.encode_code(refs,true)
	return engine.encode_code(refs)

func prepare(default_code: String) -> bool:
	if not engine:
		if not ClassDB.class_exists("OverheatFullSession"):
			problem.emit("未检测到全卡对战内核，请检查客户端版本。")
			return false
		engine = ClassDB.instantiate("OverheatFullSession")
	if cards.is_empty():
		var result := _request({"op":"catalog"})
		if result.get("error","") or not result.get("cards",[]) is Array:
			problem.emit(result.get("error","无法加载卡库。"))
			return false
		for card in result.get("cards",[]):
			card.zone = "library"
			cards[card.uniqueId] = card
		if cards.size() != 657:
			cards.clear()
			problem.emit("卡库数据不完整，请检查安装内容。")
			return false
		if default_code.is_empty():
			return true
		starter = Array(engine.decode_code(default_code))
		if starter.size() != 50:
			cards.clear()
			problem.emit("未找到试用所需的基础牌组。")
			return false
	return true

func _screen() -> void:
	UI.clear(self)
	show()
	UI.panel(self,UI.SCREEN.grow(5),Color("061420f9"))
	UI.panel(self,Rect2(-5,-5,1610,91),Color("0e2333"),UI.LINE)
	UI.button(self,"首页",Rect2(27,12,120,60),leave.emit)
	UI.text(self,"全卡对战",Rect2(174,8,211,68),34,UI.ICE,true)
	UI.button(self,"全卡图鉴",Rect2(421,12,184,60),_tab.bind(false),Color.TRANSPARENT if importing else UI.GOLD)
	UI.button(self,"导入牌组",Rect2(619,12,184,60),_tab.bind(true),UI.GOLD if importing else Color.TRANSPARENT)
	if FileAccess.file_exists(checkpoint):
		UI.button(self,"继续上局",Rect2(833,12,180,60),restore,UI.GREEN)
	var x := 1172
	for side in ["first","second"]:
		UI.button(self,"我方先手" if side=="first" else "我方后手",Rect2(x,12,191,60),_order.bind(side),UI.GREEN if side==order else Color.TRANSPARENT)
		x += 204
	grid = UI.layer(self)
	detail = UI.layer(self)
	field = LineEdit.new()
	field.add_theme_font_override("font",UI.body)
	field.add_theme_font_size_override("font_size",23)
	var input_style := UI.style(Color("102b3d"),UI.LINE)
	input_style.content_margin_left = 17
	input_style.content_margin_right = 14
	field.add_theme_stylebox_override("normal",input_style)
	field.add_theme_stylebox_override("focus",UI.style(Color.TRANSPARENT,UI.GREEN))
	field.clear_button_enabled = true
	field.max_length = 100
	field.placeholder_text = "输入网页分享码" if importing else "搜卡名、编号、系列、势力或效果"
	field.text = code if importing else search
	field.text_changed.connect(_edit)
	field.text_submitted.connect(_entered)
	UI.place(self,field,Rect2(33,107,737 if importing else 451,62))
	if importing:
		UI.button(self,"粘贴",Rect2(787,107,122,62),_paste)
		UI.button(self,"读取",Rect2(925,107,129,62),_import,UI.GREEN)
		_import_grid()
	else:
		_filters()
		_filter()

func _entered(_value: String) -> void:
	field.release_focus()
	if importing:
		_import()

func _order(value: String) -> void:
	order = value
	_screen()

func _tab(value: bool) -> void:
	if value != importing:
		importing = value
		page = 0
		preview = {}
		_screen()

func _edit(value: String) -> void:
	page = 0
	preview = {}
	if importing:
		code = value.strip_edges()
		imported.clear()
		_import_grid()
	else:
		search = value
		_filter()

func _paste() -> void:
	field.text = str(read_clipboard.call()).strip_edges()
	_edit(field.text)
	_import()

func _import() -> void:
	var refs: Array = Array(engine.decode_code(code))
	if refs.size() != 50 or not refs.all(func(ref): return cards.has(ref)):
		imported.clear()
		_import_grid(ERRORS.get(engine.last_error(),"分享码无效，请检查是否完整。"))
		return
	imported = refs
	page = 0
	preview = {}
	_import_grid()

func _import_grid(error := "") -> void:
	if imported.is_empty():
		UI.clear(grid)
		UI.clear(detail)
		UI.text(grid,"从网页导入 50 张牌",Rect2(57,273,920,85),45,UI.ICE,true)
		UI.text(grid,"在网页版组卡页复制分享码，粘贴到上方输入框。\n确认牌表后，双方使用相同牌组，各自随机洗牌。",Rect2(59,375,931,118),26,UI.PALE)
		UI.text(grid,error,Rect2(59,510,910,76),24,UI.RED,true)
		UI.button(grid,"载入示例牌组",Rect2(59,629,308,75),_example,UI.GOLD)
		UI.text(grid,"可用示例熟悉导入流程",Rect2(387,630,484,74),21,UI.PALE)
		UI.picture(detail,UI.sleeve,Rect2(1101,184,421,566))
		return
	filtered = _group(imported)
	_grid()

func _example() -> void:
	field.text = engine.encode_code(PackedStringArray(starter))
	_edit(field.text)
	_import()

func _filters() -> void:
	var x := 502
	for key in TYPES:
		UI.button(self,TYPES[key],Rect2(x,107,129,62),_set_filters.bind(key,color),UI.GREEN if category==key else Color.TRANSPARENT,22)
		x += 140
	x = 34
	for key in ["","WHITE","RED","GREEN","BLUE","YELLOW"]:
		var name_tag := "全部颜色" if not key else str(Board.COLORS[key])+"色"
		var tint: Color = Piece.TONES.get(key,UI.GREEN)
		UI.button(self,name_tag,Rect2(x,181,160,49),_set_filters.bind(category,key),tint if color==key else Color.TRANSPARENT,20)
		x += 172

func _set_filters(kind: String, tone: String) -> void:
	category = kind
	color = tone
	page = 0
	preview = {}
	_screen()

func _filter() -> void:
	filtered = []
	var needle := search.strip_edges().to_lower()
	for card in cards.values():
		if category and card.type != category or color and card.color != color:
			continue
		if needle:
			var terms := "%s %s %s %s %s" % [card.name,card.uniqueId,card.pack,card.faction,card.desc]
			if str(card.uniqueId).ends_with(":adjusted"):
				terms += " 调整版"
			if not needle in terms.to_lower():
				continue
		filtered.append(card)
	_grid()

func _group(refs: Array) -> Array:
	var entries := {}
	for ref in refs:
		if not entries.has(ref):
			var card: Dictionary = cards[ref].duplicate()
			card.zone = "catalog"
			card.copies = 0
			entries[ref] = card
		entries[ref].copies += 1
	return entries.values()

func _grid() -> void:
	UI.clear(grid)
	UI.clear(detail)
	if not filtered:
		UI.text(grid,"没有找到卡牌，试试其他关键词或颜色。",UI.SCREEN,27,UI.PALE,false,true)
		return
	var pages := ceili(filtered.size()/float(PAGE))
	page = clampi(page,0,pages-1)
	if not preview or preview not in filtered:
		preview = filtered[page*PAGE]
	if importing:
		var marks := imported.filter(func(ref): return cards[ref].godMark).size()
		UI.text(grid,"通过构筑校验    /    50 张    ·    神蚀 %d 张    ·    %d 种" % [marks,filtered.size()],Rect2(35,178,1004,52),24,UI.GREEN,true)
	for i in range(mini(PAGE,filtered.size()-page*PAGE)):
		var card: Dictionary = filtered[page*PAGE+i]
		var tile := UI.button(grid,"",Rect2(33+(i%6)*172,246+floori(i/6.0)*273,161,262),_choose.bind(card))
		tile.set_meta("ref",card.uniqueId)
		var texture := UI.face(card)
		if texture:
			UI.picture(tile,texture,Rect2(8,7,145,198))
		var stamp: String = "× %d" % int(card.copies) if importing else str(card.rarity)
		if str(card.uniqueId).ends_with(":adjusted"):
			stamp = "调整" + (" "+stamp if importing else "")
		UI.panel(tile,Rect2(5,5,77,32),UI.DEEP,UI.LINE)
		UI.text(tile,stamp,Rect2(6,5,75,32),17,UI.GOLD,true,true)
		var title := str(card.name).get_slice("「",0) if str(card.name).length()>16 else str(card.name)
		UI.text(tile,title,Rect2(5,201,151,60),19,UI.ICE,true,true)
	UI.button(grid,"上一页",Rect2(34,803,174,67),_goto.bind(page-1)).disabled = page == 0
	UI.text(grid,"%d / %d   ·   共 %d 种" % [page+1,pages,filtered.size()],Rect2(218,801,310,70),23,UI.ICE,true,true)
	UI.button(grid,"下一页",Rect2(535,803,174,67),_goto.bind(page+1)).disabled = page+1 >= pages
	UI.button(grid,"随机选卡",Rect2(848,803,206,67),_random)
	_choose(preview)

func _goto(index: int) -> void:
	page = index
	preview = {}
	_grid()

func _random() -> void:
	var idx := randi_range(0,filtered.size()-1)
	page = floori(idx / float(PAGE))
	preview = filtered[idx]
	_grid()

func _choose(card: Dictionary) -> void:
	preview = card
	for tile in grid.get_children():
		if tile.has_meta("ref") and tile.visible:
			var active: bool = tile.get_meta("ref") == card.uniqueId
			tile.add_theme_stylebox_override("normal",UI.style(Color("204354") if active else UI.INK,UI.GREEN if active else UI.LINE,10,3 if active else 1))
	UI.clear(detail)
	UI.panel(detail,Rect2(1082,107,493,763),UI.INK,UI.LINE,17)
	var tone: Color = Piece.TONES.get(card.color,UI.PALE)
	var title := str(card.name) + (" · 调整版" if str(card.uniqueId).ends_with(":adjusted") else "")
	UI.text(detail,title,Rect2(1096,121,464,69),29,UI.ICE,true,true)
	var identity := "%s   /   %s  ·  %s" % [str(card.uniqueId),str(card.pack),str(card.faction)]
	UI.text(detail,identity,Rect2(1102,188,452,42),19,UI.PALE,false,true)
	var box := UI.button(detail,"",Rect2(1102,246,185,260),details.emit.bind(card))
	UI.picture(box,UI.face(card),Rect2(0,0,185,260))
	var stats := "%s    /    %s色\n费用   %d" % [Board.TYPES.get(card.type,"卡牌"),Board.COLORS.get(card.color,"无"),int(card.cost)]
	if card.type == "UNIT":
		stats += "\n力量   %d\n伤害   %d" % [int(card.power),int(card.damage)]
	UI.text(detail,stats,Rect2(1312,242,246,152),23,tone,true)
	var words := Board.requirements(card)
	if card.rush:
		words += "  速攻"
	if card.feijing:
		words += "  菲晶"
	UI.text(detail,words,Rect2(1312,391,246,106),19,UI.GOLD,true)
	UI.text(detail,str(card.desc).left(70) + ("…" if str(card.desc).length()>70 else "") if card.desc else "无额外效果",Rect2(1103,516,451,142),21,UI.PALE)
	UI.button(detail,"查看完整牌面",Rect2(1102,671,451,57),details.emit.bind(card),Color.TRANSPARENT,21)
	var note := "双方同组，起手随机" if importing else "仅限演练，自动补齐牌组并将此卡放入起手"
	UI.text(detail,note,Rect2(1099,734,458,50),20,UI.PALE,false,true)
	UI.button(detail,"开始对局" if importing else "单卡试用",Rect2(1102,786,451,67),_confirm,UI.GOLD,26)

func _confirm() -> void:
	if not FileAccess.file_exists(checkpoint):
		_launch()
		return
	var box := UI.layer(self)
	box.mouse_filter = Control.MOUSE_FILTER_STOP
	UI.panel(box,UI.SCREEN.grow(2),Color("020914db"))
	UI.panel(box,Rect2(419,292,762,320),UI.INK,UI.LINE)
	UI.text(box,"开始新对局？",Rect2(447,317,706,72),32,UI.GOLD,true,true)
	UI.text(box,"此操作会替换上次全卡对局的存档。四套预组存档会保留。",Rect2(447,388,706,90),23,UI.PALE,false,true)
	UI.button(box,"返回",Rect2(460,506,326,69),box.queue_free)
	UI.button(box,"确认替换",Rect2(814,506,326,69),_launch,UI.GOLD)

func _practice_deck(card: Dictionary) -> Array:
	# The starter uses no god marks. Replace a single slot, or one matching
	# base ID to keep printings sharing a group within the four-copy limit.
	var refs: Array = starter.duplicate()
	var index := refs.find_custom(func(ref): return str(ref).left(9) == card.ref)
	refs.remove_at(maxi(0,index))
	refs.push_front(card.uniqueId)
	return refs

func _launch() -> void:
	var refs := imported if importing else _practice_deck(preview)
	if not engine.encode_code(PackedStringArray(refs)):
		problem.emit(ERRORS.get(engine.last_error(),"未能验证牌组。"))
		return
	var request := {"op":"start","deck":refs,"order":order,"auto":true}
	if not importing:
		request.practice = preview.uniqueId
		request.opponent = starter
	start(request)

func start(request: Dictionary) -> void:
	var config := request.duplicate()
	config.seed = randi_range(1,2147483647)
	_enter(config,_request(config))

func restore() -> void:
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(checkpoint))
	if not data is Dictionary or not data.get("request") is Dictionary or not data.has("save") or data.request.get("op") != "start" or data.request.get("auto") != true:
		problem.emit("全卡对局存档无法读取，原文件已保留。")
		return
	var refs = data.request.get("deck")
	if not refs is Array or refs.size() != 50 or not refs.all(func(ref): return ref is String and cards.has(ref)) or not engine.encode_code(PackedStringArray(refs)):
		problem.emit("全卡对局存档的牌组无效，原文件已保留。")
		return
	_enter(data.request,_request({"op":"resume","save":data.save}))

func _enter(request: Dictionary, view: Dictionary) -> void:
	if view.get("error","") or not view.has("players"):
		problem.emit(view.get("error","未能创建全卡对局。"))
		return
	current = request
	decklist = _group(current.deck)
	hide()
	battle.emit(view)

func act(revision: int, ids: Array) -> Dictionary:
	# A single act may resolve an entire computer turn. Only the sealed native
	# session runs on the worker. Every scene or file update stays on this thread.
	var request := {"op":"act","revision":revision,"ids":ids}
	worker = Thread.new()
	if worker.start(Callable(engine,"dispatch").bind(JSON.stringify(request))) != OK:
		worker = null
		return _request(request)
	while worker.is_alive():
		await get_tree().process_frame
	var raw: String = worker.wait_to_finish()
	worker = null
	return _decode(raw)

func _exit_tree() -> void:
	if worker and worker.is_started():
		worker.wait_to_finish()

func snapshot() -> String:
	var response := _request({"op":"save"})
	if not response.has("save"):
		return ""
	return JSON.stringify({"request":current,"save":response.save},"",false,true)
