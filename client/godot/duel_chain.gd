extends Control

# The public stack and the queue of completed effects have different lifetimes.
# Skipping a banner never removes a live link or sends a command to the game.
const UI := preload("res://duel_theme.gd")
const Icons := preload("res://duel_icons.gd")
const STATUS := {
	"resolved":["结算",Color("8df4d1")],
	"negated":["效果无效",Color("cfd6e2")],
	"fizzled":["效果失效",Color("b6bfcc")],
	"pending":["对抗",Color("facc15")]
}
const DURATION := .42
const SIDE_DURATION := 1.05
const MAX_SIDE_NOTICES := 2
const RAIL := Rect2(1330,130,115,637)
const PER_PAGE := 8
const ROW := 68
signal inspect(card: Dictionary)

static var _grey_material: ShaderMaterial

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
var side_layer: Control
var side_notices: Array[Dictionary] = []
var _shown_side_ids := {}
var _online := false
var _response_zone := ""

static func _monochrome() -> ShaderMaterial:
	if not _grey_material:
		var shader := Shader.new()
		shader.code = "shader_type canvas_item;\nvoid fragment() {\n\tvec4 tex = COLOR;\n\tfloat lum = dot(tex.rgb, vec3(0.299, 0.587, 0.114));\n\tCOLOR = vec4(lum * 0.72, lum * 0.74, lum * 0.78, tex.a);\n}"
		_grey_material = ShaderMaterial.new()
		_grey_material.shader = shader
	return _grey_material

func _init() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	size = UI.SCREEN.size
	z_index = 18
	rail = UI.layer(self)
	side_layer = UI.layer(self)
	reset()

func _ready() -> void:
	# The application loads its fonts after constructing the board.
	if not UI.bold:
		UI.fonts()

func _clear_side_notices() -> void:
	side_notices.clear()
	_shown_side_ids.clear()
	if side_layer:
		UI.clear(side_layer)

func reset() -> void:
	seen.clear()
	links.clear()
	tiles.clear()
	_response_zone = ""
	page = 0
	UI.clear(rail)
	_clear_side_notices()
	skip()

func skip() -> void:
	pending.clear()
	ordinal = 0
	total = 0
	elapsed = 0
	_clear_side_notices()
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

func _step_for(item: Dictionary) -> int:
	var step := int(item.get("order", 0))
	if step <= 0 and total > 0:
		step = maxi(0, total - ordinal + 1)
	return step

func _draw_side_stamp(overlay: Control, result: String) -> void:
	var box := Rect2(Vector2.ZERO, overlay.size)
	overlay.draw_rect(box, Color("14171d58"))
	overlay.draw_line(Vector2(3, overlay.size.y - 3), Vector2(overlay.size.x - 3, 3), Color("c8d0dc44"), 1.6, true)
	var center := overlay.size * 0.5
	var radius := 13.0
	overlay.draw_circle(center, radius, Color("1b1f27e0"))
	overlay.draw_arc(center, radius, 0.0, TAU, 28, Color("c8d0dc"), 1.8, true)
	if result == "negated":
		var d := 5.2
		overlay.draw_line(center - Vector2(d, d), center + Vector2(d, d), Color("dfe5ee"), 2.3, true)
		overlay.draw_line(center + Vector2(-d, d), center + Vector2(d, -d), Color("dfe5ee"), 2.3, true)
	else:
		var r := 6.0
		overlay.draw_arc(center, r, 0.0, TAU, 24, Color("c8d0dc"), 2.0, true)
		overlay.draw_line(center + Vector2(-4.2, 4.2), center + Vector2(4.2, -4.2), Color("c8d0dc"), 2.0, true)

func _spawn_side_notice(item: Dictionary) -> void:
	var result := str(item.get("result", ""))
	if result not in ["negated", "fizzled"]:
		return
	if not UI.bold:
		UI.fonts()
	while side_notices.size() >= MAX_SIDE_NOTICES:
		var oldest: Dictionary = side_notices.pop_front()
		var old_node: Control = oldest.get("node")
		if is_instance_valid(old_node):
			old_node.hide()
			old_node.queue_free()
	var card: Dictionary = item.get("card", {})
	var face_down := bool(card.get("faceDown", false)) or card.is_empty()
	var card_art := null if face_down else UI.face(card)
	var title := "对抗效果" if face_down else str(card.get("name", "对抗效果"))
	var step := _step_for(item)
	var status: Array = STATUS.get(result, STATUS.negated)
	var accent: Color = Color("9aa3b0") if result == "negated" else Color("7f8896")

	var box := UI.panel(side_layer, Rect2(1229, 178, 216, 90), Color("161920eb"), Color("8a93a1cc"), 10)
	box.name = "SideNotice_%s" % result
	box.mouse_filter = MOUSE_FILTER_IGNORE
	UI.panel(box, Rect2(0, 10, 3, 70), accent, Color.TRANSPARENT, 2)
	UI.panel(box, Rect2(12, 9, 52, 72), Color("232730"), Color("6e7684"), 5)
	if card_art:
		var thumb := UI.picture(box, card_art, Rect2(14, 11, 48, 68))
		thumb.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
		thumb.material = _monochrome()
	else:
		UI.panel(box, Rect2(14, 11, 48, 68), Color("2c313c"), Color.TRANSPARENT, 4)
	var stamp := Control.new()
	stamp.mouse_filter = MOUSE_FILTER_IGNORE
	UI.place(box, stamp, Rect2(14, 11, 48, 68))
	stamp.draw.connect(_draw_side_stamp.bind(stamp, result))
	if step > 0:
		var badge := UI.panel(box, Rect2(74, 14, 26, 26), Color("353b45"), Color("9ea7b5"), 13)
		UI.text(badge, str(step), Rect2(0, 0, 26, 26), 14, Color("dde2ea"), true, true).autowrap_mode = TextServer.AUTOWRAP_OFF
	var status_rect := Rect2(106, 11, 100, 32) if step > 0 else Rect2(74, 11, 132, 32)
	var status_label := UI.text(box, str(status[0]), status_rect, 20, status[1], true)
	status_label.autowrap_mode = TextServer.AUTOWRAP_OFF
	var title_label := UI.text(box, title, Rect2(74, 46, 132, 30), 16, Color("949dab"))
	title_label.autowrap_mode = TextServer.AUTOWRAP_OFF
	title_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	side_notices.append({
		"id": str(item.get("id", "")),
		"order": step,
		"result": result,
		"title": title,
		"elapsed": 0.0,
		"node": box
	})

func _layout_side_notices() -> void:
	var base_x := 1104.0 if not links.is_empty() else 1229.0
	var base_y := 178.0
	for i in side_notices.size():
		var notice: Dictionary = side_notices[i]
		var node: Control = notice.get("node")
		if not is_instance_valid(node):
			continue
		var t := clampf(float(notice.get("elapsed", 0.0)) / SIDE_DURATION, 0.0, 1.0)
		var slide := 1.0 - smoothstep(0.0, 0.16, t)
		var alpha := smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.78, 1.0, t))
		node.position = Vector2(base_x + slide * 20.0, base_y + i * 100.0)
		node.modulate.a = alpha

func _update() -> void:
	if pending:
		var front: Dictionary = pending.front()
		var result := str(front.get("result", ""))
		if result in ["negated", "fizzled"]:
			var key := str(front.get("id", "%d_%d" % [ordinal, int(front.get("order", 0))]))
			if not _shown_side_ids.has(key):
				_shown_side_ids[key] = true
				_spawn_side_notice(front)
	visible = not links.is_empty() or not pending.is_empty() or not side_notices.is_empty()
	set_process(not pending.is_empty() or not side_notices.is_empty())
	art = null
	if pending:
		var card: Dictionary = pending.front().get("card",{})
		if not card.is_empty() and not card.get("faceDown",false):
			art = UI.face(card)
	_layout_side_notices()
	queue_redraw()

func _process(delta: float) -> void:
	var changed := false
	for i in range(side_notices.size() - 1, -1, -1):
		var notice: Dictionary = side_notices[i]
		notice.elapsed = float(notice.get("elapsed", 0.0)) + delta
		if float(notice.elapsed) >= SIDE_DURATION:
			var node: Control = notice.get("node")
			if is_instance_valid(node):
				node.hide()
				node.queue_free()
			side_notices.remove_at(i)
			changed = true
	if pending:
		elapsed += delta
		if elapsed>=DURATION:
			elapsed = 0
			pending.pop_front()
			ordinal += 1
			changed = true
	if changed:
		_update()
	else:
		_layout_side_notices()

func _draw() -> void:
	pass
