extends Control

# A nonmodal tray. The board owns the selection, indexed by command ID, so a
# physical card with two different legal choices remains unambiguous.
const UI := preload("res://duel_theme.gd")
const Icons := preload("res://duel_icons.gd")
const EXPANDED := Rect2(236,658,1080,232)
const MAX_WIDTH := 1064.0
const COMPACT := Rect2(472,390,656,56)
const PICK := Color("ffa044")
const LEGAL := Color("f9c553")
const ACCEPT := Color("75edc3")
const FILL := Color("0d1a2bf9")
const MUTED := Color("b7cfe4")
const SIDES := ["我方","对方"]
const ZONES := {"unit":"单位","hand":"手牌","item":"道具","back":"背面侵蚀","erosion":"正面侵蚀",
	"grave":"墓地","exile":"放逐","deck":"牌库","play":"使用中","stack":"对抗中"}

signal command(ids: Array)
signal inspect(card: Dictionary)
signal changed

class Candidate extends Button:
	signal preview
	var held := false
	var suppress := false
	var elapsed := 0.0
	var origin := Vector2.ZERO
	var preview_at := -1000

	func _gui_input(event: InputEvent) -> void:
		if event is InputEventMouseButton:
			if event.button_index==MOUSE_BUTTON_RIGHT and event.pressed:
				suppress=true
				held=false
				preview.emit()
				accept_event()
			elif event.button_index==MOUSE_BUTTON_LEFT:
				held=event.pressed
				if held:
					suppress=false
					elapsed=0
					origin=event.global_position
				elif origin.distance_to(event.global_position)>14:
					suppress=true
		elif event is InputEventMouseMotion and held:
			if origin.distance_to(event.global_position)>14:
				suppress=true
		elif event is InputEventKey:
			suppress=false

	func _process(delta: float) -> void:
		if held and not suppress and is_visible_in_tree():
			elapsed+=delta
			if elapsed>=.48:
				suppress=true
				held=false
				preview.emit()

class SourceBadge extends Control:
	var zone_key := ""
	var owner_side := 0

	func _init() -> void:
		mouse_filter = MOUSE_FILTER_IGNORE

	func _draw() -> void:
		if zone_key.is_empty():
			return
		var r := minf(13.0, size.x * 0.145)
		var c := Vector2(size.x * 0.5, size.y - r - 3.0)
		draw_circle(c, r + 1.5, Color("040914e6"), true, -1, true)
		draw_circle(c, r, Color("091322f2"), true, -1, true)
		draw_arc(c, r, 0.0, TAU, 32, Color(UI.GREEN if owner_side == 0 else UI.RED, 0.86), 1.6, true)
		var icon_name := "erosion_back" if zone_key == "back" else zone_key
		Icons.draw_icon(self, icon_name, c, r * 0.64, Icons.zone_color(zone_key))

var state: Dictionary
var selected: Array
var primary: Button
var toggle: Button
var option_tiles: Array[Button] = []
var collapsed := false
var page := 0
var progress: Label
var _expanded: Rect2
var _compact: Rect2
var _options := {}
var _payment := {}
var _kind := ""
var _minimum := 0
var _maximum := 0
var _owed := 0
var _reading := false
var _locked_until := 0
var _secondary: Label
var _remaining: Label
var _tiles: Control
var _badges := {}
var _extra: Control
var _extra_page := 0
var _tutorial_kind := ""
var _tutorial_id := -1

func set_tutorial(kind: String, command_id: int) -> void:
	if _tutorial_kind == kind and _tutorial_id == command_id:
		return
	_tutorial_kind = kind
	_tutorial_id = command_id
	if kind and (collapsed or _reading):
		collapsed = false
		_reading = false
		_render()
	else:
		_update()

func tutorial_rect() -> Rect2:
	if _tutorial_kind == "confirm" and primary:
		return primary.get_global_rect()
	if _tutorial_id >= 0:
		for tile in option_tiles:
			if int(tile.get_meta("choice_id")) == _tutorial_id:
				return tile.get_global_rect()
		if _extra:
			for button in _extra.get_children():
				if int(button.get_meta("command_id",-1)) == _tutorial_id:
					return button.get_global_rect()
	return Rect2()

static func handles(view: Dictionary) -> bool:
	return not view.get("done",false) and not view.get("watching",false) and view.get("step") in ["payment","query","erosion","effect"]

func open(view: Dictionary, picked: Array, expanded_rect:=EXPANDED, compact_rect:=COMPACT) -> void:
	state=view
	selected=picked
	_expanded=expanded_rect
	_compact=compact_rect
	_minimum=int(view.get("min",0))
	_maximum=int(view.get("max",0))
	_payment=view.get("payment",{})
	_kind=str(_payment.get("kind",""))
	_options.clear()
	for option in view.get("options",[]):
		_options[int(option.id)]=option
	if view.step=="payment" and not _kind and _options:
		_kind={"erosion-cost":"erosion","crystal":"crystal","tap":"tap"}.get(view.options[0].get("kind",""),"")
	_owed=int(_payment.get("remaining",0))
	page=0
	_extra_page=0
	_locked_until=0
	collapsed=false
	_reading=false
	mouse_filter=MOUSE_FILTER_STOP
	show()
	_render()

func contains_point(point: Vector2) -> bool:
	return is_visible_in_tree() and get_global_rect().has_point(point)

func inspect_at(point: Vector2) -> bool:
	if not contains_point(point):
		return false
	for tile in option_tiles:
		if tile.is_visible_in_tree() and tile.get_global_rect().has_point(point):
			_preview(tile)
			break
	# A right click in the tray must never reach a card underneath it.
	return true

func _preview(tile: Candidate) -> void:
	if not tile.is_visible_in_tree():
		return
	tile.suppress=true
	tile.held=false
	# On Android, both the board's touch timer and the emulated mouse can
	# finish a hold in the same frame. Only open one detail view.
	var now:=Time.get_ticks_msec()
	if now-tile.preview_at<120: return
	tile.preview_at=now
	var card: Dictionary=_options[int(tile.get_meta("choice_id"))]
	if card.get("type")!="CHOICE" and UI.can_inspect(card) and card.get("ref",""):
		inspect.emit(card)

func _is_target(card: Dictionary) -> bool:
	return state.step=="query" and (card.get("type")!="CHOICE" or
		(card.get("faceDown",false) and state.get("queryType")=="SELECT_CARD"))

func _auto(card: Dictionary) -> bool:
	if not _is_target(card):
		return false
	if _maximum==1:
		return true
	return _maximum>1 and _minimum==_maximum and state.get("callbackKey",state.get("query",""))=="DECLARE_EFFECT_TARGETS"

func _locked() -> bool:
	return not is_visible_in_tree() or is_queued_for_deletion() or Time.get_ticks_msec()<_locked_until

func _submit(ids: Array) -> void:
	if _locked():
		return
	if _tutorial_kind:
		if _tutorial_kind == "confirm":
			if ids != selected:
				return
		elif _tutorial_id < 0 or ids != [_tutorial_id] or _tutorial_kind in ["tap","recover"]:
			return
	# Parent routes network requests. Suppress a second tap while the first
	# command is being dispatched, without trapping a rejected local choice.
	_locked_until=Time.get_ticks_msec()+300
	command.emit(ids.duplicate())

func pick(id: int) -> void:
	if _locked() or _reading or not _options.has(id):
		return
	if _tutorial_kind and id != _tutorial_id:
		return
	var rank:=selected.find(id)
	if rank>=0:
		selected.remove_at(rank)
	elif selected.size()<_maximum:
		if _kind=="tap" and _payment and _value("paymentMin")+int(_options[id].get("paymentMin",1))>_owed:
			return
		selected.append(id)
	elif _maximum==1:
		selected[0]=id
	else:
		return
	_update()
	changed.emit()
	if rank<0 and selected.size()==_maximum and _auto(_options[id]):
		confirm()

func _value(key: String) -> int:
	var value:=0
	for id in selected:
		value+=int(_options[id].get(key,3 if _kind=="crystal" else 1))
	return value

func _valid() -> bool:
	if not state.get("action","") or selected.size()<_minimum or selected.size()>_maximum:
		return false
	if _payment and _kind=="tap":
		return _value("paymentMin")<=_owed and _value("paymentMax")+int(_payment.get("capacity",0))>=_owed
	return true

func confirm() -> void:
	if not _reading and _valid():
		_submit(selected)

func back() -> bool:
	if _tutorial_kind:
		return false
	if _reading:
		_read(false)
		return true
	if selected:
		selected.pop_back()
		_update()
		changed.emit()
		return true
	for op in state.get("buttons",[]):
		if op.kind=="cancel":
			_submit([int(op.id)])
			return true
	if not collapsed:
		set_collapsed(true)
		return true
	return false

func set_collapsed(value: bool) -> void:
	if _tutorial_kind or collapsed==value:
		return
	collapsed=value
	_reading=false
	_render()
	changed.emit()

func _read(value: bool) -> void:
	if _tutorial_kind:
		return
	_reading=value
	_render()
	changed.emit()

func _icon_pill(parent: Control, icon_name: String, box: Rect2, callback: Callable, tooltip: String, accent:=false, danger:=false, radius:=11.5) -> Button:
	var fill := ACCEPT if accent else (Color("2c1820") if danger else Color.TRANSPARENT)
	var icon_tint := UI.DEEP if accent else (UI.RED if danger else UI.ICE)
	var b := Icons.icon_button(parent, icon_name, box, callback, tooltip, fill, radius, true, icon_tint)
	if danger:
		Icons._apply_pill_style(b, Color("2c1820"), Color("d96b6b88"))
	return b

func _pill(parent: Control, title: String, box: Rect2, callback: Callable, accent:=false, points:=20) -> Button:
	var b:=UI.button(parent,title,box,callback,ACCEPT if accent else Color.TRANSPARENT,points)
	var fill:=ACCEPT if accent else Color("233448")
	var edge:=Color("99ffda") if accent else Color("496982")
	for key in ["normal","hover","pressed","focus","disabled"]:
		var bg:=fill
		if key=="hover": bg=bg.lightened(.09)
		if key=="pressed": bg=bg.darkened(.10)
		if key=="disabled": bg=Color("1a2939")
		if key=="focus": bg=Color.TRANSPARENT
		b.add_theme_stylebox_override(key,UI.style(bg,edge if key!="disabled" else UI.LINE,26))
	return b

func _is_text_choice() -> bool:
	if state.step == "payment":
		return false
	var options: Array = state.get("options", [])
	if options.is_empty():
		return false
	return options.all(func(c): return c.get("type") == "CHOICE" and not c.get("faceDown", false))

func _compute_expanded_rect() -> Rect2:
	if _reading:
		var rw := 720.0
		var rh := 260.0
		return Rect2(roundf((1600.0 - rw) * 0.5), 890.0 - rh, rw, rh)
	var options: Array = state.get("options", [])
	var n := options.size()
	var buttons: Array = state.get("buttons", [])
	if state.step == "payment":
		var cards_w := 180.0 if n == 0 else n * 112.0 + 16.0
		var pw := clampf(236.0 + cards_w + 116.0 + 24.0, 520.0, MAX_WIDTH)
		return Rect2(roundf((1600.0 - pw) * 0.5), 658.0, pw, 232.0)
	if _is_text_choice():
		var max_txt := 0.0
		for opt in options:
			var label := str(opt.get("name", "选择"))
			max_txt = maxf(max_txt, UI.bold.get_string_size(label, HORIZONTAL_ALIGNMENT_LEFT, -1, 21).x)
		var title_w := UI.bold.get_string_size(_title(), HORIZONTAL_ALIGNMENT_LEFT, -1, 23).x + 150.0
		var tw := clampf(maxf(maxf(460.0, title_w), max_txt + 150.0), 460.0, 620.0)
		var rows := clampi(n, 1, 3)
		var th := clampf(138.0 + rows * 68.0, 274.0, 342.0)
		return Rect2(roundf((1600.0 - tw) * 0.5), 890.0 - th, tw, th)
	var extra_w := buttons.size() * 88.0
	var base_min := 460.0 if buttons.is_empty() else 520.0
	var cw := clampf(440.0 + extra_w, 440.0, 640.0) if n == 0 else clampf(maxf(base_min, n * 108.0 + 56.0), base_min, MAX_WIDTH)
	return Rect2(roundf((1600.0 - cw) * 0.5), 658.0, cw, 232.0)

func _render() -> void:
	UI.clear(self)
	option_tiles.clear()
	_badges.clear()
	primary=null
	_tiles=null
	progress=null
	_secondary=null
	_remaining=null
	_extra=null
	var rect:=_compact if collapsed else (_compute_expanded_rect() if _expanded==EXPANDED else _expanded)
	position=rect.position
	size=rect.size
	var base:=UI.panel(self,Rect2(Vector2.ZERO,size),FILL,Color("55748f"),28 if collapsed else 18)
	var style:=base.get_theme_stylebox("panel") as StyleBoxFlat
	style.shadow_size=8
	style.shadow_color=Color("03081193")
	style.shadow_offset=Vector2(0,3)
	if _reading:
		_prompt_panel()
		return
	if collapsed:
		_compact_panel()
	elif state.step=="payment":
		_payment_panel()
	else:
		_target_panel()
	_update()

func _title() -> String:
	if state.get("pending") is Dictionary and not state.pending.get("faceDown",false) and state.pending.get("name",""):
		return str(state.pending.name)
	if state.step=="payment": return "支付费用"
	if state.step=="erosion": return "取回正面侵蚀"
	if state.get("queryType")=="ASK_TRIGGER": return "诱发效果"
	if state.get("queryType")=="SELECT_CHOICE": return "选择效果"
	if state.step=="effect": return "处理效果"
	return "选择目标"

func _prompt() -> String:
	return str(state.get("error","")) if state.get("error","") else str(state.get("prompt",""))

func _prompt_panel() -> void:
	_icon_pill(self,"back",Rect2(size.x-84,12,66,48),_read.bind(false),"返回选择",false,false,13.5)
	UI.text(self,_title(),Rect2(23,10,size.x-124,58),23,UI.ICE,true)
	var box:=ScrollContainer.new()
	box.horizontal_scroll_mode=ScrollContainer.SCROLL_MODE_DISABLED
	UI.place(self,box,Rect2(23,70,size.x-46,size.y-84))
	var info:=Label.new()
	info.autowrap_mode=TextServer.AUTOWRAP_WORD_SMART
	info.custom_minimum_size.x=box.size.x-20
	info.text=_prompt()
	info.add_theme_font_override("font",UI.body)
	info.add_theme_font_size_override("font_size",21)
	box.add_child(info)

func _manual() -> bool:
	if not state.get("action",""):
		return false
	return _minimum==0 or _options.is_empty() or not _options.values().all(_auto)

func _compact_panel() -> void:
	var w:=size.x
	var h:=size.y
	var x:=w-8
	if _manual():
		x-=78
		primary=_icon_pill(self,"confirm",Rect2(x,5,78,h-10),confirm,"确认",true,false,14.5)
		x-=10
	x-=68
	toggle=_icon_pill(self,"expand",Rect2(x,5,68,h-10),set_collapsed.bind(false),"展开",false,false,14.5)
	progress=UI.text(self,"",Rect2(14,1,x-24,h-2),21,LEGAL,true,true)

func _payment_panel() -> void:
	var w:=size.x
	var h:=size.y
	var extra: Array=state.get("buttons",[])
	var right:=w-108
	UI.text(self,_title(),Rect2(22,9,218,64),24,UI.ICE,true)
	var cost:=int(_payment.get("cost",0))
	var caption:="%d 费"%cost if _payment else _prompt()
	if _kind=="erosion": caption="正面侵蚀 × %d"%_maximum
	elif _kind=="tap" and _payment and _owed!=cost: caption="总 %d · 剩 %d 费"%[cost,_owed]
	UI.text(self,caption,Rect2(22,72,212,38),19,MUTED)
	UI.panel(self,Rect2(22,113,204,2),Color("304257"))
	progress=UI.text(self,"",Rect2(22,120,218,44),22,LEGAL,true)
	_remaining=UI.text(self,"",Rect2(22,165,216,53),19,MUTED)
	var dy:=61 if extra else 68
	var y:=(h-dy*(3 if extra else 2))*.5
	toggle=_icon_pill(self,"collapse",Rect2(right,y,88,50),set_collapsed.bind(true),"收起",false,false,14.5)
	if extra:
		_extra_buttons(Rect2(right,y+dy,88,50))
	primary=_icon_pill(self,"confirm",Rect2(right,y+dy*(2 if extra else 1),88,50),confirm,"确认支付",true,false,15.0)
	_candidates(Rect2(242,16,right-256,h-32))

func _target_panel() -> void:
	var w:=size.x
	var h:=size.y
	toggle=_icon_pill(self,"collapse",Rect2(w-88,9,68,46),set_collapsed.bind(true),"收起",false,false,14.5)
	var title:=_title()
	var name_width:=clampf(UI.bold.get_string_size(title,HORIZONTAL_ALIGNMENT_LEFT,-1,23).x+10,96,minf(240.0,w*0.42))
	UI.text(self,title,Rect2(21,4,name_width,52),23,UI.ICE,true)
	var prompt:=_prompt()
	var field:=Rect2(28+name_width,6,w-name_width-124,49)
	if field.size.x > 40 and (UI.body.get_string_size(prompt,HORIZONTAL_ALIGNMENT_LEFT,-1,19).x>field.size.x or "\n" in prompt):
		_icon_pill(self,"info",Rect2(field.end.x-48,10,46,42),_read.bind(true),"完整说明",false,false,13.5)
		field.size.x-=56
		prompt=prompt.get_slice("\n",0).left(maxi(4,int(field.size.x/20.0)-1))+"…"
	if field.size.x > 30:
		UI.text(self,prompt,field,19,UI.RED if state.get("error","") else MUTED)
	UI.panel(self,Rect2(23,h-61,w-46,2),Color("304257"))
	progress=UI.text(self,"",Rect2(23,h-58,116,55),21,LEGAL,true)
	var end:=w-21
	if _manual():
		end-=88
		primary=_icon_pill(self,"confirm",Rect2(end,h-55,88,48),confirm,"确认选择",true,false,15.0)
	if state.get("buttons",[]):
		var avail := maxf(88.0, float(end-146))
		var btn_w := minf(avail, maxf(88.0, state.buttons.size()*92.0))
		end-=btn_w+8
		_extra_buttons(Rect2(end,h-55,btn_w,48))
	var sec_w := end-146
	_secondary=UI.text(self,"",Rect2(142,h-58,maxf(0.0,sec_w),55),19,MUTED)
	_secondary.visible = sec_w >= 64
	_candidates(Rect2(22,58,w-44,h-124))

func _extra_buttons(rect: Rect2) -> void:
	if is_instance_valid(_extra):
		_extra.hide()
		_extra.queue_free()
	_extra=Control.new()
	UI.place(self,_extra,rect)
	var buttons: Array=state.get("buttons",[])
	var min_w := 68.0 if buttons.all(func(op): return op.kind in ["cancel","accept","pass","decline"]) else 140.0
	var pages:=buttons.size()>maxi(1,floori(rect.size.x/(min_w+8.0)))
	var pad:=42 if pages else 0
	var per:=maxi(1,floori((rect.size.x-2*pad)/min_w))
	var start:=per*_extra_page
	var count:=mini(per,buttons.size()-start)
	if pages:
		for side in [0,1]:
			var arrow:=_icon_pill(_extra,"prev" if side==0 else "next",Rect2(0 if side==0 else rect.size.x-pad,0,pad,rect.size.y),
				_more.bind(-1 if side==0 else 1,rect),"上一页" if side==0 else "下一页",false,false,12.5)
			arrow.disabled=start==0 if side==0 else start+count>=buttons.size()
	var stride:=(rect.size.x-pad*2)/maxi(1,count)
	for i in count:
		var op: Dictionary=buttons[start+i]
		var kind := str(op.get("kind",""))
		var label := str(op.label)
		var box := Rect2(pad+i*stride,0,stride-4,rect.size.y)
		var b: Button
		if kind == "cancel":
			b = _icon_pill(_extra,"undo",box,_submit.bind([int(op.id)]),label,false,true,14.0)
		elif kind in ["pass","decline"] and label in ["放弃","取消","不发动","放行"]:
			b = _icon_pill(_extra,"cancel",box,_submit.bind([int(op.id)]),label,false,true,13.5)
		elif kind == "accept" and buttons.size() <= 2:
			b = _icon_pill(_extra,"confirm",box,_submit.bind([int(op.id)]),label,true,false,14.5)
		else:
			b=_pill(_extra,"",box,_submit.bind([int(op.id)]))
			UI.text(b,label,Rect2(4,1,b.size.x-8,b.size.y-2),19,UI.ICE,true,true)
		b.set_meta("command_id",int(op.id))

func _more(dir: int, rect: Rect2) -> void:
	_extra_page+=dir
	_extra_buttons(rect)

func _candidates(rect: Rect2) -> void:
	_tiles=Control.new()
	UI.place(self,_tiles,rect)
	_tiles.mouse_filter=MOUSE_FILTER_IGNORE
	_draw_page(0)

func _draw_page(delta: int) -> void:
	UI.clear(_tiles)
	option_tiles.clear()
	_badges.clear()
	var w:=_tiles.size.x
	var h:=_tiles.size.y
	var options: Array=state.get("options",[])
	if not options:
		var fallback:="无需选择卡牌"
		if state.step=="payment" and _kind=="tap":
			fallback="无需横置单位" if _owed>0 else "无需额外支付"
		elif state.get("buttons",[]): fallback="请选择下方操作"
		UI.text(_tiles,fallback,Rect2(0,0,w,h),22,MUTED,false,true)
		return
	if _is_text_choice():
		var capacity := maxi(1, mini(3, floori((h + 8.0) / 56.0)))
		var pages := ceili(options.size() / float(capacity))
		page = clampi(page + delta, 0, pages - 1)
		var start := page * capacity
		var count := mini(capacity, options.size() - start)
		var margin := 60.0 if pages > 1 else 6.0
		var row_w := w - margin * 2.0
		var gap := 10.0
		var row_h := clampf((h - gap * maxi(0, count - 1)) / maxi(1, count), 48.0, 66.0)
		var top_y := (h - (count * row_h + maxi(0, count - 1) * gap)) * 0.5
		if pages > 1:
			for side in 2:
				var ax := 0.0 if side == 0 else w - 50.0
				var arrow := _icon_pill(_tiles, "prev" if side == 0 else "next", Rect2(ax, (h - 56.0) * 0.5 - 10.0, 50.0, 56.0),
					_draw_page.bind(-1 if side == 0 else 1), "上一页" if side == 0 else "下一页", false, false, 13.0)
				arrow.disabled = page == 0 if side == 0 else page == pages - 1
				arrow.set_meta("page_step", -1 if side == 0 else 1)
				UI.text(_tiles, "%d/%d" % [page + 1, pages], Rect2(ax - 3.0, (h + 38.0) * 0.5, 56.0, 26.0), 16, MUTED, true, true)
		for i in count:
			var card: Dictionary = options[start + i]
			_candidate(card, Rect2(margin, top_y + i * (row_h + gap), row_w, row_h))
		_mark()
		return
	var pay: bool=state.step=="payment"
	var normal:=mini(108 if pay else 96,roundi((h-6)*.74))
	var many:=options.size()*(normal+11)>w
	var margin:=59 if many else 0
	var capacity:=maxi(1,floori((w-margin*2)/(normal+11.0)))
	var pages:=ceili(options.size()/float(capacity))
	page=clampi(page+delta,0,pages-1)
	var start:=page*capacity
	var count:=mini(capacity,options.size()-start)
	var width:=minf(normal,(w-margin*2)/count-10)
	var height:=minf(h-6,width*1.37)
	var stride:=width+11
	var x:=(w-count*stride+11)*.5
	if pages>1:
		for side in 2:
			var ax:=0.0 if side==0 else w-51
			var arrow:=_icon_pill(_tiles,"prev" if side==0 else "next",Rect2(ax,(h-60)*.5-10,51,60),
				_draw_page.bind(-1 if side==0 else 1),"上一页" if side==0 else "下一页",false,false,13.5)
			arrow.disabled=page==0 if side==0 else page==pages-1
			arrow.set_meta("page_step",-1 if side==0 else 1)
			UI.text(_tiles,"%d/%d"%[page+1,pages],Rect2(ax-3,(h+40)*.5,57,28),16,MUTED,true,true)
	for i in count:
		var card: Dictionary=options[start+i]
		_candidate(card,Rect2(x+i*stride,(h-height)*.5,width,height))
	_mark()

func _candidate(card: Dictionary, box: Rect2) -> void:
	var tile:=Candidate.new()
	UI.place(_tiles,tile,box)
	tile.mouse_default_cursor_shape=Control.CURSOR_POINTING_HAND
	tile.set_meta("choice_id",int(card.id))
	tile.preview.connect(_preview.bind(tile))
	tile.pressed.connect(_press.bind(tile))
	option_tiles.append(tile)
	var secret: bool=card.get("faceDown",false)
	var texture: Texture2D
	if secret:
		texture=UI.sleeve
	elif card.get("type")!="CHOICE":
		texture=UI.face(card)
	var w:=box.size.x
	var h:=box.size.y
	var src:=str(card.get("sourceZone",card.get("zone","")))
	if texture:
		UI.picture(tile,texture,Rect2(3,3,w-6,h-6))
		var label:=_location(card)
		if label:
			UI.panel(tile,Rect2(2,2,w-4,24),Color("060e18ef"),Color.TRANSPARENT,5)
			UI.text(tile,label,Rect2(3,2,w-6,24),16,UI.ICE,true,true)
		if not secret and card.get("chainOrders",[]):
			var links: Array=card.chainOrders.map(func(n):return str(int(n)))
			var cy := 26.0 if label else 2.0
			UI.panel(tile,Rect2(2,cy,w-4,22),Color("060e18e6"),Color.TRANSPARENT,5)
			UI.text(tile," · ".join(links),Rect2(3,cy,w-6,22),16,LEGAL,true,true)
		if src in ["grave","exile","deck","hand","unit","item","erosion","back","play","stack"]:
			tile.set_meta("source_zone",src)
			var src_badge := SourceBadge.new()
			src_badge.zone_key = src
			src_badge.owner_side = clampi(int(card.get("owner",0)),0,1)
			UI.place(tile,src_badge,Rect2(Vector2.ZERO,box.size))
	else:
		var words: String="背面牌" if secret else str(card.get("name","选择"))
		var text_box := Rect2(38,4,w-76,h-8) if card.get("type")=="CHOICE" and not secret else Rect2(10,4,w-20,h-8)
		UI.text(tile,words,text_box,21,UI.ICE,true,true)
	if not secret and card.get("type")!="CHOICE":
		var side:=clampi(int(card.get("owner",0)),0,1)
		tile.tooltip_text=SIDES[side]+str(ZONES.get(src,""))+"  "+str(card.get("name",""))
	var circle:=Rect2(w-46,(h-36)*.5,36,36) if card.get("type")=="CHOICE" and not secret else Rect2((w-46)*.5,(h-46)*.5,46,46)
	var badge:=UI.text(tile,"",circle,20 if card.get("type")=="CHOICE" and not secret else 23,UI.DEEP,true,true)
	var bg:=UI.style(PICK,Color("ffe4a8"),18 if card.get("type")=="CHOICE" and not secret else 23,2)
	bg.shadow_color=Color("100600ab")
	bg.shadow_size=7
	badge.add_theme_stylebox_override("normal",bg)
	_badges[int(card.id)]=badge

func _location(card: Dictionary) -> String:
	# Same printing, different physical card. State positions are zero-based;
	# never derive or expose a deck index or unrevealed printing.
	var zone:=str(card.get("sourceZone",""))
	var slot:=int(card.get("slot",-1))
	if zone in ["choice","deck",""] or slot<0:
		return ""
	var side: String=SIDES[clampi(int(card.get("owner",0)),0,1)]
	if card.get("faceDown",false):
		return "%s %d"%[side,slot+1]
	if state.options.any(func(c):
		return c.id!=card.id and not c.get("faceDown",false) and c.get("ref")==card.get("ref")):
		return "%s %d"%[side,slot+1]
	return ""

func _press(tile: Candidate) -> void:
	if not tile.suppress and tile.is_visible_in_tree():
		pick(int(tile.get_meta("choice_id")))

func _mark() -> void:
	for tile in option_tiles:
		var id:=int(tile.get_meta("choice_id"))
		var rank:=selected.find(id)+1
		# Keep previews available by long press or right click, including
		# candidates that cannot be chosen for this particular step.
		var dim := not _tutorial_kind.is_empty() and id != _tutorial_id and not rank
		tile.modulate = Color(1,1,1,.48) if dim else Color.WHITE
		tile.mouse_default_cursor_shape = CURSOR_ARROW if dim else CURSOR_POINTING_HAND
		var badge: Label=_badges[id]
		badge.text=str(rank)
		badge.visible=rank>0
		var edge:=PICK if rank>0 else LEGAL
		var base:=UI.style(Color("1d3348"),edge,8,4 if rank else 2)
		base.shadow_size=7 if rank else 3
		base.shadow_color=Color(edge,.55 if rank else .22)
		for key in ["normal","pressed","hover","focus"]:
			tile.add_theme_stylebox_override(key,base)

func _range(low: int, high: int) -> String:
	return str(low) if low==high else "%d–%d"%[low,high]

func _payment_text() -> String:
	if _kind=="erosion":
		return "已选 %d / %d 张"%[selected.size(),_maximum]
	if _payment.is_empty():
		return "已选 %d / %d"%[selected.size(),_maximum]
	var low:=mini(_owed,_value("paymentMin"))
	var high:=mini(_owed,_value("paymentMax"))
	var amount:=_range(low,high)
	if collapsed:
		return "抵 %s / %d 费"%[amount,_owed]
	if _kind=="crystal":
		return "手牌抵 %s 费"%amount
	return "横置抵 %s 费"%amount

func _payment_note() -> String:
	if state.get("error",""):
		return str(state.error)
	if _kind=="erosion":
		return "将选中的正面侵蚀送墓"
	if _kind=="crystal":
		return "选择 1 张手牌抵费" if _minimum else "可不使用菲晶"
	if _payment.is_empty():
		return ""
	var low:=maxi(0,_owed-_value("paymentMax"))
	var high:=maxi(0,_owed-_value("paymentMin"))
	if low>int(_payment.get("capacity",_owed)):
		return "还需抵 %d 费"%(low-int(_payment.capacity))
	return "侵蚀支付 %s 费"%_range(low,high)

func _action() -> String:
	if state.step=="payment":
		if _kind=="erosion": return "支付侵蚀"
		if _kind=="crystal":
			if not selected and _minimum==0: return "不用菲晶"
			if not selected or _value("paymentMax")<_owed: return "确认菲晶"
		return "确认支付"
	if state.step=="erosion":
		return "全部送墓" if not selected else "确认取回"
	if state.step=="effect":
		return str(state.action).left(7)
	if not _options: return "确认"
	if _maximum==1 and _minimum==0 and not selected: return "不选"
	if state.get("queryType")=="SELECT_CHOICE" or state.get("queryType")=="ASK_TRIGGER":
		return "确认选择"
	return "确认目标"

func _update() -> void:
	if _reading: return
	_mark()
	if toggle:
		toggle.disabled = not _tutorial_kind.is_empty()
	if _extra:
		for button in _extra.get_children():
			if button.has_meta("command_id"):
				button.disabled = not _tutorial_kind.is_empty() and int(button.get_meta("command_id")) != _tutorial_id
	if state.step=="payment":
		progress.text=_payment_text()
		if _remaining:
			_remaining.text=_payment_note()
			_remaining.add_theme_color_override("font_color",UI.RED if state.get("error","") else MUTED)
	else:
		progress.text="%d / %d"%[selected.size(),_maximum] if _maximum>0 else _title()
		if _secondary and _maximum>0:
			if _manual() and _minimum>0 and _minimum!=_maximum:
				_secondary.text="至少 %d"%_minimum
			else:
				_secondary.text=""
	if primary:
		var action_label := _action()
		var skip_kind := action_label in ["不选","不用菲晶","全部送墓"]
		primary.set_meta("action_text",action_label)
		Icons.set_button_icon(primary,"skip_confirm" if skip_kind else "confirm",action_label)
		primary.disabled=not _valid() or _tutorial_kind not in ["","confirm"]
