extends Control

const UI := preload("res://duel_theme.gd")
const Catalog := preload("res://full_lobby.gd")

signal imported(entries: Array)

var catalog: Catalog
var field: LineEdit
var notice: Label

func open(source: Catalog, code := "") -> void:
	catalog = source
	var importing := code.is_empty()
	size = UI.SCREEN.size
	mouse_filter = Control.MOUSE_FILTER_STOP
	UI.panel(self,UI.SCREEN.grow(4),Color("010b14db"))
	UI.panel(self,Rect2(277,165,1046,500),UI.INK,UI.LINE,22)
	UI.text(self,"导入分享码" if importing else "卡组分享码",Rect2(333,193,892,75),35,UI.ICE,true)
	var description := "输入或粘贴分享码。导入后可修改，保存时会新建卡组。" if importing else "分享码保留牌表中的版本和稀有度，可在网页或客户端导入。"
	UI.text(self,description,Rect2(333,261,936,68),23,UI.PALE)
	field = LineEdit.new()
	field.add_theme_font_override("font",UI.body)
	field.add_theme_font_size_override("font_size",21)
	for key in ["normal","focus","read_only"]:
		var shape := UI.style(Color("081927"),UI.GREEN if key=="focus" else UI.LINE,11,2)
		shape.content_margin_left=15
		shape.content_margin_right=15
		field.add_theme_stylebox_override(key,shape)
	field.editable=importing
	field.clear_button_enabled=importing
	field.placeholder_text="请输入分享码"
	field.text=code
	UI.place(self,field,Rect2(333,340,932,78))
	notice=UI.text(self,"",Rect2(333,427,932,82),21,UI.RED,true)
	UI.button(self,"返回",Rect2(333,540,250,77),dismiss)
	if importing:
		UI.button(self,"粘贴",Rect2(602,540,279,77),_paste,UI.GREEN)
		UI.button(self,"导入为新卡组",Rect2(900,540,365,77),_import,UI.GOLD)
		field.text_submitted.connect(func(_value): _import())
	else:
		UI.button(self,"复制分享码",Rect2(900,540,365,77),_copy,UI.GOLD)

func dismiss() -> void:
	hide()
	queue_free()

func _paste() -> void:
	var value := str(catalog.read_clipboard.call()).strip_edges()
	if not value:
		notice.text="剪贴板中没有分享码，可以直接输入。"
		return
	notice.text=""
	field.text=value

func _import() -> void:
	var refs: Array = Array(catalog.engine.decode_code(field.text.strip_edges()))
	if refs.size()!=50 or not refs.all(func(ref): return catalog.cards.has(ref)):
		notice.text=Catalog.ERRORS.get(catalog.engine.last_error(),"分享码无效，请检查是否完整。")
		return
	dismiss()
	imported.emit(refs.map(func(ref): return {"id":ref}))

func _copy() -> void:
	if not DisplayServer.has_feature(DisplayServer.FEATURE_CLIPBOARD):
		notice.text="当前设备无法复制，请手动选取分享码。"
		return
	DisplayServer.clipboard_set(field.text)
	notice.text="已复制分享码。"
	notice.add_theme_color_override("font_color",UI.GREEN)
