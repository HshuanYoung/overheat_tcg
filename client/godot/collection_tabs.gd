extends RefCounted

const UI := preload("res://duel_theme.gd")
const KEYS := {"library":"我的卡组","inventory":"所有卡牌","backs":"卡背样式","ray":"雷亚收藏","pets":"桌宠"}
const ACCENT := Color("dc2626")

static func draw_bar(parent: Control, active: String, leave: Callable, switch_tab: Callable) -> void:
	UI.panel(parent, Rect2(0,0,1600,104), Color("101013"), Color.TRANSPARENT, 0)
	UI.panel(parent, Rect2(0,103,1600,1), Color("303036"), Color.TRANSPARENT, 0)
	var back := UI.button(parent, "‹   返回", Rect2(34,19,136,66), leave, Color.TRANSPARENT, 24)
	for state in ["normal","hover","pressed"]:
		back.add_theme_stylebox_override(state,UI.style(Color("202025") if state=="normal" else Color("35353c"), Color("36363d"),16))
	var x := 228
	for key in KEYS:
		var selected: bool = key == active
		var tab := UI.button(parent, KEYS[key], Rect2(x,19,180,66), switch_tab.bind(key), Color.TRANSPARENT, 25)
		tab.name = "Tab_" + key
		tab.add_theme_font_override("font",UI.bold)
		tab.add_theme_color_override("font_color",Color.WHITE if selected else Color("a1a1aa"))
		for state in ["normal","hover","pressed","focus"]:
			var fill := ACCENT if selected else (Color.TRANSPARENT if state=="normal" else Color("25252a"))
			var box := UI.style(fill,Color.TRANSPARENT,15)
			if state=="focus":
				box = UI.style(Color.TRANSPARENT, Color("ffffff70"),15,2)
			tab.add_theme_stylebox_override(state,box)
		x += 192
