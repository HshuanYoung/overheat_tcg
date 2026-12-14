extends Control

# Draw the foil, the turning plane and its light in a single local coordinate
# system. No scene-wide post-processing or per-particle nodes on mobile.
const UI := preload("res://duel_theme.gd")
const Receipt := preload("res://pack_receipt.gd")
const BACK := UI.CLASSIC
const PAPER := Color("fff5d9")
const AURA := Color("ffb856")
const NIGHT := Color("0b0c11")
const CARD_RATIO := 440.0 / 614.0
const SPECTRUM := [Color("ff697e"),Color("ffc658"),Color("fff89d"),Color("81ffcd"),Color("6ed9ff"),Color("b9a2ff"),Color("ff8be6")]
static var halo: GradientTexture2D

func _ready() -> void:
	texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	mouse_filter = MOUSE_FILTER_IGNORE
	if not halo:
		halo = GradientTexture2D.new()
		halo.width = 256
		halo.height = 256
		halo.fill = GradientTexture2D.FILL_RADIAL
		halo.fill_from = Vector2(.5,.5)
		halo.fill_to = Vector2(1,.5)
		halo.gradient = Gradient.new()
		halo.gradient.offsets = PackedFloat32Array([0,.18,.52,1])
		halo.gradient.colors = PackedColorArray([Color.WHITE,Color(Color.WHITE,.72),Color(Color.WHITE,.19),Color(Color.WHITE,0)])

func glow(point: Vector2, diameter: Vector2, tint: Color, intensity: float) -> void:
	if intensity > 0:
		draw_texture_rect(halo,Rect2(point-diameter*.5,diameter),false,Color(tint,intensity))

func star(point: Vector2, radius: float, tint: Color) -> void:
	if radius < 2.0:
		return
	var v := Vector2(0,radius)
	var h := Vector2(radius*.68,0)
	var mid := Vector2(radius*.105,radius*.12)
	draw_colored_polygon(PackedVector2Array([point-v,point+Vector2(mid.x,-mid.y),point+h,point+mid,
		point+v,point+Vector2(-mid.x,mid.y),point-h,point-mid]),tint)

func caption(words: String, point: Vector2, width: float, points: int, tint: Color, font: Font, align := HORIZONTAL_ALIGNMENT_CENTER) -> void:
	while points > 14 and font.get_string_size(words,HORIZONTAL_ALIGNMENT_LEFT,-1,points).x > width:
		points -= 1
	draw_string(font,point-Vector2(width*.5,0),words,align,width,points,tint)

func field(clock: float, tint: Color) -> void:
	draw_rect(Rect2(Vector2.ZERO,size),NIGHT)
	glow(size*Vector2(.5,.56),Vector2(2130,1010),tint,.18)
	glow(size*Vector2(.5,1),Vector2(1250,230),tint,.12)
	for i in 64:
		var phase := i * 1.361 + clock * .49
		var point := Vector2(fposmod(827.0*i+sin(phase)*9,size.x),fposmod(137.0*i-clock*(8+i%14),size.y))
		draw_circle(point,1.0 + i%3*.48,Color(tint,.21 + .17 * cos(phase)),true,-1,true)

func orbit(point: Vector2, radius: float, tint: Color, clock: float, opacity: float, ornate: bool) -> void:
	draw_arc(point,radius*.87,0,TAU,96,Color(tint,.38*opacity),1.6,true)
	for i in 12:
		var angle := i*TAU/12.0 + clock*.31
		var outside := angle + .026
		draw_arc(point,radius,outside,angle+TAU/12.0-.026,12,Color(tint,.57*opacity),1.5,true)
		var axis := Vector2.from_angle(angle)
		var tip := point+axis*radius
		if i%3 == 0:
			star(tip,9.0*radius/160,Color(PAPER,opacity))
		else:
			draw_circle(tip,2.3,Color(tint,.85*opacity))
		if ornate:
			var dir := Vector2.from_angle(i*TAU/12.0 - clock*.22)
			draw_line(point+dir*radius*.85,point+dir.rotated(PI/3)*radius*.85,Color(tint,opacity*.48),1.3,true)
			for tick in 6:
				var ray := dir.rotated(tick*TAU/72.0)
				draw_line(point+ray*radius*.90,point+ray*radius*(.97 if tick==0 else .93),Color(tint,.56*opacity),1.2,true)

func flare(point: Vector2, extent: Vector2, rank: int, tint: Color, clock: float, age: float, strength: float) -> void:
	var radius := extent.y*.59
	var rainbow := rank == 7
	glow(point,extent*2.1,tint,.58*strength)
	var pulse := 1.0-smoothstep(.02,.65,age)
	glow(point,Vector2(radius*5,radius*.42),PAPER,pulse*.98)
	if rank >= 4:
		orbit(point,radius*(.95+.18*pulse),tint,clock,strength,rank>=5)
	if rank >= 6:
		orbit(point,radius*1.15,tint,-clock*.69,.57*strength,false)
	for i in (8+rank*4):
		var dir := Vector2.from_angle(i*2.4 + clock*.13)
		var hue: Color = SPECTRUM[i%SPECTRUM.size()] if rainbow else tint
		var t := fposmod(i*.397+clock*(.31+.02*(i%7)),1.0)
		var cut := dir.orthogonal() * (3+i%7)
		var inner := point+dir*radius*.26
		var outer := point+dir*radius*(1.1+t*.55+pulse*.48)
		var alpha := strength * sin(t*PI)
		if rank>=5:
			draw_polygon(PackedVector2Array([inner-cut,outer,inner+cut]),
				PackedColorArray([Color(hue,.5*alpha),Color(hue,0),Color(hue,.14*alpha)]))
		var mote := point+dir*radius*(.72+.73*t)
		if i%3:
			draw_line(mote,mote+dir*(4+15*pulse),Color(hue,.86*alpha),2.0,true)
		else:
			star(mote,(6+i%8)*(.75+pulse),Color(hue,alpha))
			glow(mote,Vector2.ONE*33,hue,.6*alpha)

# Perspective projection of a card rotating around its vertical axis. Split
# the print into thin strips so the illustration follows the turn at the edges.
func plane(tex: Texture2D, extent: Vector2, phase: float, tint: Color, alpha: float) -> void:
	var half := extent*.5
	var turn := phase*PI
	var foreshorten := maxf(.008,absf(cos(turn)))
	var depth := sin(turn)*.17*(-1.0 if phase<.5 else 1.0)
	var image := BACK if phase<.5 or not tex else tex
	if absf(depth)<.002:
		var box := Rect2(-half,extent)
		draw_rect(box.grow(5),Color("09090c",alpha))
		draw_rect(box.grow(3),Color(tint,alpha))
		draw_texture_rect(image,box,false,Color(Color.WHITE,alpha))
		return
	var prior := Vector2.ZERO
	for i in 15:
		var u := i/14.0
		var x := 2.0*u-1.0
		var corner := Vector2(x*half.x*foreshorten,half.y)/(1.0+x*depth)
		if i>0:
			var uv := u-1.0/14.0
			var upper := Vector2(1,-1)
			draw_polygon(PackedVector2Array([prior*upper,corner*upper,corner,prior]),
				PackedColorArray([Color(Color.WHITE,alpha)]),PackedVector2Array([Vector2(uv,0),Vector2(u,0),Vector2(u,1),Vector2(uv,1)]),image)
		if i==0 or i==14:
			draw_line(corner*Vector2(1,-1),corner,Color(tint,alpha),3,true)
		prior = corner

func card_light(entry: Dictionary, point: Vector2, height: float, age: float, clock: float, alpha := 1.0, large := false) -> void:
	var extent := Vector2(CARD_RATIO*height,height)
	glow(point+Vector2(0,10),extent*1.64,Color.BLACK,.96*alpha)
	if age<0:
		return
	var rank: int = Receipt.LEVELS[entry.rarity][1]
	var tint: Color = Receipt.LEVELS[entry.rarity][0]
	var power := 1.0-smoothstep(.1,.85,age)
	if large or power>0:
		flare(point,extent,rank,tint,clock,age,alpha*(power+(1-power)*(.84 if large else .29)))
	elif rank>=4:
		glow(point,extent*2.1,tint,.2*alpha)
		draw_arc(point,height*.56,0,TAU,80,Color(tint,.19*alpha),1.5,true)
	if rank>=4:
		for side in [-1,1]:
			glow(point+Vector2(extent.x*.49*side,0),extent*Vector2(.43,1.39),tint,.78*alpha)

func print_card(entry: Dictionary, point: Vector2, height: float, phase: float, age: float, clock: float, alpha := 1.0, tilt := 0.0) -> void:
	var extent := Vector2(CARD_RATIO*height,height)
	var rank: int = Receipt.LEVELS[entry.rarity][1]
	var tint: Color = Receipt.LEVELS[entry.rarity][0] if phase>=.5 else Color("994426")
	draw_set_transform(point,tilt)
	plane(entry.texture,extent,phase,tint,alpha)
	if age>=0 and phase>=.999:
		if rank == 7:
			var corners := PackedVector2Array([Vector2(-1,-1),Vector2(1,-1),Vector2(1,1),Vector2(-1,1)])
			for side in 4:
				var from := extent*.5*corners[side]
				var edge := extent*.5*corners[(side+1)%4]-from
				for part in 12:
					var shade := Color.from_hsv(fposmod(.13*clock+(side*12+part)/48.0,1.0),.52,1.0,alpha)
					draw_line(from+edge*(part/12.0),from+edge*((part+1)/12.0),shade,5.0,true)
		if rank>=4:
			var orbit_time := fposmod(clock*.33,1.0)
			var corner := Vector2(extent.x*(orbit_time-.5),-height*.5)
			star(corner,11,Color(PAPER,alpha))
			glow(corner,Vector2(130,36),PAPER,.75*alpha)
			star(-corner,10,Color(PAPER,alpha))
		if age<.58:
			var shine := 1.0-smoothstep(.18,.42,age)
			draw_rect(Rect2(-extent*.5,extent),Color(PAPER,shine*.38*alpha))
	draw_set_transform(Vector2.ZERO)
