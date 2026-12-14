extends Control

# The public stack and the queue of completed effects have different lifetimes.
# Skipping a banner never removes a live link or sends a command to the game.
const UI := preload("res://duel_theme.gd")
const Icons := preload("res://duel_icons.gd")
const STATUS := {
	"resolved":["结算",Color("8df4d1")],
	"negated":["无效",Color("ff9072")],
	"fizzled":["失效",Color("c8bafc")],
	"pending":["对抗",Color("facc15")]
}
const DURATION := .42
const RAIL := Rect2(1330,130,115,637)
const PER_PAGE := 8
const ROW := 68
signal inspect(card: Dictionary)

var pending: Array = []
var seen := {}
var elapsed := 0.0
var ordinal := 0
var total := 0
var art: Texture2D
var links: Array[Dictionary] = []
var tiles: Array[Button] = []
var page := 0
var rail: Control
var fast_forward: Button
var _online := false
var _response_zone := ""

func _init() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	size = UI.SCREEN.size
	z_index = 18
	rail = UI.layer(self)
	reset()

func _ready() -> void:
	# The application loads its fonts after constructing the board.
	if not UI.bold:
		UI.fonts()
	fast_forward = Icons.icon_button(self,"fast_forward",Rect2(1058,478,64,44),skip,"跳过",Color.TRANSPARENT,11.0)
	fast_forward.focus_mode = Control.FOCUS_NONE
	fast_forward.visible = not pending.is_empty() and not _online

func reset() -> void:
	seen.clear()
	links.clear()
	tiles.clear()
	_response_zone = ""
	page = 0
	UI.clear(rail)
	skip()

func skip() -> void:
	pending.clear()
	ordinal = 0
	total = 0
	elapsed = 0
	_update()

static func _physical(card: Dictionary) -> int:
	return int(card.get("cardId",card.get("id",0)))

func orders_for(card: Dictionary) -> Array[int]:
	var result: Array[int] = []
	var id := _physical(card)
	if id <= 0 or card.get("faceDown",false):
		return result
	for link in links:
		if _physical(link) == id and not link.get("faceDown",false):
			result.append(int(link.order))
	result.sort()
	return result

func _inspect(link: Dictionary) -> void:
	if not link.get("faceDown",false) and (link.get("uniqueId","") or link.get("ref","") or link.get("name","")):
		inspect.emit(link)

func inspect_at(point: Vector2) -> bool:
	if not is_visible_in_tree():
		return false
	for tile in tiles:
		if tile.get_global_rect().has_point(point):
			_inspect(tile.get_meta("link"))
			return true
	return false

func _page(index: int) -> void:
	UI.clear(rail)
	tiles.clear()
	page = clampi(index,0,maxi(0,ceili(float(links.size())/PER_PAGE)-1))
	if links.is_empty():
		return
	if _response_zone:
		# The board owns this tile, so the usual right-click, long-press
		# and legal-target handling still work at the smaller size.
		if _response_zone == "waiting":
			UI.panel(rail,Rect2(1330,130,115,40),Color("100e12ed"),Color("806848"),12)
			UI.text(rail,"对抗链",Rect2(1330,131,115,38),19,Color("ffe3b3"),true,true)
		return
	var start := page*PER_PAGE
	var count := mini(PER_PAGE,links.size()-start)
	var paged := links.size()>PER_PAGE
	var height := 47+count*ROW+(44 if paged else 0)
	var box := Rect2(RAIL.position,Vector2(RAIL.size.x,height))
	UI.panel(rail,box,Color("100e12ed"),Color("806848"),14)
	UI.text(rail,"对抗链",Rect2(box.position+Vector2(0,3),Vector2(115,38)),19,Color("ffe3b3"),true,true)
	if count>1:
		UI.panel(rail,Rect2(1358,206,2,(count-1)*ROW),Color("ebc690"),Color.TRANSPARENT,0)
	for i in count:
		var link := links[start+i]
		var y := 172+i*ROW
		var tile := UI.button(rail,"",Rect2(1334,y,107,ROW-1),_inspect.bind(link))
		tile.set_meta("link",link)
		tile.set_meta("order",int(link.order))
		tile.add_theme_stylebox_override("normal",StyleBoxEmpty.new())
		tile.add_theme_stylebox_override("hover",UI.style(Color("ffeab01c"),Color("e3b973"),7))
		tile.add_theme_stylebox_override("pressed",UI.style(Color("ffeab03c"),UI.GOLD,7))
		var frame := UI.panel(tile,Rect2(49,0,49,66),Color("241c19"),Color("c89e65"),4)
		var texture := UI.sleeve if link.get("faceDown",false) else UI.face(link)
		if texture:
			UI.picture(frame,texture,Rect2(2,2,45,62)).stretch_mode = TextureRect.STRETCH_SCALE
		else:
			UI.text(frame,"效果",Rect2(2,0,45,66),16,UI.PALE,true,true)
		var color := Color("185594") if int(link.get("owner",0)) == 0 else Color("942c28")
		UI.panel(tile,Rect2(7,15,36,36),color,Color("f6dab4"),18)
		UI.text(tile,str(int(link.order)),Rect2(7,15,36,36),19,Color.WHITE,true,true)
		tiles.append(tile)
	if paged:
		for d in [-1,1]:
			var button := UI.button(rail,"▲" if d < 0 else "▼",Rect2(1336 if d < 0 else 1390,box.end.y-45,49,40),_page.bind(page+d),Color.TRANSPARENT,18)
			button.disabled = page+d < 0 or (page+d)*PER_PAGE>=links.size()

func push(view: Dictionary, previous: Dictionary, reduced: bool, restored := false) -> void:
	_online = view.has("cinema") and (view.has("remote") or view.get("online",false))
	var fresh := previous.is_empty() or restored
	for key in ["seat","scenario","watching","remote","mode","practice"]:
		if view.get(key) != previous.get(key):
			fresh = true
	if fresh:
		reset()
	elif reduced:
		skip()
	var stack: Array = view.get("chain",[])
	var ordered: Array[Dictionary] = []
	for i in stack.size():
		var link: Dictionary = stack[i].duplicate()
		link.order = int(link.get("order",0))
		if link.order<=0:
			link.order = i+1
		ordered.append(link)
	# The server sends bottom to top. A nested chain can reuse an order.
	ordered.reverse()
	var response := str(view.get("cinema",{}).get("waiting",{}).get("zone",""))
	if links != ordered or response != _response_zone:
		_response_zone = response
		links = ordered
		_page(0)
	var added: Array = []
	if view.has("resolutions"):
		# Already in execution order. Do not sort across nested chains, or
		# reverse a batch which the server has already resolved top first.
		if not fresh and seen.is_empty():
			for entry in previous.get("resolutions",[]):
				if entry is Dictionary and entry.has("id"):
					seen[str(entry.id)] = true
		for entry in view.resolutions:
			if not entry is Dictionary or not entry.has("id") or seen.has(str(entry.id)):
				continue
			seen[str(entry.id)] = true
			# A direct play already has a dedicated landing. Do not overlay
			# another copy of the same card in the middle of its flight.
			if entry.get("result") == "resolved" and int(entry.get("order",0)) == 1:
				var printing := str(entry.get("card",{}).get("ref",""))
				var direct := false
				for clip in view.get("cinema",{}).get("events",[]):
					if clip.from.zone in ["center","waiting"] and clip.to.zone != "play" and int(clip.from.owner) == int(entry.get("owner",-1)) and str(clip.get("card",{}).get("ref","")) == printing:
						direct = true
						break
				if direct:
					continue
			if not (fresh or reduced or view.get("error")):
				added.append(entry)
	elif not (fresh or reduced or view.get("error")):
		var old: Array = previous.get("chain",[])
		if old.size()>stack.size():
			var prefix := true
			for i in stack.size():
				if _physical(old[i]) != _physical(stack[i]) or old[i].get("order",i+1) != stack[i].get("order",i+1):
					prefix = false
					break
			if prefix:
				for i in range(old.size()-1,stack.size()-1,-1):
					added.append({"card":old[i],"owner":old[i].get("owner",0),"order":old[i].get("order",i+1),"result":"pending"})
	if added:
		if pending.is_empty():
			ordinal = 1
			total = 0
			elapsed = 0
		total += added.size()
		pending.append_array(added)
	_update()

func _update() -> void:
	visible = not links.is_empty() or not pending.is_empty()
	set_process(not pending.is_empty())
	if fast_forward:
		fast_forward.visible = not pending.is_empty() and not _online
	art = null
	if pending:
		var card: Dictionary = pending.front().get("card",{})
		if not card.is_empty() and not card.get("faceDown",false):
			art = UI.face(card)
	queue_redraw()

func _process(delta: float) -> void:
	if not pending:
		return
	elapsed += delta
	if elapsed>=DURATION:
		elapsed = 0
		pending.pop_front()
		ordinal += 1
		_update()
	queue_redraw()

func _draw() -> void:
	if pending.is_empty():
		return
	var item: Dictionary = pending.front()
	var card: Dictionary = item.get("card",{})
	var status: Array = STATUS.get(item.get("result"),STATUS.pending)
	var t := elapsed/DURATION
	var a := smoothstep(0,.14,t)*(1.0-smoothstep(.76,1,t))
	var near := int(item.get("owner",0)) == 0
	var accent: Color = status[1]
	var origin := Vector2(800+(1-a)*75*(1 if near else -1),414)
	var angle := .07*(1.0-a)
	draw_set_transform(origin,angle if near else -angle)
	var plate := PackedVector2Array([Vector2(-299,0),Vector2(-250,-54),Vector2(250,-54),Vector2(299,0),Vector2(250,54),Vector2(-250,54)])
	draw_colored_polygon(plate,Color("101525",a*.97))
	plate.append(plate[0])
	draw_polyline(plate,Color(accent,a),2.2,true)
	var title := "对抗效果" if card.get("faceDown",false) else str(card.get("name","对抗效果"))
	if art:
		draw_texture_rect(art,Rect2(-228,-71,102,142),false,Color(Color.WHITE,a))
	var step := int(item.get("order",0))
	if step<=0:
		step = total-ordinal+1
	draw_string(UI.bold,Vector2(-112,-11),"对抗链  %02d     %s" % [step,status[0]],HORIZONTAL_ALIGNMENT_LEFT,355,24,Color(accent,a))
	draw_string(UI.bold,Vector2(-112,28),title,HORIZONTAL_ALIGNMENT_LEFT,355,25 if title.length()<15 else 18,Color(UI.ICE,a))
	draw_line(Vector2(-111,42),Vector2(-111+332*t,42),Color(accent,a),2,true)
