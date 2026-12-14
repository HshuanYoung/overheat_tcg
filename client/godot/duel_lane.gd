extends Node2D

# This layer tracks authoritative combatants. Only the moving streak is
# transient; swords, shields and target paths survive response windows.
const RED := Color("ff554b")
const BLUE := Color("47aeff")
static var icons := {}
var routes: Array[Dictionary] = []

static func emblem(canvas: CanvasItem, point: Vector2, guard: bool, radius: float, alpha := 1.0) -> void:
	var key := "shield" if guard else "sword"
	if not icons.has(key):
		var path := "res://art/sfx/"+key+".png"
		icons[key] = load(path) if ResourceLoader.exists(path) else null
	var tint := BLUE if guard else RED
	canvas.draw_circle(point,radius*1.09,Color(tint,.28*alpha),true,-1,true)
	canvas.draw_circle(point,radius,Color("080b18",.96*alpha),true,-1,true)
	canvas.draw_arc(point,radius,0,TAU,48,Color(tint,alpha),2,true)
	if icons[key]:
		var extent := Vector2.ONE*radius*1.88
		canvas.draw_texture_rect(icons[key],Rect2(point-extent*.5,extent),false,Color(Color.WHITE,alpha))
	elif guard:
		var path := PackedVector2Array()
		for p in [Vector2(-.5,-.56),Vector2(.5,-.56),Vector2(.5,.15),Vector2(0,.65),Vector2(-.5,.15)]:
			path.append(point+p*radius)
		canvas.draw_colored_polygon(path,Color(tint,alpha))
	else:
		canvas.draw_line(point+Vector2(-.55,.55)*radius,point+Vector2(.5,-.5)*radius,Color(tint,alpha),radius*.23,true)
		canvas.draw_line(point+Vector2(-.56,-.1)*radius,point+Vector2(.1,.56)*radius,Color(tint,alpha),radius*.14,true)

func update(view: Dictionary, tiles: Dictionary) -> void:
	routes.clear()
	for raw in view.get("attackers",[]):
		var attacker: Button=tiles.get(int(raw))
		if not attacker or attacker.card.zone!="unit":
			continue
		var guard: Button=tiles.get(int(view.get("defender",-1)))
		var destination: Button=guard if guard else tiles.get(int(view.get("attackTarget",0)))
		var mine: bool=int(attacker.card.owner)==0
		var target := Vector2(800,76 if mine else 768)
		if destination and destination.card.zone=="unit":
			target=destination.get_global_rect().get_center()
		routes.append({"a":attacker.get_global_rect().get_center(),"b":target,"guard":guard!=null})
	visible=not routes.is_empty() and not view.get("done",false)
	queue_redraw()

static func path(a: Vector2, b: Vector2, u: float) -> Vector2:
	return a.lerp(b,u)+Vector2(1 if b.x>a.x else -1,0)*sin(PI*u)*minf(42,a.distance_to(b)*.11)

static func trail(canvas: CanvasItem, a: Vector2, b: Vector2, tint: Color, strength: float, fraction := 1.0) -> void:
	if fraction<=0 or a.distance_to(b)<4:
		return
	var points := PackedVector2Array()
	for i in 23:
		points.append(path(a,b,i/22.0*fraction))
	canvas.draw_polyline(points,Color(tint,.18*strength),13.0,true)
	canvas.draw_polyline(points,Color(tint,.78*strength),3.0,true)
	canvas.draw_polyline(points,Color(Color.WHITE,.8*strength),1.0,true)
	for i in 3:
		var at := path(a,b,(.28+i*.21)*fraction)
		var v := (at-path(a,b,(.24+i*.21)*fraction)).normalized()
		var edge := v.orthogonal()*7
		canvas.draw_polyline([at-9*v+edge,at,at-9*v-edge],Color(tint,strength),3,true)

func _draw() -> void:
	for route in routes:
		var meet := Vector2(route.a).lerp(route.b,.66)
		if route.guard:
			trail(self,route.a,meet,RED,.8)
			trail(self,route.b,meet,BLUE,.97)
		else:
			trail(self,route.a,route.b,RED,.76)
