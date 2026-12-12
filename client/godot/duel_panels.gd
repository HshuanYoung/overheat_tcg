extends Control

const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Piece := preload("res://duel_piece.gd")
const RULES := """胜负
背面侵蚀达到 10 张，或抽牌、承伤时牌库不足，即告败北。正面与背面侵蚀合计达到 10 张时女神化，受到的战斗伤害翻倍。

起手与侵蚀
起手 4 张，可换任意张。先手的首回合不抽牌、不能攻击。侵蚀阶段可以将 1 张正面侵蚀收回手牌，其余正面侵蚀送墓，收回时还要将牌顶 1 张转为背面侵蚀。

出牌与费用
点亮框手牌后确认出牌。同色菲晶可弃置抵 3 费，竖置单位可横置抵 1 费，余下费用以牌顶正面侵蚀支付。负费用则需要将正面侵蚀送墓。

进攻与防守
新登场与横置单位不能攻击。选 1 名单位或 2 名联军进攻。防守时可横置 1 名竖置单位挡下攻击，或直接承受伤害。参战时可以打出故事「逃脱」中止战斗。

查看与操作
牌面下方数字依次是力量与伤害。点卡牌后，再点右侧预览可查看完整牌面。点已选卡牌可取消。点侵蚀或墓地可查看对应卡牌。代打一步会直接执行当前一步，动作无法撤回。"""
signal request(page: String)
var on_back: Callable

func _ready() -> void:
	size = UI.SCREEN.size
	mouse_filter = MOUSE_FILTER_STOP
	hide()

func dismiss() -> void:
	hide()
	UI.clear(self)
	on_back = Callable()

func back() -> void:
	if on_back.is_valid():
		on_back.call()
	else:
		dismiss()

func _open(box: Rect2, title: String, previous := Callable()) -> void:
	dismiss()
	if get_viewport().gui_get_focus_owner():
		get_viewport().gui_release_focus()
	on_back = previous
	show()
	UI.panel(self, UI.SCREEN.grow(2), Color("020914db"))
	UI.panel(self, box, Color("0d2132"), Color("436270"), 21)
	if title:
		UI.text(self, title, Rect2(box.position + Vector2(45,24), Vector2(box.size.x - 254,67)), 33, UI.GOLD, true)
		UI.button(self, "返回" if previous.is_valid() else "关闭", Rect2(box.end.x-162,box.position.y+28,124,60), back)

func menu(reduced: bool) -> void:
	_open(Rect2(487,101,626,698), "对局菜单")
	var animation := "开启动态效果" if reduced else "减少动态效果"
	var labels := ["继续对局", "战术演练", animation, "保存并返回首页", "认输"]
	var handlers := [dismiss, request.emit.bind("practice"), request.emit.bind("motion"), request.emit.bind("home"), request.emit.bind("surrender")]
	for i in range(labels.size()):
		var tint := UI.GREEN if i == 0 else (UI.RED if i == 4 else Color.TRANSPARENT)
		UI.button(self, labels[i], Rect2(540,242+103*i,520,78), handlers[i], tint, 26)

func confirm() -> void:
	_open(Rect2(470,280,660,340), "确认认输", request.emit.bind("menu"))
	UI.text(self, "本局将立即结束，无法继续。", Rect2(511,403,578,59), 26, UI.PALE, false, true)
	UI.button(self, "继续对局", Rect2(518,500,267,75), dismiss, UI.GREEN, 25)
	UI.button(self, "确认认输", Rect2(815,500,267,75), request.emit.bind("concede"), UI.RED, 25)

func problem(description: String) -> void:
	_open(Rect2(470,280,660,340), "提示")
	UI.text(self, description, Rect2(513,385,574,161), 24, UI.PALE, false, true)

func outcome(state: Dictionary) -> void:
	_open(Rect2(409,151,782,598), "", request.emit.bind("home"))
	var won := int(state.winner) == 0
	UI.text(self, "第 %d 回合     /     对局结束" % int(state.turn), Rect2(410,205,780,57), 24, UI.PALE, false, true)
	UI.text(self, "胜 利" if won else "败 北", Rect2(410,257,780,147), 86, UI.GOLD if won else UI.RED, true, true)
	UI.text(self, state.reason, Rect2(450,406,700,70), 29, UI.ICE, false, true)
	UI.button(self, "再来一局", Rect2(482,509,636,86), request.emit.bind("again"), UI.GOLD, 30)
	UI.button(self, "行动记录", Rect2(482,619,301,74), history.bind(state.events, outcome.bind(state)), Color.TRANSPARENT, 25)
	UI.button(self, "返回首页", Rect2(817,619,301,74), request.emit.bind("home"), Color.TRANSPARENT, 25)

func _copy(words: String, rect: Rect2, points: int) -> void:
	var copy := RichTextLabel.new()
	copy.text = words
	copy.add_theme_font_override("normal_font", UI.body)
	copy.add_theme_font_size_override("normal_font_size", points)
	copy.add_theme_color_override("default_color", UI.ICE)
	copy.add_theme_constant_override("line_separation", 8)
	copy.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
	UI.place(self, copy, rect)

func rules() -> void:
	_open(Rect2(209,60,1182,780), "玩法说明")
	_copy(RULES, Rect2(259,185,1082,601), 25)

func history(events: Array, previous := Callable()) -> void:
	_open(Rect2(209,60,1182,780), "行动记录    /    最近 %d 条" % events.size(), previous)
	var lines := PackedStringArray()
	for i in range(events.size()-1,-1,-1):
		lines.append("%03d     %s" % [i+1,events[i]])
	_copy("\n".join(lines), Rect2(259,185,1082,601), 25)

func notices() -> void:
	_open(Rect2(124,60,1352,780), "第三方许可")
	var copy := TextEdit.new()
	copy.editable = false
	copy.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	copy.text = FileAccess.get_file_as_string("res://NOTICES.txt")
	copy.add_theme_font_size_override("font_size", 20)
	UI.place(self, copy, Rect2(167,185,1266,601))

func pile(title: String, cards: Array, page := 0) -> void:
	_open(Rect2(165,121,1270,658), "%s    /    %d 张" % [title, cards.size()])
	if cards.is_empty():
		UI.text(self, "此区域暂无卡牌", UI.SCREEN, 30, UI.PALE, false, true)
		return
	var start := page * 5
	var count := mini(5, cards.size() - start)
	for n in range(count):
		var tile := Piece.new()
		add_child(tile)
		var card: Dictionary = cards[cards.size()-1-start-n]
		var x := 800 - 120 * count + 12 + n * 240
		tile.setup(card, Rect2(x,298,216,288), false, "", false)
		tile.pressed.connect(inspect.bind(card, pile.bind(title, cards, page)))
		UI.text(self, "#%d" % int(card.id), Rect2(x,587,216,58), 20, UI.PALE, false, true)
	UI.button(self, "上一页", Rect2(386,665,216,68), pile.bind(title, cards, page-1)).disabled = page == 0
	UI.text(self, "%d / %d" % [page+1, ceili(cards.size()/5.0)], Rect2(620,665,360,68), 24, UI.GOLD, true, true)
	UI.button(self, "下一页", Rect2(998,665,216,68), pile.bind(title, cards, page+1)).disabled = start+count >= cards.size()

func inspect(card: Dictionary, previous := Callable()) -> void:
	var heading := "我方" if int(card.owner) == 0 else "对方"
	heading += "    /    %s    #%d" % [Board.ZONES.get(card.zone, "卡牌"), int(card.id)]
	_open(Rect2(202,38,1196,824), heading, previous)
	var face := UI.art(card.ref)
	if face:
		UI.picture(self, face, Rect2(242,149,479,674))
	else:
		UI.text(self, card.name, Rect2(258,160,453,629), 52, UI.GOLD, true, true)
	UI.text(self, card.name, Rect2(779,190,555,116), 38, UI.ICE, true)
	var kind := "单位" if card.type == "UNIT" else "故事"
	var info := "%s  /  %s色  /  费用 %d" % [kind, Board.COLORS.get(card.color, "无"), int(card.cost)]
	if card.feijing:
		info += "  /  菲晶"
	UI.text(self, info, Rect2(780,318,550,67), 25, UI.GREEN)
	if card.type == "UNIT":
		var stats := "力量 %d     伤害 %d" % [int(card.power), int(card.damage)]
		if card.zone == "unit":
			stats += "     横置" if card.exhausted else "     竖置"
		UI.text(self, stats, Rect2(780,384,550,51), 25, UI.GOLD)
	_copy(card.desc if card.desc else "无额外效果", Rect2(780,485,552,258), 24)
	UI.text(self, card.ref, Rect2(780,751,532,51), 19, UI.PALE)
