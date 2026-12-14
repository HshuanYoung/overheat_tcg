extends Control

const Stage := preload("res://duel_pet_stage.gd")
# Each atlas has the same four columns, three rows and a common foot line.
enum Pose { IDLE, BLINK, ANGRY, STOMP, FLINCH, FLY, DIZZY, CRY, FIST, WAVE, SHY, JUMP }
const NAMES := {"truth":"真理", "sarara":"萨拉拉", "kelier":"柯莉尔"}
const ACCENTS := {"truth":Color("ffcd57"), "sarara":Color("79ffca"), "kelier":Color("ffaed0")}
const SHEETS := {
	"truth":preload("res://pets/truth.png"),
	"sarara":preload("res://pets/sarara.png"),
	"kelier":preload("res://pets/kelier.png"),
}
# Sole (or seated hem) measured inside each 362px cell. Keeping this
# separate from the source rect prevents the body bobbing on a blink.
const BASELINES := {
	"truth":[355,355,355,356,348,318,346,340,350,350,349,346],
	"sarara":[346,346,346,346,344,325,341,334,345,345,345,344],
	"kelier":[341,341,341,343,342,334,320,321,344,344,344,344],
}
const TAP_POSES := {
	"truth":[Pose.STOMP, Pose.SHY, Pose.FIST],
	"sarara":[Pose.WAVE, Pose.SHY, Pose.STOMP],
	"kelier":[Pose.SHY, Pose.WAVE, Pose.JUMP],
}
const DURATION := {"rage":.6, "cheer":.62, "turn":.76, "tap":.8, "win":2.0, "lose":1.1}
const PRIORITY := {"":0, "tap":1, "turn":2, "rage":3, "cheer":4, "hit":4, "win":5, "lose":5}
var pet_id := "truth"
var opponent := false
var goddess := false
var reduced := false
var action := ""
var strength := 0
var _age := 0.0
var _time := 0.0
var _duration := 0.0
var _tap_pose := Pose.SHY
var _press := Vector2.INF
var _rng := RandomNumberGenerator.new()
var stage := Stage.new()
var _walk := 0.0
var _stand := 0.0
var _step_time := 0.0
var _rest := 0.0
var _stride := 0.0

func _ready() -> void:
	add_child(stage)
	stage.set_anchors_and_offsets_preset(PRESET_FULL_RECT)

func setup(id: String, other := false) -> void:
	pet_id = id if NAMES.has(id) else "truth"
	opponent = other
	texture_filter = TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	mouse_default_cursor_shape = CURSOR_POINTING_HAND
	_time = _rng.randf_range(0.0, 2.5)
	stage.accent = ACCENTS[pet_id]
	reset()

func reset() -> void:
	goddess = false
	action = ""
	_age = 0.0
	_press = Vector2.INF
	_stand = 0.0
	_walk = 0.0
	_stride = 0.0
	_step_time = 0.0
	_rest = _rng.randf_range(1.8,3.8)
	stage.awake = false
	stage.queue_redraw()
	queue_redraw()

func set_goddess(active: bool, animate := true) -> void:
	if active == goddess:
		return
	goddess = active
	stage.awake = active
	stage.queue_redraw()
	if active and animate:
		react("rage")
	elif not active and action == "rage":
		action = ""
	queue_redraw()

func react(kind: String, amount := 1) -> void:
	if kind.is_empty() or not PRIORITY.has(kind) or PRIORITY[kind] < PRIORITY[action]:
		return
	if kind == "hit":
		if amount <= 0:
			return
		strength = 1 if amount == 1 else (2 if amount < 4 else 3)
		_duration = [.42, .68, 1.05][strength - 1]
	elif kind == "tap":
		# Use a local RNG so clicks never advance the battle random stream.
		var poses: Array = TAP_POSES[pet_id]
		_tap_pose = poses[_rng.randi_range(0, poses.size()-1)]
		_duration = DURATION.tap
	else:
		_duration = DURATION[kind]
	_age = 0.0
	_stand = _walk
	_stride = 0.0
	_step_time = 0.0
	action = kind
	queue_redraw()

func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		if event.pressed:
			_press = event.position
		else:
			if _press.distance_to(event.position) < 15 and Rect2(Vector2.ZERO,size).has_point(event.position):
				react("tap")
			_press = Vector2.INF
		accept_event()

func _process(delta: float) -> void:
	if not is_visible_in_tree():
		return
	_time += delta
	if action.is_empty() and not reduced:
		_step(delta)
	if not action.is_empty():
		_age += delta
		if _age >= _duration:
			if action not in ["win","lose"]:
				action = ""
			elif reduced and _age - delta >= _duration:
				return
			queue_redraw()
	if not reduced or (action != "" and _age < _duration):
		queue_redraw()

# Two little steps across the plinth, followed by a pause. A reaction can
# interrupt the walk, and starts where the character actually planted a foot.
func _step(delta: float) -> void:
	if _rest > 0:
		_rest -= delta
		return
	if _step_time == 0:
		_stride = (.09 if _stand <= 0 else -.09) - _stand
	_step_time = minf(1.0,_step_time+delta*(1.7 if pet_id == "sarara" else 1.32))
	_walk = _stand+_stride*_step_time
	if _step_time >= 1.0:
		_stand = _walk
		_step_time = 0.0
		_rest = _rng.randf_range(2.5,5.0)

func _pose(t: float) -> int:
	match action:
		"hit":
			if strength == 1 or t < .1:
				return Pose.FLINCH
			if strength == 3 and t > .51:
				return Pose.DIZZY if t < .91 else Pose.FLINCH
			return Pose.FLY if t < .72 else Pose.FLINCH
		"rage": return Pose.STOMP if t < .75 else Pose.ANGRY
		"turn": return Pose.WAVE
		"cheer": return Pose.FIST
		"tap": return _tap_pose
		"win": return Pose.JUMP if t == 1.0 or fmod(t*3.0,1.0) < .79 else Pose.WAVE
		"lose": return Pose.CRY if t > .24 else Pose.DIZZY
	if goddess:
		return Pose.ANGRY
	return Pose.BLINK if not reduced and fmod(_time,3.35) < .125 else Pose.IDLE

# Work in units of one sprite width. Recoil and landings are synchronized
# with the hand-drawn poses.
func _offset(t: float) -> Vector2:
	if reduced:
		return Vector2.ZERO
	var arc := 4.0*t*(1.0-t)
	match action:
		"hit":
			if strength == 3:
				var flight := minf(1.0,t/.51)
				return Vector2(-.145*sin(PI*t),-.72*flight*(1.0-flight))
			return Vector2(-.045*strength*arc+.026*sin(t*TAU*4)*(1.0-t),-.027*strength*arc)
		"turn": return Vector2(0,-.095*absf(sin(t*TAU))*(1.0-t))
		"cheer": return Vector2(.06*arc,-.055*arc)
		"rage": return Vector2(.023*sin(t*TAU*5)*(1.0-t),-.04*arc)
		"tap": return Vector2(.038*sin(t*TAU),-.07*arc)
		"win": return Vector2(0,-.16*absf(sin(PI*3*t)))
		"lose": return Vector2(.009*sin(_age*32),.008*sin(_age*17))
	return Vector2(.006*sin(_time*2.7),-.038*absf(sin(_step_time*TAU)))

func _draw() -> void:
	var side := minf(size.x*.82,size.y*.84)
	if side <= 0.0:
		return
	var t := clampf(_age / maxf(.001,_duration),0,1)
	var pose := _pose(t)
	var texture: Texture2D = SHEETS[pet_id]
	var cell := texture.get_size()/Vector2(4,3)
	var source := Rect2(Vector2(pose%4, floori(pose/4.0))*cell,cell)
	# The jump's bow crosses the nominal boundary by a few texels.
	if pet_id == "truth" and pose == Pose.CRY:
		source.size.y -= 11
	var origin := Vector2(size.x*.5,size.y*Stage.FLOOR)
	var sign_x := -1.0 if opponent else 1.0
	draw_set_transform(origin,0,Vector2(sign_x,1))
	var delta := _offset(t)
	var reach := maxf(0.0,(size.x*.5-side*.47)/side)
	var travel := 0.0 if reduced else _walk
	var foot := Vector2(clampf(travel+delta.x,-reach,reach),0)*side
	var ground := float(BASELINES[pet_id][pose])/cell.y
	var elevation := minf(-delta.y*side,maxf(0,global_position.y+origin.y-ground*side))
	var shade := clampf(1.0-elevation/side*2, .55, 1.0)
	for i in 3:
		_oval(foot,Vector2(.36-i*.06,.056-i*.009)*side*shade,Color("02071176"))
	var center := foot+Vector2(0,(.5-ground)*side-elevation)
	var tint: Color = ACCENTS[pet_id]
	if goddess:
		_aura(center,side,tint)
	if action == "win" and not reduced:
		_confetti(side,t,tint,center)
	var extent := Vector2(side,side*source.size.y/cell.y)
	if not reduced and action == "" and _step_time == 0:
		# Anchor the feet during the subtle idle breath.
		var breath := .012*sin(_time*3.2)
		extent.y += breath*side
		center.y -= ground*breath*side
	draw_texture_rect_region(texture,Rect2(center-Vector2.ONE*side*.5,extent),source)
	if action == "hit" and strength > 1:
		_stars(center,side,t)
	if pose == Pose.STOMP or goddess and action == "":
		_anger(center+Vector2(.32,-.3)*side,side*.068)
	if action in ["turn","cheer","tap"]:
		var sparkle := .055*sin(PI*t)*side
		_star(center+Vector2(.34,-.24)*side,sparkle,tint)
		_star(center+Vector2(-.31,-.34)*side,.7*sparkle,Color.WHITE)

func _oval(at: Vector2, radius: Vector2, tint: Color) -> void:
	var points := PackedVector2Array()
	for i in 24:
		points.append(at+Vector2.from_angle(TAU*i/24.0)*radius)
	draw_colored_polygon(points,tint)

func _star(at: Vector2, radius: float, color: Color) -> void:
	if radius < .5:
		return
	var points := PackedVector2Array()
	for i in 8:
		points.append(at+Vector2.from_angle(TAU*i/8.0)*radius*(1 if i%2==0 else .4))
	draw_colored_polygon(points,color)

func _anger(at: Vector2, radius: float) -> void:
	for i in 4:
		var a := Vector2.from_angle(PI*.5*i)*radius
		var b := a.orthogonal()
		var mark := PackedVector2Array([at+a+b*.32,at+(a+b)*.35,at+b+a*.32])
		draw_polyline(mark,Color("461328"),radius*.51,true)
		draw_polyline(mark,Color("ff4248"),radius*.32,true)

func _aura(at: Vector2, side: float, tint: Color) -> void:
	var clock := 0.0 if reduced else _time
	var radius := side*(.43+.016*sin(clock*4))
	for i in 5:
		draw_circle(at,radius*(1.16-.09*i),Color(tint,.075))
	draw_arc(at,radius,0,TAU,64,Color(tint,.8),side*.012,true)
	match pet_id:
		"truth":
			for i in 12:
				var ray := Vector2.from_angle(TAU*i/12.0+clock*.28)*radius
				draw_line(at+ray*.92,at+ray*1.035,tint,side*.016,true)
		"sarara":
			for i in 5:
				var note := at+Vector2.from_angle(clock*.68+TAU*i/5)*radius
				_oval(note,Vector2(.037,.024)*side,tint)
				draw_polyline(PackedVector2Array([note+Vector2(.029,0)*side,note+Vector2(.029,-.093)*side,note+Vector2(.075,-.071)*side]),tint,.016*side,true)
		"kelier":
			for i in 6:
				var flower := at+Vector2.from_angle(clock*.4+TAU*i/6)*radius
				for j in 5:
					draw_circle(flower+Vector2.from_angle(j*TAU/5)*side*.03,side*.022,tint)
				draw_circle(flower,side*.016,Color.WHITE)

func _stars(center: Vector2, side: float, t: float) -> void:
	for i in 3:
		var a := TAU*i/3.0+(0.0 if reduced else TAU*t)
		var p := center+Vector2(.34*cos(a),-.42+.063*sin(a))*side
		_star(p,side*.067,Color("78441d"))
		_star(p,side*.055,Color("ffe566"))

func _confetti(side: float, t: float, tint: Color, center: Vector2) -> void:
	if t >= 1.0:
		return
	for i in 30:
		var f := t*1.55-(i%6)*.08
		if f < 0 or f > 1:
			continue
		var origin := center+Vector2(sin(i*44.7)*.65+.035*sin(f*14+i),1.32*f-.8)*side
		var color: Color = [tint,Color("ffd05f"),Color("ff8294"),Color("67efd8")][i%4]
		draw_line(origin,origin+Vector2.from_angle(i+f*15)*side*.046,color,side*.017,true)
