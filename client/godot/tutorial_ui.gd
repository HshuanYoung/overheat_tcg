extends Control

const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
const CHAPTERS := [
	["卡牌介绍", "读懂卡面上的数值、颜色与效果"],
	["支付费用", "横置单位，用侵蚀支付剩余费用"],
	["发动效果", "发动能力并选择目标"],
	["战斗流程", "宣告攻击，再防守一次"],
	["女神化", "观察女神化前后的伤害变化"],
	["侵蚀处理", "比较全部送墓和取回一张的区别"],
	["胜利条件", "让对手的牌库不足以承受伤害"]
]
const NIGHT := Color("0a1323")
const LINE := Color("42536a")
const MUTED := Color("bccada")
const PROMPT := Vector2(654, 172)

signal chapter_requested(chapter: int)
signal exit_requested
signal restart_requested
signal back_requested
signal next_requested
signal pause_requested
signal resume_requested

var _target := Rect2()
var _step_key := []
var _hint: Panel

func _ready() -> void:
	size = UI.SCREEN.size
	mouse_filter = MOUSE_FILTER_IGNORE
	z_index = 60
	hide()

func close() -> void:
	hide()
	UI.clear(self)
	_step_key.clear()
	_target = Rect2()
	_hint = null
	queue_redraw()

func _page(modal := true) -> Control:
	close()
	var page := UI.layer(self)
	if modal:
		page.mouse_filter = MOUSE_FILTER_STOP
	show()
	return page

static func _first_open(completed: Array) -> int:
	for i in CHAPTERS.size():
		if not completed.has(i+1):
			return i+1
	return 0

static func _progress(parent: Control, area: Rect2, completed: Array) -> void:
	var width := (area.size.x-6*(CHAPTERS.size()-1))/CHAPTERS.size()
	for i in CHAPTERS.size():
		var segment := Rect2(area.position+Vector2(i*(width+6),0),Vector2(width,area.size.y))
		UI.panel(parent,segment,UI.GOLD if completed.has(i+1) else LINE,Color.TRANSPARENT,3)

static func _background(page: Control) -> void:
	UI.panel(page,UI.SCREEN,NIGHT,Color.TRANSPARENT,0)
	var night := UI.picture(page,preload("res://art/site/login.jpg"),Rect2(453,0,1147,900))
	night.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	var fade := GradientTexture2D.new()
	fade.gradient = Gradient.new()
	fade.gradient.colors = PackedColorArray([NIGHT,NIGHT,Color("0a132378"),Color("0a132316")])
	fade.gradient.offsets = PackedFloat32Array([0.0,0.29,0.56,1.0])
	UI.picture(page,fade,UI.SCREEN).stretch_mode = TextureRect.STRETCH_SCALE
	# A fan of full-art cards, with the same printings already used by the client.
	for pose in [["103000082:OHR",-149,54,-15],["104010124:OHR",149,54,15],["105110115:OHR",0,0,0]]:
		var rect := Rect2(1075+int(pose[1]),155+int(pose[2]),262,366)
		var frame := UI.panel(page,rect,NIGHT,UI.GOLD,8)
		var skin := frame.get_theme_stylebox("panel") as StyleBoxFlat
		skin.shadow_color = Color("00000094")
		skin.shadow_size = 24
		skin.shadow_offset = Vector2(0,10)
		frame.pivot_offset = rect.size/2
		frame.rotation_degrees = pose[3]
		var picture := UI.picture(frame,UI.art(pose[0]),Rect2(4,4,254,358))
		if pose[1] != 0:
			picture.modulate = Color("d6dbe7")

func show_catalog(completed: Array) -> void:
	var page := _page()
	_background(page)
	var back := Front.button(page,"Back","",Rect2(56,32,72,68),back_requested.emit)
	Front.icon(back,"back",Rect2(20,18,32,32))
	UI.text(page,"新手教程",Rect2(153,28,320,76),39,Color.WHITE,true)
	UI.text(page,"已完成  %d / %d" % [completed.size(),CHAPTERS.size()],Rect2(585,25,229,44),22,UI.GOLD,true).horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_progress(page,Rect2(586,78,228,8),completed)
	var recommended := _first_open(completed)
	for i in CHAPTERS.size():
		var chapter := i+1
		var done := completed.has(chapter)
		var current := chapter == recommended
		var tint := UI.GREEN if done else (UI.GOLD if current else MUTED)
		var box := Rect2(56,132+i*103,765,91)
		var row := Front.button(page,"Chapter%d" % chapter,"",box,chapter_requested.emit.bind(chapter))
		var fill := Color("34291cef") if current else Color("142337e8")
		for state_name in ["normal","hover","pressed"]:
			var color := fill if state_name=="normal" else fill.lightened(.12 if state_name=="hover" else .05)
			var skin := UI.style(color,UI.GOLD if current else Color("36485f"),11)
			skin.border_width_left = 4 if current else 1
			row.add_theme_stylebox_override(state_name,skin)
		var number := UI.text(row,"%02d" % chapter,Rect2(8,0,90,91),33,tint,true,true)
		number.add_theme_font_override("font",UI.crest)
		UI.panel(row,Rect2(99,24,2,43),Color(tint,.30),Color.TRANSPARENT,0)
		UI.text(row,CHAPTERS[i][0],Rect2(128,5,435,43),27,Color.WHITE,true)
		UI.text(row,CHAPTERS[i][1],Rect2(128,46,445,36),20,MUTED)
		if done:
			Front.icon(row,"tick",Rect2(590,32,27,27),tint)
		if current or done:
			UI.text(row,"已完成" if done else "推荐",Rect2(622,0,77,91),20,tint,true,true)
		Front.icon(row,"right",Rect2(710,31,29,29),tint)
	if recommended:
		UI.text(page,"第 %02d 章   %s" % [recommended,CHAPTERS[recommended-1][0]],Rect2(879,629,655,76),34,Color.WHITE,true,true)
		var label := "继续学习" if completed else "开始学习"
		var start := Front.button(page,"Continue",label,Rect2(1012,721,388,81),chapter_requested.emit.bind(recommended),true,28)
		Front.icon(start,"right",Rect2(318,25,30,30))
	else:
		UI.text(page,"全部章节已完成",Rect2(879,652,655,76),35,UI.GOLD,true,true)
		UI.text(page,"选择任意章节重新练习",Rect2(879,727,655,51),24,UI.ICE,false,true)

func _draw() -> void:
	if not _target.has_area():
		return
	# The spotlight is paint only. The original board owns pointer and touch input.
	var r := _target.grow(7).intersection(UI.SCREEN.grow(-3))
	if not r.has_area():
		return
	var dim := Color("04091562")
	draw_rect(Rect2(0,0,1600,r.position.y),dim)
	draw_rect(Rect2(0,r.end.y,1600,900-r.end.y),dim)
	draw_rect(Rect2(0,r.position.y,r.position.x,r.size.y),dim)
	draw_rect(Rect2(r.end.x,r.position.y,1600-r.end.x,r.size.y),dim)
	# A translucent panel shadow would also tint the text inside the focus area.
	draw_style_box(UI.style(Color.TRANSPARENT,Color("ffc34b24"),18,7),r.grow(9))
	draw_style_box(UI.style(Color.TRANSPARENT,Color("ffc34b53"),12,4),r.grow(4))
	draw_style_box(UI.style(Color.TRANSPARENT,UI.GOLD,9,4),r)

func _position_hint(rect: Rect2, reading_card: bool) -> void:
	_target = rect
	queue_redraw()
	# Leave the printed card and the detail panel's back button exposed in chapter 1.
	# The first two opposing unit slots and the entire erosion row stay readable.
	var corners := [Vector2(766,192),Vector2(914,22),Vector2(32,22),Vector2(914,706),Vector2(32,706)]
	if reading_card:
		corners.push_front(Vector2(731,570))
	var best := INF
	for corner in corners:
		var covered := Rect2(corner,PROMPT).intersection(rect.grow(18)).get_area()
		if covered < best:
			_hint.position = corner
			best = covered
		if covered == 0:
			break

func show_step(chapter: int, index: int, total: int, message: String, rect: Rect2, next_label: String = "") -> void:
	var key := [chapter,index,total,message,next_label]
	var reading_card := chapter == 1 and not next_label.is_empty()
	if key == _step_key:
		if _target != rect:
			_position_hint(rect,reading_card)
		show()
		return
	var page := _page(false)
	_step_key = key
	_hint = UI.panel(page,Rect2(Vector2.ZERO,PROMPT),Color("0b1729fa"),Color("aa925e"),15)
	_hint.name = "TutorialHint"
	_position_hint(rect,reading_card)
	UI.text(_hint,"第 %02d 章   %s" % [chapter,CHAPTERS[chapter-1][0]],Rect2(23,10,307,42),23,UI.GOLD,true)
	UI.text(_hint,"%d / %d" % [index,total],Rect2(334,10,141,42),21,MUTED,true).horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	UI.panel(_hint,Rect2(24,58,452,3),LINE,Color.TRANSPARENT,1)
	UI.panel(_hint,Rect2(24,58,452*clampf(float(index)/maxi(total,1),0,1),3),UI.GOLD,Color.TRANSPARENT,1)
	UI.text(_hint,message,Rect2(23,66,455,98),23,Color.WHITE)
	var pause_y := 17 if next_label else 55
	var pause := UI.button(_hint,"暂停",Rect2(498,pause_y,135,62),pause_requested.emit,Color.TRANSPARENT,22)
	pause.name = "Pause"
	if next_label:
		var next := UI.button(_hint,next_label,Rect2(498,94,135,62),next_requested.emit,UI.GOLD,22)
		next.name = "Next"

func _dialog(height: int) -> Panel:
	var page := _page()
	UI.panel(page,UI.SCREEN,Color("030812d9"),Color.TRANSPARENT,0)
	var panel := UI.panel(page,Rect2(422,(900-height)*.5,756,height),NIGHT,LINE,23)
	UI.panel(panel,Rect2(302,0,152,5),UI.GOLD,Color.TRANSPARENT,3)
	return panel

static func _chapter_title(box: Control, chapter: int, title: String) -> void:
	UI.text(box,"第 %02d 章   %s" % [chapter,CHAPTERS[chapter-1][0]],Rect2(30,31,696,45),24,MUTED,true,true)
	UI.text(box,title,Rect2(30,80,696,79),44,UI.GOLD,true,true)

func _dialog_buttons(box: Control, primary_text: String, callback: Callable, resume := false) -> void:
	var y := box.size.y-113
	Front.button(box,"Exit","返回目录",Rect2(38,y,188,73),exit_requested.emit)
	Front.button(box,"Restart","重新练习",Rect2(242,y,188,73),restart_requested.emit)
	Front.button(box,"Resume" if resume else "Next",primary_text,Rect2(446,y,272,73),callback,true)

func show_pause(chapter: int) -> void:
	var box := _dialog(375)
	_chapter_title(box,chapter,"练习已暂停")
	UI.text(box,"退出后，本章将从头开始。已完成的章节会保留。",Rect2(40,161,676,69),23,UI.ICE,false,true)
	_dialog_buttons(box,"继续练习",resume_requested.emit,true)

func show_problem(message: String) -> void:
	var box := _dialog(362)
	UI.text(box,"暂时无法继续练习",Rect2(45,28,666,78),34,UI.GOLD,true,true)
	UI.text(box,message,Rect2(44,107,668,119),24,UI.ICE,false,true)
	Front.button(box,"Exit","返回目录",Rect2(230,248,296,73),exit_requested.emit,true)

static func _other_endings(box: Control) -> void:
	UI.text(box,"另外两种判负条件",Rect2(48,246,660,44),23,UI.GOLD,true)
	UI.panel(box,Rect2(48,300,65,86),Color("111e32"),LINE,6)
	UI.text(box,"0",Rect2(48,300,65,86),35,UI.ICE,true,true)
	UI.text(box,"抽牌时，牌库里已经没有牌可抽。",Rect2(133,301,575,83),24,Color.WHITE,true)
	for i in 10:
		var card := UI.picture(box,UI.sleeve,Rect2(49+i%5*12,414+floori(i/5.0)*45,27,38))
		card.stretch_mode = TextureRect.STRETCH_SCALE
	UI.text(box,"背面侵蚀达到 10 张。",Rect2(133,398,575,53),24,Color.WHITE,true)
	UI.text(box,"正面和背面合计 10 张会触发女神化。",Rect2(133,446,575,53),22,MUTED)

func show_complete(chapter: int, completed: Array) -> void:
	var box := _dialog(651 if chapter==7 else 397)
	var all_done := _first_open(completed)==0
	_chapter_title(box,chapter,"全部章节已完成" if all_done else "本章完成")
	_progress(box,Rect2(138,185,344,10),completed)
	UI.text(box,"已完成  %d / %d" % [completed.size(),CHAPTERS.size()],Rect2(498,167,172,46),22,UI.ICE,true,true)
	if chapter==7:
		_other_endings(box)
	if all_done and chapter == CHAPTERS.size():
		Front.button(box,"Restart","重新练习",Rect2(70,box.size.y-113,298,73),restart_requested.emit)
		Front.button(box,"Exit","返回目录",Rect2(388,box.size.y-113,298,73),exit_requested.emit,true)
	else:
		var next := chapter+1 if chapter<CHAPTERS.size() else _first_open(completed)
		_dialog_buttons(box,"下一章" if chapter<CHAPTERS.size() else "继续学习",chapter_requested.emit.bind(next))
