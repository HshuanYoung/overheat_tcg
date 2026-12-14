extends Control

const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Piece := preload("res://duel_piece.gd")
const Pet := preload("res://duel_pet.gd")
const CATALOG_PAGE := 6
# Full games use the Web winReason codes (BattleField.tsx) and card-specific
# outcomes. Preset games already supply localized, more detailed sentences.
const WIN_REASONS := {
	"DECK_OUT_DRAW": "{loser}在抽牌阶段牌库已空",
	"DECK_OUT_DRAW_EFFECT": "{loser}因效果抽牌时牌库已空",
	"DECK_OUT_DAMAGE": "{loser}受到伤害时牌库不足",
	"DECK_OUT_BATTLE_DAMAGE": "{loser}受到战斗伤害时牌库不足",
	"DECK_OUT_EFFECT_DAMAGE": "{loser}受到效果伤害时牌库不足",
	"DECK_OUT_DECK_MOVE": "{loser}从牌库移动卡牌时牌库不足",
	"DECK_OUT_COST": "{loser}支付费用时牌库不足",
	"EROSION_BACK_FULL": "{loser}的背面侵蚀达到 10 张",
	"SURRENDER": "{loser}认输",
	"TIMEOUT_LOSS": "{loser}操作超时",
	"TIMEOUT": "{loser}未能在限定时间内重连",
	"HOST_LEFT": "托管玩家已离开房间",
	"CLOSED": "房间已关闭",
	"RULE_ERROR": "规则结算中断，本局已关闭",
	"CARD_EFFECT_SPECIAL_WIN": "{winner}因卡牌效果获得特殊胜利",
	"KATHERINE_BACKLASH": "{loser}未能用「凯萨琳」的效果击败对手，因而败北",
	"BT06_R01_SPECIAL_WIN": "{winner}因「迪凯」的效果获得特殊胜利",
	"BT08_B09_WEALTH_SPECIAL_WIN": "{winner}的财富达到 15 以上，触发「财富的马车」获胜",
}
const RULES := """初次对战
鼠标放在手牌上可看大图。点一下卡牌，在卡旁选「出牌」「发动」或「详情」。右键或 Esc 收起菜单，退回上一步时只会撤销尚未提交的选择。

胜负
背面侵蚀达到 10 张，或抽牌、承伤时牌库不足，即告败北。正面与背面侵蚀合计达到 10 张时女神化，受到的战斗伤害翻倍。

起手与侵蚀
起手 4 张，可换任意张。先手的首回合不抽牌、不能攻击。侵蚀阶段可以将 1 张正面侵蚀收回手牌，其余正面侵蚀送墓，收回时还要将牌顶 1 张转为背面侵蚀。

出牌与费用
点亮框手牌后选择出牌。同色菲晶可弃置抵 3 费，竖置单位可横置抵 1 费，余下费用以牌顶正面侵蚀支付。负费用则需要将正面侵蚀送墓。

进攻与防守
普通单位登场当回合不能攻击，速攻单位可以。选 1 名竖置单位或 2 名竖置单位组成联军进攻。防守时可横置 1 名竖置单位挡下攻击，或直接承受伤害。己方单位参战时，可以打出故事「逃脱」中止战斗。

效果与目标
黄框代表可选的卡。单个目标点选即提交。需要恰好几个指定对象时，选满后自动提交。可以少选的效果请点确认。橙色角标表示顺序，再次点选可撤销未确认的目标。支付费用需另外确认。

对抗
在响应窗口选择故事或可发动能力，或选择放行。右侧对抗链可查看待结算的卡牌和序号。最后加入的效果最先结算。结算中遇到需要你选择的步骤时，请按提示继续。

查看与操作
红色数字为伤害，白色或绿色数字为力量。右键或长按卡牌可看详情。点墓地、放逐、道具和正面侵蚀可查看公开区域。候选超过一页时可翻页，已选顺序会保留。"""
signal request(page: String)
var on_back: Callable
var watching := false
var share_code := ""
var page_kind := ""
var faces: Dictionary
var write_clipboard: Callable = _write_share
var _detail_fields := {}

func tutorial_rect(field: String) -> Rect2:
	if page_kind != "inspect" or not _detail_fields.has(field):
		return Rect2()
	var box: Rect2 = _detail_fields[field]
	return get_global_transform() * box

func _ready() -> void:
	z_index = 50
	size = UI.SCREEN.size
	mouse_filter = MOUSE_FILTER_STOP
	hide()

func dismiss() -> void:
	hide()
	UI.clear(self)
	_detail_fields.clear()
	on_back = Callable()
	page_kind = ""

func is_persistent_overlay() -> bool:
	return visible and page_kind in ["menu", "confirm", "exit_practice", "rules", "history", "catalog", "inspect", "pile", "instructions"]

func back() -> void:
	if on_back.is_valid():
		on_back.call()
	else:
		dismiss()

func _open(box: Rect2, title: String, previous := Callable(), kind := "", close_label := "") -> void:
	dismiss()
	page_kind = kind
	if get_viewport().gui_get_focus_owner():
		get_viewport().gui_release_focus()
	on_back = previous
	show()
	UI.panel(self, UI.SCREEN.grow(2), Color("020914db"))
	UI.panel(self, box, Color("0d2132"), Color("436270"), 21)
	if title:
		UI.text(self, title, Rect2(box.position + Vector2(45,24), Vector2(box.size.x - 254,67)), 33, UI.GOLD, true)
		var back_text := close_label if close_label else ("返回" if previous.is_valid() else "关闭")
		UI.button(self, back_text, Rect2(box.end.x-162,box.position.y+28,124,60), back)

func _duel_menu(players: Array, muted: Variant, observer := false) -> void:
	var panel_h := 616.0 if muted != null else 530.0
	var box := Rect2(500, 108, 600, panel_h)
	_open(box, "对局菜单", Callable(), "menu", "返回")
	var p1 := str(players[0]) if players.size() > 0 else "我方"
	var p2 := str(players[1]) if players.size() > 1 else "对手"
	for idx in 2:
		var id_label := UI.text(self, p1 if idx == 0 else p2, Rect2(540, 204 if idx == 0 else 272, 520, 40), 24, UI.ICE, true, true)
		id_label.name = "MenuPlayer%d" % idx
		id_label.autowrap_mode = TextServer.AUTOWRAP_OFF
		id_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	var vs_label := UI.text(self, "VS", Rect2(540, 244, 520, 28), 18, UI.GOLD, true, true)
	vs_label.name = "MenuVS"
	UI.panel(self, Rect2(560, 326, 480, 1), Color("43627088"), Color.TRANSPARENT, 0)
	var rows := [
		["返回牌桌", dismiss, UI.GREEN]
	]
	if muted != null:
		rows.append(["开启音效" if muted else "关闭音效", request.emit.bind("sound"), Color.TRANSPARENT])
	rows.append(["离开观战" if observer else "认输", request.emit.bind("leave" if observer else "surrender"), UI.RED])
	rows.append(["简易规则书", request.emit.bind("rules"), Color.TRANSPARENT])
	for i in range(rows.size()):
		var entry: Array = rows[i]
		UI.button(self, str(entry[0]), Rect2(560, 350 + i * 86, 480, 68), entry[1], entry[2], 26)

func menu(_reduced: bool, muted: Variant=null, players: Array=[]) -> void:
	_duel_menu(players if players.size() >= 2 else ["我方", "简单人机"], muted, false)

func _exit_practice() -> void:
	_open(Rect2(470,280,660,340), "退出练习？", request.emit.bind("menu"), "exit_practice")
	UI.text(self,"退出后本局将结束，无法继续。",Rect2(511,403,578,59),26,UI.PALE,false,true)
	UI.button(self,"继续对局",Rect2(518,500,267,75),dismiss,UI.GREEN,25)
	UI.button(self,"退出练习",Rect2(815,500,267,75),request.emit.bind("home"),UI.RED,25)

func online_menu(room: Dictionary, _user: String, _reduced := false, muted: Variant=null) -> void:
	var observer := int(room.get("seat", 0)) == 2
	var list: Array = room.get("players", [])
	var names := []
	for entry in list:
		if entry is Dictionary:
			names.append(str(entry.get("user", "")))
		else:
			names.append(str(entry))
	_duel_menu(names, muted, observer)

func confirm() -> void:
	_open(Rect2(470,280,660,340), "确认认输", request.emit.bind("menu"), "confirm")
	UI.text(self, "本局将立即结束，无法继续。", Rect2(511,403,578,59), 26, UI.PALE, false, true)
	UI.button(self, "继续对局", Rect2(518,500,267,75), dismiss, UI.GREEN, 25)
	UI.button(self, "确认认输", Rect2(815,500,267,75), request.emit.bind("concede"), UI.RED, 25)

func problem(description: String) -> void:
	_open(Rect2(470,280,660,340), "提示", Callable(), "problem")
	UI.text(self, description, Rect2(513,385,574,161), 24, UI.PALE, false, true)

func outcome(state: Dictionary, reduced := false) -> void:
	_open(Rect2(409,151,782,598), "", request.emit.bind("home"), "outcome")
	if int(state.winner) in [0,1]:
		var players: Array = state.get("players",[])
		for side in 2:
			var pet := Pet.new()
			pet.name = "ResultPet%d" % side
			UI.place(self,pet,Rect2(50 if side == 0 else 1240,294,310,310))
			pet.setup(players[side].get("petId","truth") if side < players.size() else "truth",side == 1)
			pet.reduced = reduced
			pet.mouse_filter = MOUSE_FILTER_IGNORE
			pet.react("win" if side == int(state.winner) else "lose")
	var won := int(state.winner) == 0
	var winner := "我方" if won else "对方"
	var loser := "对方" if won else "我方"
	if watching:
		winner = "A 席" if won else "B 席"
		loser = "B 席" if won else "A 席"
	var reason := str(state.reason)
	if state.scenario == "full":
		reason = str(WIN_REASONS.get(reason, "本局已结束，详情请查看行动记录")).format({
			"winner": winner, "loser": loser,
		})
	var title := "胜 利" if won else "败 北"
	if watching:
		title = winner+"获胜"
	if int(state.winner)<0:
		title="对局中止"
		if state.reason=="TIMEOUT":
			reason="重连等待超时"
	UI.text(self, "第 %d 回合     /     对局结束" % int(state.turn), Rect2(410,205,780,57), 24, UI.PALE, false, true)
	UI.text(self, title, Rect2(410,257,780,147), 86, UI.GOLD if won or watching else UI.RED, true, true)
	UI.text(self, reason, Rect2(450,406,700,70), 29, UI.ICE, false, true)
	if state.get("online"):
		UI.button(self,"返回联机大厅",Rect2(482,509,636,86),request.emit.bind("home"),UI.GOLD,30)
		UI.button(self,"行动记录",Rect2(482,619,636,74),history.bind(state.events,outcome.bind(state,reduced)),Color.TRANSPARENT,25)
		return
	UI.button(self, "再来一局", Rect2(482,509,636,86), request.emit.bind("again"), UI.GOLD, 30)
	UI.button(self, "行动记录", Rect2(482,619,301,74), history.bind(state.events, outcome.bind(state,reduced)), Color.TRANSPARENT, 25)
	UI.button(self, "返回首页", Rect2(817,619,301,74), request.emit.bind("home"), Color.TRANSPARENT, 25)

func _copy(words: String, rect: Rect2, points: int, paging := false, compact := false) -> RichTextLabel:
	var copy := RichTextLabel.new()
	copy.text = words
	copy.add_theme_font_override("normal_font", UI.body)
	copy.add_theme_font_size_override("normal_font_size", points)
	copy.add_theme_color_override("default_color", UI.ICE)
	copy.add_theme_constant_override("line_separation", 8)
	copy.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	if compact:
		rect.size.x -= 85
		var center := rect.get_center().y
		UI.button(self,"上翻",Rect2(rect.end.x+9,center-69,76,58),_scroll.bind(copy,-1), Color.TRANSPARENT,18)
		UI.button(self,"下翻",Rect2(rect.end.x+9,center+9,76,58),_scroll.bind(copy,1), Color.TRANSPARENT,18)
	elif paging:
		rect.size.x -= 144
		UI.button(self, "上翻", Rect2(1220,383,118,77), _scroll.bind(copy, -1), Color.TRANSPARENT, 22)
		UI.button(self, "下翻", Rect2(1220,483,118,77), _scroll.bind(copy, 1), Color.TRANSPARENT, 22)
	UI.place(self, copy, rect)
	return copy

func _scroll(copy: RichTextLabel, direction: int) -> void:
	var bar := copy.get_v_scroll_bar()
	bar.value += direction * maxf(1.0, bar.page - 48.0)

func rules(previous := Callable()) -> void:
	_open(Rect2(209,60,1182,780), "玩法说明", previous, "rules")
	_copy(RULES, Rect2(259,185,1082,601), 25, true)

func instructions(words: String) -> void:
	_open(Rect2(209,60,1182,780), "操作提示", Callable(), "instructions")
	_copy(words,Rect2(259,185,1082,601),25,true)

func history(events: Array, previous := Callable()) -> void:
	_open(Rect2(209,60,1182,780), "行动记录    /    最近 %d 条" % events.size(), previous, "history")
	var lines := PackedStringArray()
	for i in range(events.size()-1,-1,-1):
		lines.append("%03d     %s" % [i+1,events[i]])
	_copy("\n".join(lines), Rect2(259,185,1082,601), 25, true)

func notices() -> void:
	_open(Rect2(124,60,1352,780), "第三方许可", Callable(), "notices")
	var copy := TextEdit.new()
	copy.editable = false
	copy.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	copy.text = FileAccess.get_file_as_string("res://NOTICES.txt")
	copy.add_theme_font_size_override("font_size", 20)
	UI.place(self, copy, Rect2(167,185,1266,601))

func pile(title: String, cards: Array, page := 0) -> void:
	_open(Rect2(165,121,1270,658), "%s    /    %d 张" % [title, cards.size()], Callable(), "pile")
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

func catalog(title: String, cards: Array, previous := Callable(), index := 0) -> void:
	var total := 0
	var units := 0
	for card in cards:
		total += int(card.copies)
		if card.type == "UNIT":
			units += int(card.copies)
	_open(Rect2(60,27,1480,846), title + "    /    预组一览", previous, "catalog")
	var detail := "%d 种     ·     单位 %d     ·     故事 %d     ·     共 %d 张" % [cards.size(), units, total-units, total]
	UI.text(self, detail, Rect2(693,54,650,62), 23, UI.PALE, false, true)
	var start := index * CATALOG_PAGE
	for n in range(mini(CATALOG_PAGE, cards.size()-start)):
		var card: Dictionary = cards[start+n]
		var box := Rect2(98 + 711 * (n % 2), 144 + 202 * floori(n / 2.0), 692, 187)
		var previous_page := catalog.bind(title, cards, previous, index)
		var entry := UI.button(self, "", box, inspect.bind(card, previous_page))
		entry.set_meta("face", card.ref)
		var face := UI.face(card)
		var color: Color = Piece.TONES.get(card.color, UI.ICE)
		if face:
			UI.picture(entry, face, Rect2(14,10,121,167))
		UI.panel(entry, Rect2(146,20,5,145), Color(color,.7), Color.TRANSPARENT, 3)
		UI.text(entry, card.name, Rect2(169,8,403,52), 26, UI.ICE, true)
		UI.text(entry, "× %d" % int(card.copies), Rect2(581,9,94,47), 25, UI.GOLD, true, true)
		var line := "%s色     %d 费" % [Board.COLORS.get(card.color, "无"), int(card.cost)]
		if card.type == "UNIT":
			line += "     力量 %d     伤害 %d" % [int(card.power), int(card.damage)]
		else:
			line += "     道具" if card.type == "ITEM" else "     故事"
		UI.text(entry, line, Rect2(169,60,497,38), 21, color, true)
		var words := str(card.desc)
		if words.length() > 48:
			words = words.left(46) + "…"
		UI.text(entry, words, Rect2(169,99,493,76), 21, UI.PALE)
	var pages := ceili(cards.size()/float(CATALOG_PAGE))
	UI.button(self, "上一页", Rect2(99,770,234,70), catalog.bind(title, cards, previous, index-1)).disabled = index == 0
	UI.text(self, "%d  /  %d" % [index+1, pages], Rect2(357,770,155,70), 26, UI.GOLD, true, true)
	UI.button(self, "下一页", Rect2(535,770,234,70), catalog.bind(title, cards, previous, index+1)).disabled = index+1 >= pages
	var status := UI.text(self, "点卡牌看详情    ·    网页分享码", Rect2(813,766,465,34), 19, UI.PALE)
	var code := share_code if share_code else "此预组暂无分享码"
	var points := 21
	while points > 15 and UI.bold.get_string_size(code, HORIZONTAL_ALIGNMENT_LEFT, -1, points).x > 460:
		points -= 1
	UI.text(self, code, Rect2(813,799,465,43), points, UI.ICE, true)
	UI.button(self, "复制分享码", Rect2(1291,770,207,70), _copy_share.bind(share_code, status), UI.GREEN, 23).disabled = share_code.is_empty()

func _write_share(code: String) -> bool:
	if not DisplayServer.has_feature(DisplayServer.FEATURE_CLIPBOARD):
		return false
	DisplayServer.clipboard_set(code)
	return true

func _copy_share(code: String, status: Label) -> void:
	if code.is_empty():
		return
	var copied := bool(write_clipboard.call(code))
	status.text = "已复制，在网页组卡页选择「导入」" if copied else "无法复制，请手动输入下方分享码"
	status.add_theme_color_override("font_color", UI.GREEN if copied else UI.RED)

func inspect(card: Dictionary, previous := Callable(), explain_fields := false) -> void:
	if not UI.can_inspect(card):
		return
	var heading := ""
	if card.get("zone") == "library":
		heading = "全卡图鉴    /    " + str(card.uniqueId)
	elif card.has("copies"):
		heading = "本局牌面    /    收录 %d 张" % int(card.copies)
	else:
		heading = "我方" if int(card.owner) == 0 else "对方"
		if watching:
			heading = "A 席" if int(card.owner) == 0 else "B 席"
		heading += "    /    %s    #%d" % [Board.zone_name(card), int(card.get("cardId",card.id))]
		if card.get("concealed",false):
			heading += "    /    仅自己可见"
		if card.zone == "exile" and card.get("exiled_by", 0):
			heading += "    /    放逐来源 #%d" % int(card.exiled_by)
	_open(Rect2(202,38,1196,824), heading, previous, "inspect")
	var face := UI.face(card)
	if face:
		UI.picture(self, face, Rect2(242,149,479,674))
	else:
		UI.text(self, card.name, Rect2(258,160,453,629), 52, UI.GOLD, true, true)
	_detail_fields.name = UI.text(self, card.name, Rect2(779,145,555,94), 34, UI.ICE, true).get_rect()
	var kind: String = Board.TYPES.get(card.type, "选项")
	var on_unit: bool = card.get("sourceZone",card.zone) == "unit"
	var multicolor: bool = on_unit and card.get("colors", []).size() > 1
	var category := "%s  /  %s%s色" % [kind, "原色 " if multicolor else "", Board.COLORS.get(card.color, "无")]
	var cost := "费用 %d" % int(card.cost)
	if card.get("baseCost",card.cost) != card.cost:
		cost += "（原 %d）"%int(card.baseCost)
	var info := category + "  /  " + cost
	if card.feijing:
		info += "  /  菲晶"
	if card.get("rush", false):
		info += "  /  速攻"
	if card.get("annihilation", false):
		info += "  /  歼灭"
	if card.get("shenyi", false):
		info += "  /  神依"
	if card.get("heroic", false):
		info += "  /  英勇"
	var line := UI.text(self, info, Rect2(780,242,550,52), 23, UI.GREEN)
	var points := line.get_theme_font_size("font_size")
	var left := UI.body.get_string_size(category + "  /  ",HORIZONTAL_ALIGNMENT_LEFT,-1,points).x
	var type_width := UI.body.get_string_size(category,HORIZONTAL_ALIGNMENT_LEFT,-1,points).x
	var cost_width := UI.body.get_string_size(cost,HORIZONTAL_ALIGNMENT_LEFT,-1,points).x
	_detail_fields.type = Rect2(line.position, Vector2(type_width,line.size.y))
	_detail_fields.cost = Rect2(line.position + Vector2(left,0), Vector2(cost_width,line.size.y))
	_detail_fields.color = _detail_fields.type
	var cursor := 297
	if card.type == "UNIT":
		var stats := "伤害 %d     力量 %d" % [int(card.damage), int(card.power)]
		if on_unit:
			stats += "     横置" if card.exhausted else "     竖置"
		_detail_fields.stats = UI.text(self, stats, Rect2(780,cursor,550,51), 25, UI.GOLD, true).get_rect()
		cursor += 54
		if multicolor:
			UI.text(self, "当前颜色    " + Board.color_names(card), Rect2(780,cursor,553,46), 23, UI.GREEN)
			cursor += 46
		var printed: Dictionary = faces.get(card.get("uniqueId",card.ref),{})
		if card.has("basePower"):
			printed = {"power":card.basePower,"damage":card.baseDamage}
		var bonus := Piece.bonus(card.merged({"zone":"unit"},true) if on_unit else card,printed)
		if bonus:
			UI.text(self, ("当前    " if card.has("uniqueId") else "本回合    ") + bonus, Rect2(780,cursor,553,46), 23, UI.GREEN, true)
			cursor += 46
		if card.get("blocked", false):
			UI.text(self, "本回合不能防御", Rect2(780,cursor,553,46), 23, UI.RED, true)
			cursor += 46
	var orders: Array = card.get("chainOrders",[])
	if orders:
		var numbers := PackedStringArray()
		for number in orders:
			numbers.append("#%d"%int(number))
		UI.text(self,"对抗序号    "+"    ".join(numbers),Rect2(780,cursor,550,46),23,UI.GOLD,true)
		cursor += 48
	UI.panel(self,Rect2(780,cursor+6,554,2),UI.LINE)
	cursor += 22
	var desc := str(card.desc) if card.desc else "无额外效果"
	var needs := Board.requirements(card)
	if needs and explain_fields:
		# Separate the two highlights so the color frame never crosses the effect.
		var requirement := UI.text(self,"颜色需求    "+needs,Rect2(780,cursor,552,42),22,UI.ICE)
		_detail_fields.color = requirement.get_rect()
		cursor += 66
	elif needs:
		desc = needs + "\n" + desc
	var influences: Array = card.get("influences",[])
	var content := _copy(desc,Rect2(780,cursor,552,735-cursor),22,false,desc.length()>90 or desc.count("\n")>=4 or influences.size()>1)
	var text_box := content.get_rect()
	text_box.size.y = clampf(content.get_content_height(),36.0,text_box.size.y)
	_detail_fields.effect = text_box
	if influences:
		content.push_color(UI.GOLD)
		content.add_text("\n\nINFLUENCED BY    影响来源")
		content.pop()
		for effect in influences:
			content.push_color(UI.GREEN)
			content.add_text("\n"+str(effect.source))
			content.pop()
			content.add_text("\n"+str(effect.description))
	var identity := str(card.get("uniqueId", card.ref))
	if card.get("pack",""):
		identity = str(card.pack) + "    /    " + identity
	if card.get("faction", ""):
		identity += "   /   " + str(card.faction)
	UI.text(self, identity, Rect2(780,751,532,51), 19, UI.PALE)
