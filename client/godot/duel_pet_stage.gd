extends Control

# Fixed to the table. Only redraw the stone, metalwork and inset lights
# when the pet or its status changes, independently of the moving figure.
const FLOOR := .805
const ARC := 64
var accent := Color.WHITE
var awake := false

func _init() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	show_behind_parent = true

func _ring(rx: float, ry: float, y: float, begin := 0.0, end := TAU) -> PackedVector2Array:
	var points := PackedVector2Array()
	for i in ARC+1:
		var a := lerpf(begin,end,float(i)/ARC)
		points.append(Vector2(cos(a)*rx,sin(a)*ry+y))
	return points

func _diamond(center: Vector2, w: float, h: float, tint: Color) -> void:
	var across := Vector2(w,0)
	var up := Vector2(0,h)
	draw_colored_polygon(PackedVector2Array([center-across,center-up,center+across,center+up]),tint)

func _draw() -> void:
	if size.x <= 0 or size.y <= 0:
		return
	# All measurements are relative to a 160-unit wide activity area.
	draw_set_transform(Vector2(size.x*.5,size.y*FLOOR),0,size/160.0)
	var light := Color("ff5467") if awake else accent
	var metal := Color("ffb5a5") if awake else Color("ebce91")
	var stone := Color("1b2e43").lerp(light,.09)
	# Contact shadow, bevel, recessed band, then the top of the platform.
	draw_colored_polygon(_ring(79,15,12),Color("0106118a"))
	draw_colored_polygon(_ring(77,15,9),Color("040a15"))
	draw_colored_polygon(_ring(76,15,7),Color("614737"))
	draw_colored_polygon(_ring(76,15,5.6),Color("101825"))
	draw_polyline(_ring(74,14,4.1,.1,PI-.1),light.darkened(.32),1.65,true)
	draw_colored_polygon(_ring(77,15,2),Color("725535"))
	draw_colored_polygon(_ring(77,15,0),metal)
	draw_colored_polygon(_ring(74.5,13.5,0),Color("0c1828"))
	draw_colored_polygon(_ring(71,12.5,0),stone)
	draw_polyline(_ring(67,10.6,0),Color(light,.82),1.25,true)
	draw_polyline(_ring(55,8,0),Color(light,.31),.85,true)
	for sign_x in [-1,1]:
		for i in 3:
			var p := Vector2(sign_x*(18+i*8),17-i*.6)
			draw_line(p,p+Vector2(sign_x*3,-3),metal,1.4,true)
		var edge := Vector2(69*sign_x,0)
		_diamond(edge,8,4,metal)
		_diamond(edge,5,2.5,light)
	_diamond(Vector2(0,17),12,8,Color("131221"))
	_diamond(Vector2(0,17),10,7,metal)
	_diamond(Vector2(0,17),8,5,light.darkened(.48))
	_diamond(Vector2(0,16),5.5,3.5,light)
	_diamond(Vector2(-1,15),2.2,1.3,Color.WHITE)
