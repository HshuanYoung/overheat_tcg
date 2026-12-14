extends "res://pack_light.gd"

const Front := preload("res://site_front.gd")
const PRINTS := [preload("res://art/site/basic.jpg"), preload("res://art/site/prize.jpg")]
const TINT := [Color("ffc264"),Color("ff99b2")]
const NAMES := ["基础卡包","奖品卡包"]
const QUANTITIES := [1,10,50]
signal purchase(kind: String, count: int)

var counts := [1,1]
var buy_buttons: Array[Button] = []
var selectors := [[],[]]
var clock := 0.0
var locked := false
var _coins: Label
var _pity: Label

func present(profile: Dictionary, order: Dictionary) -> void:
	Front.icon(self,"coin",Rect2(76,33,34,34),UI.GOLD)
	UI.text(self,"持有金币",Rect2(123,22,126,56),25,UI.PALE,true)
	_coins=UI.text(self,"",Rect2(261,21,320,56),32,UI.GOLD,true)
	for i in 2:
		var left := 68+i*748
		UI.text(self,NAMES[i],Rect2(left+336,173,334,72),40,Color.WHITE,true)
		var details := "每包 5 张，至少 1 张 R 或以上" if i==0 else "每包 1 张，必得 PR 奖品卡"
		UI.text(self,details,Rect2(left+337,253,370,52),22,UI.ICE)
		var drops := "额外获得 OHR 的概率为 0.1%" if profile.get("ohrDropsEnabled",true) else "OHR 额外掉落暂未开启"
		UI.text(self,drops if i==0 else "不含额外 OHR",Rect2(left+337,304,360,42),21,TINT[i])
		for j in 3:
			var control := UI.button(self,"%d 包"%QUANTITIES[j],Rect2(left+336+j*115,400,104,65),_choose.bind(i,QUANTITIES[j]),Color.TRANSPARENT,23)
			control.name = "count_%d_%d"%[i,QUANTITIES[j]]
			selectors[i].append(control)
		var buy := UI.button(self,"",Rect2(left+336,488,334,81),_buy.bind(i),TINT[i],26)
		buy.name = "buy_%d"%i
		buy_buttons.append(buy)
		_choose(i,1)
	if order:
		var offer := 0 if order.packType == "basic" else 1
		_choose(offer,order.count)
		lock()
		buy_buttons[offer].text = "重试原订单  ·  %d 包"%order.count
		buy_buttons[offer].disabled = false
		locked = false
		UI.text(self,"上次购买尚未确认，重试原订单不会重复扣款。",Rect2(545,19,980,60),23,UI.GOLD,true,true)
	else:
		_pity=UI.text(self,"",Rect2(62,660,1476,54),22,Color("d6c7b6"),false,true)
	update_balance(profile)

func update_balance(profile: Dictionary) -> void:
	_coins.text=str(int(profile.get("coins",0)))
	if _pity:
		var sr := maxi(0,10-int(profile.get("packsSinceSR",0)))
		var ur := maxi(0,50-int(profile.get("packsSinceUR",0)))
		_pity.text="基础包保底     SR  剩余 %d 包       UR / SER  剩余 %d 包"%[sr,ur]

func _choose(i: int, count: int) -> void:
	counts[i] = count
	buy_buttons[i].text = "开启 %d 包  ·  %d 金币"%[count,count*(10 if i==0 else 20)]
	for j in 3:
		var b: Button = selectors[i][j]
		var selected: bool = count == QUANTITIES[j]
		var tint: Color = TINT[i]
		for state in ["normal","hover","pressed"]:
			var fill := Color(tint,.20 if selected else .045)
			if state != "normal":
				fill.a += .11
			b.add_theme_stylebox_override(state,UI.style(fill,tint if selected else Color("ffffff30"),10,2 if selected else 1))
		b.add_theme_color_override("font_color",tint if selected else UI.ICE)

func lock() -> void:
	locked = true
	for i in 2:
		buy_buttons[i].disabled = true
		for b in selectors[i]:
			b.disabled = true

func _buy(i: int) -> void:
	if locked:
		return
	lock()
	buy_buttons[i].text = "正在开包…"
	purchase.emit("basic" if i==0 else "prize",counts[i])

func _process(delta: float) -> void:
	clock += delta
	queue_redraw()

func _draw() -> void:
	field(clock,Color("873b40"))
	for i in 2:
		var left := 68+i*748
		var tint: Color = TINT[i]
		var box := Rect2(left,105,716,527)
		draw_style_box(UI.style(Color("191920"),Color(tint,.45),24),box)
		var center := Vector2(left+169,368)
		glow(center,Vector2(625,612),tint,.21)
		glow(center+Vector2(0,185),Vector2(330,55),Color.BLACK,.95)
		orbit(center,146,tint,clock*.32,.48,true)
		draw_line(Vector2(left+338,374),Vector2(left+670,374),Color(tint,.26),1.5)
		# The original square pack art is printed on a foil pouch.
		draw_set_transform(center+Vector2(0,6*sin(clock*1.5+i)),-.09)
		draw_rect(Rect2(-108,-148,223,311),Color("09090d91"))
		var foil := tint.darkened(.68)
		draw_rect(Rect2(-112,-155,224,310),foil)
		draw_texture_rect(PRINTS[i],Rect2(-110,-110,220,220),false)
		for side in [-1,1]:
			var y: int = 139*side
			draw_line(Vector2(-111,y),Vector2(111,y),tint,27)
			for j in 43:
				var x := -107+j*5
				draw_line(Vector2(x,y-13),Vector2(x,y+13),Color(foil,.59),2.5)
			draw_line(Vector2(-112,114*side),Vector2(112,114*side),Color(tint,.72),1.7)
		draw_rect(Rect2(-112,-155,224,310),tint,false,2)
		var shine := 93*sin(clock*1.8+.5*i)
		draw_line(Vector2(shine-18,-155),Vector2(shine+18,-155),PAPER,2.0)
		glow(Vector2(shine,-155),Vector2(110,22),PAPER,.88)
		draw_set_transform(Vector2.ZERO)
		for j in 7:
			var phase := clock*.47+j*TAU/7
			star(center+Vector2(129*cos(phase),188*sin(phase)),4.0+3.7*sin(phase*6),Color(tint,.88))
