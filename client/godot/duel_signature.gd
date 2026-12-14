extends Node2D

const UI := preload("res://duel_theme.gd")

static func can_show_portrait(card: Dictionary) -> bool:
	return card.get("type") == "UNIT" and card.get("godMark",false) and UI.is_ohr(card) and UI.face(card) != null

# Printed IDs are stable across localization, alternate art and balance revisions.
# Exact printing overrides can precede the base-number lookup in profile().
enum Style { CROWN, BLOOM, CLOCK, MOON, WINGS, SONG }
const INK := Color("061229")
const PEARL := Color("fff8dc")
const THEMES := {
	"102000061": [Style.CROWN, Color("ff354a"), Color("ffcc66")],
	"102050090": [Style.CROWN, Color("ff2548"), Color("ffac42")],
	"102000367": [Style.CROWN, Color("f45798"), Color("8affff")],
	"101000063": [Style.BLOOM, Color("ffa1cf"), Color("ffe7ab")],
	"101100096": [Style.BLOOM, Color("ff82b5"), Color("fff8ba")],
	"103100133": [Style.BLOOM, Color("c47afa"), Color("9cffd7")],
	"101100342": [Style.BLOOM, Color("ff85bf"), Color("ffd794")],
	"105110115": [Style.CLOCK, Color("ffaf36"), Color("ffed9e")],
	"105110445": [Style.CLOCK, Color("fd9127"), Color("ffeb76")],
	"104010268": [Style.MOON, Color("73a8ff"), Color("ff9473")],
	"104010124": [Style.MOON, Color("4884ff"), Color("ffc3ec")],
	"104010341": [Style.MOON, Color("5087ff"), Color("feb097")],
	"104010449": [Style.MOON, Color("6186ff"), Color("ffaeed")],
	"101140098": [Style.WINGS, Color("80dcff"), Color("ffe496")],
	"101140437": [Style.WINGS, Color("92caff"), Color("ffe4a6")],
	"103000082": [Style.SONG, Color("44ecaa"), Color("67ddff")],
	"103000426": [Style.SONG, Color("52ef92"), Color("65eee9")],
	"303000071": [Style.SONG, Color("95ffe2"), Color("d4efff")],
}
var style: int
var main: Color
var accent: Color
var closing: bool
var flute: bool
var clock := 0.0
var spread := 0.0

static func profile(card: Dictionary) -> Array:
	if not card.get("godMark",false):
		return []
	return THEMES.get(card.get("uniqueId",""), THEMES.get(str(card.get("ref","")), []))

func setup(theme: Array, anchor: Vector2, departing: bool, item: bool) -> void:
	position = anchor
	style = theme[0]
	main = theme[1]
	accent = theme[2]
	closing = departing
	flute = item

func sample(t: float, intensity: float) -> void:
	clock = t
	spread = 1.0 - smoothstep(.19,.62,t) if closing else smoothstep(.04,.34,t)
	modulate.a = intensity
	queue_redraw()

func _stroke(points: PackedVector2Array, tint: Color, width := 2.0) -> void:
	draw_polyline(points, Color(tint, .14), width+7, true)
	draw_polyline(points, tint, width, true)

func _gem(at: Vector2, w: float, h: float, tint: Color) -> void:
	if minf(w,h) < .1:
		return
	var up := at - Vector2(0,h)
	var down := at + Vector2(0,h)
	draw_colored_polygon([up,at+Vector2(w,0),down,at-Vector2(w,0)], tint)
	draw_colored_polygon([up,at+Vector2(w,0),at], tint.lightened(.65))
	draw_colored_polygon([down,at-Vector2(w,0),at], tint.darkened(.34))

# A tapered, folded petal or feather with a bright leading edge.
func _leaf(start: Vector2, tip: Vector2, width: float, tint: Color) -> void:
	if width < .1 or start.distance_squared_to(tip) < .1:
		return
	var side := (tip-start).normalized().orthogonal()*width
	var middle := start.lerp(tip,.48)
	draw_colored_polygon([start,middle+side,tip,middle-side*.68], tint)
	draw_colored_polygon([start,middle+side,tip], tint.lightened(.52))
	draw_line(start, tip, Color(PEARL,.78*tint.a), 1.35, true)

func _crown() -> void:
	# A five-pointed diadem followed by two billowing streamers.
	for side in [-1,1]:
		for strand in 3:
			var points := PackedVector2Array()
			for j in 27:
				var u := j/26.0
				var x := 90 + u*(232 + 103*spread - 36*strand)
				var y := 88 - 206*u + (56+13*strand)*sin(TAU*u - clock*6 + strand*.36)
				points.append(Vector2(x*side,y))
			var edge := PackedVector2Array()
			for j in points.size():
				edge.append(points[j] + Vector2(0,(24-strand*8)*sin(PI*j/26)))
			_stroke(points, main.lerp(accent, strand*.31), 2.0)
			draw_polyline(edge, Color(PEARL,.88),1.5,true)
			edge.reverse()
			points.append_array(edge.slice(1,-1))
			draw_colored_polygon(points, Color(main.lerp(accent,strand*.37),.87))
		for i in 12:
			var f := fmod(i*.47 + clock*1.41,1.0)
			var at := Vector2(side*(133+i*22 + 19*sin(f*5)),170-356*f)
			_gem(at, 4*sin(PI*f), (12+i%5)*sin(PI*f), accent)
	if spread <= .05:
		return
	var base := Vector2(0,-155-8*spread)
	var rim := PackedVector2Array()
	for i in 9:
		var y := -19.0 if i%2 else -47.0
		if i == 4:
			y = -69
		var point := base+Vector2((i-4)*(20+6*spread), y*spread)
		rim.append(point)
		if i%2==0:
			_gem(point, 6, 10, accent)
	rim.append(base+Vector2(80,0))
	rim.append(base-Vector2(80,0))
	draw_colored_polygon(rim, main.darkened(.30))
	rim.append(rim[0])
	_stroke(rim, accent, 3)
	_gem(base+Vector2(0,-25),13,25, PEARL)

func _bloom() -> void:
	for side in [-1,1]:
		var vine := PackedVector2Array()
		for i in 33:
			var f := i/32.0
			var r := 206+37*sin(PI*f)
			var p := Vector2(side*r*cos(2.26*f-1.15), r*.95*sin(2.26*f-1.15))
			p.x *= 1.0+.20*spread
			vine.append(p)
			if i%4==2:
				_leaf(p, p+Vector2(side*(48+i%3*14), -30+18*sin(i)), 10, accent.darkened(.23))
		_stroke(vine,accent)
		for i in 5:
			var at := vine[4+6*i]
			var r := (46.0 if i==2 else 32.0)*(.25+.75*spread)
			for j in 7:
				var v := Vector2.from_angle(TAU*j/7 + side*(.36*clock+i))
				_leaf(at,at+v*r,r*.31, main.lerp(PEARL, .2+.30*cos(j)))
			draw_circle(at, r*.25, accent, true, -1, true)
			draw_circle(at, r*.12, PEARL, true, -1, true)
	_petals(main)

func _petals(tint: Color) -> void:
	for i in 31:
		var f := fmod(i*.57 + clock*(.65+i%3*.22),1.0)
		var x := 135+i*8 + 55*sin(4*f+i)
		var at := Vector2(x if i%2 else -x, 418*f-195)
		var v := Vector2.from_angle(i+clock*6 + sin(f*6))
		_leaf(at, at+v*(12+i%6*2), (4+i%4)*sin(PI*f), Color(tint, sin(PI*f)))

func _clockwork() -> void:
	for side in [-1,1]:
		for layer in 3:
			var at := Vector2(side*(249+44*spread), 0) + Vector2(side*77,105*(layer*2-3))*(.71 if layer else 0.0)
			var r := (81.0 if layer==0 else 44.0)*(.58+.42*spread)
			var spin: float = clock*side*(-2 if layer==0 else 3)
			draw_circle(at,r,Color(INK,.89))
			for i in 24:
				var v := Vector2.from_angle(spin+i*TAU/24)
				draw_line(at+v*(r-2),at+v*(r+8),main, r*.12,true)
				draw_line(at+v*r*(.63 if i%2==0 else .75), at+v*r*.84, accent, 2.7,true)
			draw_arc(at,r,0,TAU,72,main,5,true)
			draw_arc(at,r*.89,0,TAU,72,accent,1.7,true)
			draw_arc(at,r*.56,0,TAU,48,Color(main,.58),1.4,true)
			for hand in 2:
				var ray := Vector2.from_angle(spin*(1+hand*2)+hand*PI*.5)
				_leaf(at-ray*r*.15,at+ray*r*(.42+hand*.37),5,accent)
			_gem(at,7,11,PEARL)
		for i in 5:
			var pos := Vector2(side*(141+i*19), -132-i*10)
			_gem(pos,5,12+7*sin(clock*8+i),accent)

func _moon() -> void:
	# Paired crescent edges sweep past one another and shed petals.
	for side in [-1,1]:
		for j in 3:
			var sweep := PackedVector2Array()
			var inner := PackedVector2Array()
			for i in 39:
				var f := i/38.0
				var a: float = (f-.5)*2.60 + side*(clock-.37)*1.65 + .38*j
				var distance := 246.0 + 53*spread + j*24
				var ray := Vector2(side*cos(a),sin(a)*.50)
				sweep.append(ray*distance)
				inner.append(ray*(distance-(51.0-j*20)*sin(PI*f)))
			_stroke(sweep, PEARL if j==0 else main.lightened(.36))
			inner.reverse()
			sweep.append_array(inner.slice(1,-1))
			draw_colored_polygon(sweep,Color(main.lightened(.44),.83-j*.16))
	_petals(accent)

func _wings() -> void:
	for side in [-1,1]:
		for rank in 2:
			for i in 11:
				var u := i/10.0
				var start := Vector2(side*(106+67*(1-u)), 68*u-49)
				var x := (374-202*u + 44*sin(u*PI))*(.51+.49*spread)
				var y := -207+348*u + sin(clock*7)*30 + 94*(1-spread)
				var tip := Vector2(x*side,y)
				if rank:
					tip = start.lerp(tip,.63) + Vector2(0, -13)
				var light := main.lerp(PEARL,.18+.37*(1-u)+rank*.31)
				_leaf(start,tip,22-rank*6,light)
		for i in 6:
			var f := fmod(i*.37+clock*.91,1)
			var at := Vector2(side*(240+i*30+42*cos(f*6)), f*310-135)
			_leaf(at, at+Vector2(side*26, -25*sin(f*6)), 6, accent)
	draw_set_transform(Vector2(0,-185-9*spread),.06*sin(7*clock),Vector2(1,.18))
	draw_arc(Vector2.ZERO,125,0,TAU,72,accent,10,true)
	draw_arc(Vector2.ZERO,137,0,TAU,72,PEARL,3,true)
	draw_set_transform(Vector2.ZERO)

func _song() -> void:
	for side in [-1,1]:
		for i in 5:
			var staff := PackedVector2Array()
			for j in 37:
				var f := j/36.0
				var h := sin(f*5 + clock*6)*59
				var pos := Vector2(side*(92+f*(224+116*spread)),side*(h-42*f)+i*14-28)
				staff.append(pos)
				if j==11+i*5 and i%2==0:
					draw_circle(pos,10,PEARL,true,-1,true)
					draw_line(pos+Vector2(9,1),pos+Vector2(9,-47),accent,3.6,true)
					_leaf(pos+Vector2(9,-47),pos+Vector2(30,-29),5,accent)
			_stroke(staff,Color(main if i%2 else accent,.92),1.7)
		for i in 13:
			var f := fmod(i*.43+clock*.92,1.0)
			var at := Vector2(side*(126+294*f),134*sin(f*5+i)+23)
			_leaf(at,at+Vector2(side*25,24*cos(f*5)),6,Color(main,sin(f*PI)))
		if not flute:
			var bird := Vector2(side*(200+132*spread),-99+24*sin(clock*7))
			_leaf(bird-Vector2(side*42,-16),bird+Vector2(side*37,-14),12,accent)
			for j in 4:
				_leaf(bird,bird+Vector2(side*(-57+j*13),-22-j*11+30*cos(clock*17)),10,accent)
			draw_circle(bird+Vector2(side*23,-10),9,PEARL)

func _draw() -> void:
	if modulate.a < .01:
		return
	match style:
		Style.CROWN: _crown()
		Style.BLOOM: _bloom()
		Style.CLOCK: _clockwork()
		Style.MOON: _moon()
		Style.WINGS: _wings()
		Style.SONG: _song()
