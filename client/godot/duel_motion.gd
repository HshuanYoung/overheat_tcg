extends Node2D

# One transient visual per physical card. Real buttons never move or lose focus.
const UI := preload("res://duel_theme.gd")
const Piece := preload("res://duel_piece.gd")
const Eclipse := preload("res://duel_eclipse.gdshader")
const Signature := preload("res://duel_signature.gd")
const STAGE := Vector2(722, 326)
const SUN := Color("ffcf70")
const MOON := Color("70eeff")
const PEARL := Color("fff8db")
const TILE := Vector2(150, 200)
const SMALL := Vector2(51, 68)
const FULL := Vector2(222, 316)

var change: Dictionary
var tile: Button
var portrait: TextureRect
var backlight: ShaderMaterial
var signature: Signature
var source: Vector2
var target: Vector2
var from_size: Vector2
var to_size: Vector2
var tint: Color
var hero := false
var marked := false
var leaving := false
var moving := false
var duration := 0.0
var elapsed := 0.0
var delay := 0.0
var center: Vector2
var gate: Vector2
var extent: Vector2
var tilt := 0.0
var weight := 0.0
var path_time := 0.0
var caption_width := 0.0
var caption_size := 29

func start(event: Dictionary, origin: Rect2, destination: Rect2, button: Button,
		featured: bool, offset: float, printed: Dictionary) -> void:
	change = event
	tile = button
	source = origin.get_center()
	target = destination.get_center()
	from_size = origin.size
	to_size = destination.size
	moving = change.kind in ["move", "shift"]
	leaving = change.kind == "leave"
	marked = not moving and change.card.get("godMark", false)
	hero = marked and featured
	# Briefly lift the outermost departing cards towards the play surface
	# so their wings, petals and notes clear both sidebars.
	gate = Vector2(clampf(source.x,455,995),clampf(source.y,243,468)) if leaving else STAGE
	delay = offset
	tint = Piece.TONES.get(change.card.color, UI.ICE)
	if change.target.zone == "exile":
		tint = Color("c39bff")
	if marked:
		tint = MOON if leaving else SUN
	var theme := Signature.profile(change.card) if marked else []
	if theme:
		tint = theme[1]
	# The last fraction is the landing ring. Time never gates the next command.
	duration = 1.18 if hero and not leaving else (.74 if marked else .51)
	if moving:
		duration = .20 if change.kind == "shift" else .32
	if is_instance_valid(tile):
		tile.modulate.a = 0.0
	if hero:
		_eclipse(theme)
	if theme:
		signature = Signature.new()
		signature.show_behind_parent = true
		add_child(signature)
		var anchor := gate if hero else (source if leaving else target)
		signature.setup(theme, anchor, leaving, change.card.type == "ITEM")
		if not hero or leaving:
			signature.scale = Vector2(.49, .65)
			signature.scale.x = minf(.49, (1234-anchor.x)/460)
	var proxy := Piece.new()
	add_child(proxy)
	proxy.setup(change.card, Rect2(-TILE*.5, TILE), false, "", false, printed)
	proxy.focus_mode = Control.FOCUS_NONE
	proxy.mouse_filter = Control.MOUSE_FILTER_IGNORE
	proxy.name = "Proxy"
	if hero and not leaving:
		if proxy.texture:
			portrait = UI.picture(self, proxy.texture, Rect2(-FULL*.5, FULL))
			portrait.pivot_offset = FULL*.5
			portrait.stretch_mode = TextureRect.STRETCH_SCALE
		var title := str(change.card.name)
		while caption_size > 17 and UI.bold.get_string_size(title,HORIZONTAL_ALIGNMENT_LEFT,-1,caption_size).x > 555:
			caption_size -= 1
		caption_width = maxf(292, UI.bold.get_string_size(title,HORIZONTAL_ALIGNMENT_LEFT,-1,caption_size).x + 68)
	_pose()

func _eclipse(theme: Array) -> void:
	var halo := ColorRect.new()
	halo.mouse_filter = Control.MOUSE_FILTER_IGNORE
	halo.show_behind_parent = true
	backlight = ShaderMaterial.new()
	backlight.shader = Eclipse
	backlight.set_shader_parameter("closing", 1.0 if leaving else 0.0)
	if theme:
		backlight.set_shader_parameter("primary",theme[1])
		backlight.set_shader_parameter("accent",theme[2])
		backlight.set_shader_parameter("ornaments",0.0)
	halo.material = backlight
	var radius := 170.0 if leaving else 268.0
	var half := Vector2(2, 1)*radius
	UI.place(self, halo, Rect2(gate-half, 2*half))

func finish() -> void:
	if is_instance_valid(tile):
		tile.modulate.a = 1.0
	hide()
	set_process(false)
	queue_free()

func _process(delta: float) -> void:
	elapsed += delta
	if elapsed >= delay + duration:
		finish()
	else:
		_pose()

func _path(t: float) -> Vector2:
	if moving:
		return source.lerp(target, t)
	var lift := sin(PI*t)
	if hero and leaving:
		if t < .24:
			return source.lerp(gate, t/.24)
		var travel := (t-.24)/.76
		return gate.lerp(target, travel) + Vector2(0,-83)*sin(PI*travel)
	if hero and not leaving:
		if t <= .5:
			return source.lerp(STAGE, t*2) + Vector2(-18, -52)*sin(TAU*t)
		return STAGE.lerp(target, t*2-1) + Vector2(24, -33)*sin(TAU*(t-.5))
	var rise := minf(94.0, 30.0 + source.distance_to(target)*.13)
	return source.lerp(target, t) + Vector2(0, -rise)*lift

func _pose() -> void:
	var t := clampf((elapsed-delay)/duration, 0, 1)
	var face := 0.0
	var alpha := 1.0
	var sign_x := 1.0 if target.x > source.x else -1.0
	weight = 0
	if moving:
		path_time = smoothstep(0, 1, t)
		extent = from_size.lerp(to_size, path_time)
	elif hero and not leaving:
		var arrive := 1.0 - pow(1.0 - minf(t/.33,1), 3.0)
		var land := smoothstep(.58, .858, t)
		path_time = .5*(arrive + land)
		weight = smoothstep(.01, .25, t) * (1.0 - smoothstep(.57, .78, t))
		extent = from_size.lerp(FULL, arrive).lerp(to_size, land)
		extent *= 1.0 + .045*sin(PI*arrive) + .035*sin(PI*land)
		tilt = -.18*sin(PI*arrive) + sign_x*.125*sin(PI*land)
		face = smoothstep(.08, .69, arrive)*(1.0-smoothstep(.06,.94,land))
		alpha = smoothstep(0,.12,t) if change.source.zone == "unknown" else 1.0
	else:
		path_time = smoothstep(.23 if leaving else 0.0, .80, t)
		if hero and leaving:
			path_time = .24*smoothstep(0,.23,t) + .76*smoothstep(.29,.84,t)
		var arc := sin(PI*path_time)
		var lift := sin(PI*minf(t/.55,1.0)) if leaving else 0.0
		extent = from_size.lerp(to_size, path_time) + TILE*(arc*.23 + lift*.105)
		tilt = sign_x*(arc*.17 + lift*.097)
		if marked:
			weight = smoothstep(0,.16,t)*(1.0-smoothstep(.32,.63,t))
		if change.source.zone == "unknown":
			alpha = smoothstep(0,.20,t)
	center = _path(path_time)
	# Shrink into summary buttons, or crossfade back to the unmodified live tile.
	if not moving:
		alpha *= 1.0 - smoothstep(.77 if is_instance_valid(tile) else .61, 1.0, path_time)
		if is_instance_valid(tile):
			tile.modulate.a = 1.0 - alpha if path_time > .77 else 0.0
	var proxy := $Proxy as Button
	proxy.position = center - TILE*.5
	proxy.scale = extent/TILE
	proxy.rotation = tilt
	proxy.modulate.a = alpha * (1.0-face if portrait else 1.0)
	if portrait:
		portrait.position = center - FULL*.5
		portrait.scale = extent/FULL
		portrait.rotation = tilt
		portrait.modulate.a = face
	if backlight:
		backlight.set_shader_parameter("phase", t)
		backlight.set_shader_parameter("intensity", weight)
	if signature:
		signature.sample(t, weight)
	queue_redraw()

func _star(at: Vector2, radius: float, color: Color) -> void:
	if radius < .25:
		return
	draw_circle(at, radius*.64, Color(color, color.a*.22))
	draw_colored_polygon(PackedVector2Array([at+Vector2(0,-radius), at+Vector2(radius*.23,0),
		at+Vector2(0,radius), at-Vector2(radius*.23,0)]), color)
	draw_line(at-Vector2(radius*.64,0), at+Vector2(radius*.64,0), color, 1.25, true)

func _ribbon() -> void:
	# Sample the very same arc as the card, also when the frame rate changes.
	if path_time <= .015 or path_time >= 1.0:
		return
	var head := center
	for n in range(1, 11):
		var tail := _path(maxf(0, path_time - n*.023))
		var k := (1.0-n/11.0)*sin(PI*path_time)
		draw_line(head, tail, Color(tint, .18*k), 36*k)
		draw_line(head, tail, Color(tint, .82*k), 5*k, true)
		head = tail

func _pulse(at: Vector2, progress: float, strength: float, inward := false) -> void:
	if progress <= 0 or progress >= 1:
		return
	var life := sin(PI * pow(progress,.74))
	var age := (1.0-progress) if inward else progress
	var radius := (39 + 87*sqrt(age))*strength
	draw_set_transform(at, 0, Vector2(1, .53))
	draw_arc(Vector2.ZERO, radius, 0, TAU, 48, Color(tint, life*.85), 2.3, true)
	draw_arc(Vector2.ZERO, radius+4, 0, TAU, 48, Color(tint, life*.23), 8, true)
	draw_set_transform(Vector2.ZERO)
	for i in range(18 if marked else 10):
		var vec := Vector2.from_angle(i*2.4 + age*.27)
		var pos := at + vec * (26.0+age*(76+i%5*16))*strength
		pos.y += 30*progress*progress - 32*progress
		var light := Color(PEARL if i%2 else tint, life)
		draw_line(pos, pos + vec*(4+i%4*4)*strength, light, 2, true)
		if i%3 == 0:
			_star(pos, (6+i%4)*life, light)

func _constellation(t: float) -> void:
	var at := gate
	var scale_factor := .66 if leaving else 1.0
	for i in 34:
		var age := fmod(i*.613 + t*1.37, 1.0)
		var direction := Vector2.from_angle(i*2.40 + t*.43)
		var pos := direction * ((1.0-age if leaving else age)*155 + 162)*scale_factor
		pos.x *= 1.27
		pos.y *= .80
		var light := Color(SUN if i%3 else MOON, sin(PI*age)*weight)
		draw_line(at + pos, at + pos + direction * (5 + 16*age), light, 1.6, true)
		if i%4 == 0:
			_star(at + pos, 9*weight, light)
	if signature:
		return
	for side in [-1,1]:
		var point := at + Vector2(side*(234+12*cos(t*TAU)), 0)*scale_factor
		_star(point, weight*31, Color(PEARL, weight))

func _caption(t: float) -> void:
	var a := smoothstep(.14,.27,t)*(1-smoothstep(.58,.69,t))
	if a <= 0.0:
		return
	var base := STAGE + Vector2(0, 207 + (1.0-a)*12)
	var w := caption_width*.5
	var plate := PackedVector2Array([base+Vector2(-w-22,0),base+Vector2(-w,-35),
		base+Vector2(w,-35),base+Vector2(w+22,0),base+Vector2(w,35),base+Vector2(-w,35)])
	draw_colored_polygon(plate, Color("050f21", .94*a))
	plate.append(plate[0])
	draw_polyline(plate, Color(SUN, .83*a), 1.6, true)
	for side in [-1,1]:
		draw_line(base + Vector2(side*51,-16), base+Vector2(side*(w-18),-16), Color(SUN,.6*a), 1.0)
		_star(base+Vector2(side*(w+21),0), 15, Color(PEARL,a))
	draw_string(UI.bold, base+Vector2(-w,-9), "神    蚀", HORIZONTAL_ALIGNMENT_CENTER, w*2, 20, Color(SUN,a))
	draw_string(UI.bold, base+Vector2(-w,23), str(change.card.name), HORIZONTAL_ALIGNMENT_CENTER, w*2, caption_size, Color(PEARL,a))

func _draw() -> void:
	if moving or elapsed < delay:
		return
	var t := clampf((elapsed-delay)/duration, 0, 1)
	_ribbon()
	if hero:
		if not leaving:
			_caption(t)
		_constellation(t)
	if leaving:
		_pulse(source, t/.61, 1.0, marked)
	var hit := .74 if hero and not leaving else .64
	_pulse(target, (t-hit)/(1.0-hit), .56 if to_size == SMALL else 1.05)
	if path_time < 1.0:
		draw_set_transform(center, tilt)
		var box := Rect2(-extent*.5, extent)
		var opacity := sin(PI*path_time)
		draw_rect(box.grow(6), Color(tint, opacity*.18), false, 8, true)
		draw_rect(box.grow(2), Color(tint, opacity*.97), false, 2.5, true)
		draw_set_transform(Vector2.ZERO)
