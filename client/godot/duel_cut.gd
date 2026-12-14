extends Node2D

const UI := preload("res://duel_theme.gd")
const Lane := preload("res://duel_lane.gd")
const Slots := preload("res://duel_slots.gd")
const Field := preload("res://duel_lightfield.gdshader")
const IVORY := Color("fffcdf")
const STAGE := Vector2(800,411)
const FENGHUA_FILM := "res://art/sfx/104010124.ogv"
const RARITY := {
	"C":[Color("afb4bf"),1],"U":[Color("d6e1eb"),2],"R":[Color("3da3ff"),3],
	"SR":[Color("b579ff"),4],"UR":[Color("ffbf29"),5],"PR":[Color("ff7cb8"),5],
	"SER":[Color("ff4345"),6],"OHR":[Color("ffe4a5"),7]
}
var field := ColorRect.new()
var light := ShaderMaterial.new()
var reduced := false
var event := {}
var texture: Texture2D
var public_face := false
var ohr := false
var rarity := ""
var title := ""
var tier := 0
var tint := Color.WHITE
var source := {}
var target := {}
var elapsed := 0.0
var progress := 0.0
var size_full := Vector2.ZERO
var at := Vector2.ZERO
var stable := false
var film := VideoStreamPlayer.new()
var film_alpha := 0.0

func _ready() -> void:
	light.shader=Field
	field.material=light
	field.mouse_filter=Control.MOUSE_FILTER_IGNORE
	field.show_behind_parent=true
	UI.place(self,field,UI.SCREEN)
	# Decode offscreen. Draw the texture between the card and its caption.
	film.hide()
	film.volume=0.0
	film.mouse_filter=Control.MOUSE_FILTER_IGNORE
	add_child(film)
	texture_filter=CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	clear()

func _notification(what: int) -> void:
	if what in [NOTIFICATION_APPLICATION_PAUSED,NOTIFICATION_PAUSED]:
		_stop_film()
		queue_redraw()

func _stop_film() -> void:
	film_alpha=0.0
	if film.stream:
		film.stop()
		film.stream=null

func _sample_film() -> void:
	if not film.stream:
		return
	# The queue remains authoritative. A resumed or late Theora clip cannot
	# seek reliably, so let the ordinary card finish this play instead.
	var t:=elapsed-300.0
	if reduced or event.get("silent_before",-1.0)>=0 or t>=2400.0:
		_stop_film()
		return
	if t<0:
		return
	if not film.is_playing() and t<100.0:
		film.play()
	if not film.is_playing() or absf(film.stream_position*1000.0-t)>180.0:
		_stop_film()
		return
	film_alpha=smoothstep(0.,140.,t)*(1.-smoothstep(2200.,2400.,t))

func clear() -> void:
	_stop_film()
	event={}
	texture=null
	hide()
	field.hide()
	light.set_shader_parameter("portrait",null)

func start(item: Dictionary) -> void:
	_stop_film()
	event=item
	source=item.source
	target=item.target
	var card: Dictionary=item.get("card",{})
	public_face=not str(item.printing).is_empty()
	texture=UI.art(item.printing) if public_face else null
	public_face=public_face and texture!=null
	if not public_face:
		texture=Slots.BACK
	rarity=card.get("rarity","") if public_face else ""
	title=str(card.get("name","")) if public_face else ""
	ohr=public_face and UI.is_ohr({"uniqueId":item.printing})
	var print_effect: Array=RARITY.get(rarity,[Color("9fb1cf"),0])
	tint=print_effect[0]
	tier=print_effect[1]
	if item.kind=="damage":
		tint=Lane.RED
	elif item.kind=="pay":
		tint=Color("8bfce5")
	elif item.kind=="destroy":
		tint=Color("ff6243") if item.get("cause")=="battle" else Color("b777ff")
	light.set_shader_parameter("portrait",texture)
	light.set_shader_parameter("tint",tint)
	light.set_shader_parameter("speed",.15 if reduced else 1.0)
	# Only the named play owns the spotlight. Even an older server's "first"
	# flag must not start a second showcase as the card reaches its slot.
	field.visible=item.kind=="play"
	if field.visible and ohr and item.printing=="104010124:OHR" and not reduced \
			and item.ms==3000 and item.get("holdMs",2400)==2400 \
			and item.get("silent_before",-1.0)<0 and ResourceLoader.exists(FENGHUA_FILM):
		film.stream=load(FENGHUA_FILM) as VideoStream
		if film.stream and absf(film.get_stream_length()-2.4)>.1:
			_stop_film()
	size_full=fit_art(Vector2(1440,616))
	show()

# Fit inside a changing slot without interpolating the axes independently.
# Keep the original print ratio during approach, hold and landing.
func fit_art(bounds: Vector2) -> Vector2:
	var original:=texture.get_size()
	return original*minf(bounds.x/original.x,bounds.y/original.y)

func sample(ms: float) -> void:
	elapsed=ms
	progress=clampf(ms/float(event.ms),0.0,1.0)
	stable=event.kind=="play" and elapsed>=300 and elapsed<300+float(event.get("holdMs",event.ms-600))
	_sample_film()
	if field.visible:
		var power := smoothstep(0,250,elapsed)*(1.-smoothstep(event.ms-265,event.ms,elapsed))*.87
		light.set_shader_parameter("phase",progress)
		light.set_shader_parameter("power",power)
	queue_redraw()

func _draw() -> void:
	if event.is_empty():
		return
	match event.kind:
		"play": _play()
		"pay","damage": _flip()
		"enter": _land()
		"attack","defend": _combat()
		"destroy": _break()
		_: _travel()

func _arc(a: Vector2,b: Vector2,k: float, amount: float) -> Vector2:
	return a.lerp(b,k)+Vector2.UP*amount*sin(k*PI)*(.15 if reduced else 1.)

func _streak(a: Vector2,b: Vector2,k: float,amount: float) -> void:
	if reduced or k<.01 or k>.99:
		return
	var head := _arc(a,b,k,amount)
	for i in range(1,10):
		var tail:=_arc(a,b,maxf(0.,k-.024*i),amount)
		var u:=(1.-i*.1)*sin(PI*k)
		draw_line(head,tail,Color(tint,.3*u),42*u)
		draw_line(head,tail,Color(tint,.88*u),6*u,true)
		draw_line(head,tail,Color(IVORY,.76*u),2*u,true)
		head=tail

func _star(p: Vector2, radius: float, col: Color) -> void:
	if radius<.5:
		return
	var points := PackedVector2Array()
	for i in 8:
		var v:=Vector2.from_angle(i*PI*.25)*(radius if i%2==0 else radius*.23)
		points.append(p+v*Vector2(.73,1.15))
	draw_colored_polygon(points,col)

func _pulse(point: Vector2, t: float, scale_by:=1.0) -> void:
	if t<=0 or t>=1:
		return
	var life:=sin(PI*sqrt(t))*(.46 if reduced else 1.)
	var radius:=(29.+98.*sqrt(t))*scale_by
	draw_set_transform(point,0,Vector2(1,.53))
	draw_arc(Vector2.ZERO,radius,0,TAU,64,Color(tint,.29*life),13,true)
	draw_arc(Vector2.ZERO,radius+3,0,TAU,64,Color(IVORY,.88*life),2,true)
	draw_arc(Vector2.ZERO,radius-9,0,TAU,64,Color(tint,.8*life),2,true)
	draw_set_transform(Vector2.ZERO)
	if reduced:
		return
	for i in 13:
		var v:=Vector2.from_angle(i*2.40+t*.16)
		var p:=point+v*(53+t*(75+i%4*14))*scale_by
		draw_line(p,p+v*(8+i%4*5),Color(tint,life),2.4,true)
		if i%4==0:
			_star(p,life*11,Color(IVORY,life))

func _border(box: Rect2, rainbow: bool) -> void:
	draw_rect(box.grow(7),Color(tint,.14),false,13,true)
	draw_rect(box.grow(3),Color(tint,.68),false,4,true)
	draw_rect(box.grow(1),Color(IVORY,.98),false,1.6,true)
	if rainbow:
		var pts := [box.position,Vector2(box.end.x,box.position.y),box.end,Vector2(box.position.x,box.end.y),box.position]
		for i in 4:
			for j in 20:
				var p: Vector2=pts[i].lerp(pts[i+1],j*.05)
				var q: Vector2=pts[i].lerp(pts[i+1],(j+1)*.05)
				var hue:=fposmod((i+j*.05)*.25-progress*(.22 if reduced else 1.29),1.)
				var colour:=Color.from_hsv(hue,.87,1.)
				draw_line(p,q,Color(colour,.27),18,true)
				draw_line(p,q,colour,6,true)

func _face(point: Vector2, extent: Vector2, angle: float, opacity := 1.0, back := false, rim := false) -> void:
	if ohr and event.kind in ["play","enter"] and not back:
		extent=fit_art(extent)
	at=point
	draw_set_transform(point,angle)
	var box:=Rect2(-extent*.5,extent)
	if rim:
		_border(box.grow(4),ohr and event.kind=="play")
	draw_texture_rect(Slots.BACK if back else texture,box,false,Color(Color.WHITE,opacity))
	draw_set_transform(Vector2.ZERO)

func _caption(point: Vector2, alpha: float) -> void:
	if alpha<.01 or title.is_empty():
		return
	var points:=34
	while points>19 and UI.bold.get_string_size(title,HORIZONTAL_ALIGNMENT_LEFT,-1,points).x>705:
		points-=1
	var width := maxf(245,UI.bold.get_string_size(title,HORIZONTAL_ALIGNMENT_LEFT,-1,points).x*.5+52)
	var box := PackedVector2Array()
	for p in [Vector2(-width-38,0),Vector2(-width,-44),Vector2(width,-44),Vector2(width+38,0),Vector2(width,44),Vector2(-width,44)]:
		box.append(point+p)
	draw_colored_polygon(box,Color("070914",alpha*.925))
	box.append(box[0])
	draw_polyline(box,Color(tint,alpha),1.8,true)
	for side in [-1,1]:
		var outer:=point+Vector2(side*(width+39),0)
		draw_line(outer,outer+Vector2(side*92,0),Color(tint,alpha*.7),1.6,true)
		draw_line(point+Vector2(side*60,-24),point+Vector2(side*(width-21),-24),Color(tint,alpha*.57),1.0,true)
		_star(outer,16,Color(IVORY,alpha))
	draw_string(UI.crest,point+Vector2(-width,-16),rarity,HORIZONTAL_ALIGNMENT_CENTER,2*width,22,Color(tint,alpha))
	draw_string(UI.bold,point+Vector2(-width,26),title,HORIZONTAL_ALIGNMENT_CENTER,2*width,points,Color(Color.WHITE,alpha))

func _sparks(center: Vector2, k: float) -> void:
	if k<.05 or tier<2:
		return
	var level:=tier*2 if reduced else tier*9
	var time:=progress*(.14 if reduced else 1.)
	for i in level:
		var f:=fmod(i*.617+time*(.54+i%3*.24),1.)
		var sign_x: float=1 if i%2 else -1
		var dx:=size_full.x*.5+23+(i%11)*14+30*sin(i+f*TAU)
		var pos:=center+Vector2(sign_x*dx,417-865*f)
		var color:=Color.from_hsv(fposmod(i*.618+time,1.),.74,1.) if ohr else tint
		var life:=sin(f*PI)*k
		if rarity=="UR" or rarity=="SER":
			var v:=(pos-center).normalized()
			draw_line(pos,pos+v*(11+46*life),Color(color,.8*life),2.3,true)
		elif rarity=="PR" or i%4==0:
			_star(pos,(10+i%7)*life,Color(color,life))
		else:
			draw_circle(pos,1.5+i%3,Color(color,life),true,-1,true)

func _play() -> void:
	var incoming:=1.-pow(1.-clampf(elapsed/300.,0.,1.),3.)
	var outgoing:=smoothstep(event.ms-300,event.ms,elapsed)
	var point:=STAGE
	if incoming<1:
		_streak(source.at,STAGE,incoming,93)
		point=_arc(source.at,STAGE,incoming,93)
	elif outgoing>0:
		_streak(STAGE,target.at,outgoing,87)
		point=_arc(STAGE,target.at,outgoing,87)
	var extent: Vector2=source.size.lerp(size_full,incoming).lerp(target.size,outgoing)
	var angle:=lerp_angle(source.angle,0,incoming)+lerp_angle(0,target.angle,outgoing)
	var weight:=smoothstep(.2,.98,incoming)*(1.-smoothstep(.02,.91,outgoing))
	var frame:=film.get_video_texture() if film_alpha>0.0 else null
	if not frame or film_alpha<1.0:
		_sparks(point,weight)
		_face(point,extent,angle,1.,false,weight>.12)
	if frame:
		at=point
		draw_texture_rect(frame,UI.SCREEN,false,Color(Color.WHITE,film_alpha))
	_caption(Vector2(800,797),weight)

func _flip() -> void:
	var t:=smoothstep(0.,1.,progress)
	var amount:=minf(178.,Vector2(source.at).distance_to(target.at)*.27)
	var point:=_arc(source.at,target.at,t,amount)
	var extent: Vector2=source.size.lerp(target.size,t)*(1.+.45*sin(t*PI))
	var flip:=smoothstep(.09,.57,progress)
	extent.x*=maxf(.02,absf(cos(flip*PI)))
	if event.kind=="damage" and event.get("first",true):
		var strength:=sin(PI*minf(1.,progress*1.9))
		var offset:=732 if int(event.to.owner)==0 else 0
		draw_rect(Rect2(0,offset,1600,168),Color(tint,strength*(.06 if reduced else .17)))
	_streak(source.at,target.at,t,amount)
	_face(point,extent,lerp_angle(source.angle,target.angle,t),1.,flip<.5)
	_pulse(target.at,(progress-.72)/.28,.72)

func _travel() -> void:
	var t:=smoothstep(0.,1.,progress)
	var amount:=minf(91.,Vector2(source.at).distance_to(target.at)*.16)
	_streak(source.at,target.at,t,amount)
	var extent: Vector2=source.size.lerp(target.size,t)*(1.+.2*sin(PI*t))
	var back: bool=event.from.zone=="deck" and progress<.46
	if event.from.zone=="deck" and public_face:
		extent.x*=maxf(.03,absf(cos(PI*smoothstep(.2,.72,progress))))
	_face(_arc(source.at,target.at,t,amount),extent,lerp_angle(source.angle,target.angle,t),1.,back)

func _land() -> void:
	var t:=smoothstep(.0,.8,progress)
	var point:=_arc(source.at,target.at,t,118)
	var extent: Vector2=source.size.lerp(target.size,t)*(1.+.23*sin(PI*t))
	var impact:=maxf(0.,(progress-.8)*5.)
	_streak(source.at,target.at,t,118)
	_pulse(target.at,(progress-.64)/.36,.96)
	_face(point,extent*(1.+(.0 if reduced else .045)*sin(PI*impact)),lerp_angle(source.angle,target.angle,t))

func _combat() -> void:
	var guard: bool=event.kind=="defend"
	tint=Lane.BLUE if guard else Lane.RED
	var t:=smoothstep(0,.72,progress)
	var contact: Vector2=target.at.lerp(source.at,.34) if guard else target.at
	if guard:
		Lane.trail(self,target.at,contact,Lane.RED,.92)
	Lane.trail(self,source.at,contact,tint,1.,t)
	var anchor: Vector2=source.at+Vector2(0,-48 if int(event.from.owner)==0 else 48)
	var r: float=25+(.0 if reduced else 31)*sin(PI*t)
	Lane.emblem(self,anchor,guard,r)
	_pulse(contact,(progress-.53)/.47,.82)

func _break() -> void:
	var battle: bool=event.get("cause")=="battle"
	if not battle and event.get("cause")!="effect":
		_travel()
		return
	var crack:=smoothstep(.19 if battle else .09,.72,progress)
	var out:=smoothstep(.52,1.,progress)
	var origin: Vector2=source.at
	draw_set_transform(origin,source.angle)
	var dim: Vector2=source.size
	# Draw pieces of the real card. A destruction is never inferred merely
	# from entering a graveyard, and an opaque event only cuts the sleeve.
	var columns:=5 if battle else 8
	var rows:=7 if battle else 11
	var section:=dim/Vector2(columns,rows)
	var texel:=texture.get_size()/Vector2(columns,rows)
	for i in columns*rows:
		var cell:=Vector2(i%columns,floorf(i/float(columns)))
		var p:=cell*section-dim*.5
		var f:=fmod(.617*i,1.)
		var v:=Vector2.from_angle(i*2.4)
		var delta:=v*(51.+66.*f)+Vector2.DOWN*58.*crack if battle else Vector2(14.*sin(i),-145.*f)
		p+=delta*crack*(.23 if reduced else 1.)
		var fade:=1.-smoothstep(f*.46,1.,crack)
		var dest:=Rect2(p,section).grow(-crack*2)
		draw_texture_rect_region(texture,dest,Rect2(cell*texel,texel),Color(Color.WHITE,fade))
		if crack>0 and crack<1:
			draw_line(dest.position,dest.end if not battle else dest.position+Vector2(0,section.y),Color(tint,.74*sin(PI*crack)),2,true)
	draw_set_transform(Vector2.ZERO)
	if battle:
		var impact:=smoothstep(.05,.22,progress)
		var v:=Vector2(104,-118)
		var a:=origin-v
		var b:=origin+v
		var tail:=a.lerp(b,smoothstep(.22,.43,progress))
		var head:=a.lerp(b,impact)
		draw_line(tail,head,Color(tint,.32),22,true)
		draw_line(tail,head,IVORY,5,true)
	else:
		draw_arc(origin,129.-107.*crack,0.,TAU,64,Color(tint,.85*(1.-crack)),3,true)
		for i in (14 if reduced else 44):
			var p:=origin+Vector2.from_angle(i*2.40+progress*2.)*(i%7*12+38)*(1.-crack)
			_star(p,6.,Color(tint,1.-crack))
	if out>0:
		_streak(origin,target.at,out,64)
		_face(_arc(origin,target.at,out,64),target.size*(.1+.9*out),target.angle,smoothstep(.0,.29,out))
