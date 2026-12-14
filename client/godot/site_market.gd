extends Node
const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
signal inspect(card: Dictionary)
var net: Node
var front: Front
var cards := {}
var pending := {}
var packs := []
var posts := []
var results := []
var search := ""
var selected := {}
var page := 0
var index := 0
var busy := false
var pack_type := "basic"

func setup(session: Node, screen: Front, catalog: Dictionary) -> void:
	net = session
	front = screen
	cards = catalog

func reset() -> void:
	pending = {}
	packs = []
	posts = []
	results = []
	selected = {}
	search = ""
	busy = false

func store(kind := "basic") -> void:
	if busy:
		return
	pack_type = kind if not pending else pending.packType
	front.lobby("store")
	packs = []
	var p := front.panel
	var basic := pack_type=="basic"
	var price := 10 if basic else 20
	UI.picture(p,load("res://art/site/"+pack_type+".jpg"),Rect2(56,135,322,454))
	for i in 2:
		UI.button(p,["基础卡包","奖品卡包"][i],Rect2(426+i*240,141,224,65),store.bind(["basic","prize"][i]),UI.GOLD if (i==0)==basic else Color.TRANSPARENT).disabled = not pending.is_empty()
	var tip := "每包 5 张，另有 0.1% 概率额外获得 1 张 OHR。" if front.profile.get("ohrDropsEnabled",true) else "每包 5 张。额外 OHR 掉落暂未开启。"
	UI.text(p,tip if basic else "奖品卡包不含额外 OHR。",Rect2(431,229,442,86),23,UI.PALE)
	if pending:
		UI.text(p,"上次开包结果尚未确认。",Rect2(432,341,400,64),22,UI.RED)
		UI.button(p,"重新查询并完成开包",Rect2(425,425,457,73),_buy.bind(pending.count),UI.GOLD)
		return
	for i in 3:
		var count: int = [1,10,50][i]
		UI.button(p,"开启 %d 包       %d 金币"%[count,price*count],Rect2(426,337+88*i,462,73),_buy.bind(count),UI.GOLD if i==0 else Color.TRANSPARENT,25)

func _buy(count: int) -> void:
	if busy:
		return
	if not pending:
		pending = {"packType":pack_type,"count":count,"requestId":Crypto.new().generate_random_bytes(16).hex_encode()}
	busy = true
	front.notice.text = "正在开包…"
	var result: Dictionary = await net.api("/api/store/buy-pack",pending)
	busy = false
	if not net.authenticated:
		return
	if result.get("packs") is Array and result.packs.size()==count:
		pending = {}
		packs = result.packs
		front.profile.coins = result.get("newCoins",front.profile.coins)
		_show_pack(0)
	else:
		if int(result.get("statusCode",0)) in [400,403,409,422]:
			pending = {}
		store(pack_type)
		front.notice.text = result.get("error","开包未确认，请重试。")

func _show_pack(n: int) -> void:
	index = n
	front.lobby("store")
	var p := front.panel
	var group: Array = packs[n]
	var total := 0
	for pack in packs:
		total += pack.size()
	UI.text(p,"第 %d / %d 包      共 %d 张"%[n+1,packs.size(),total],Rect2(41,116,627,65),27,UI.GOLD,true)
	if group.size()>5:
		UI.text(p,"额外获得 OHR",Rect2(624,116,270,65),26,UI.GOLD,true,true)
	var width := 865.0/group.size()
	for i in group.size():
		var item: Dictionary = group[i]
		var ref := str(item.get("uniqueId",str(item.id)+":"+str(item.rarity)))
		if not cards.has(ref):
			continue
		var card: Dictionary = cards[ref]
		var tile := UI.button(p,"",Rect2(39+i*width,200,width-8,310),inspect.emit.bind(card))
		UI.picture(tile,UI.face(card),Rect2(4,4,width-16,211))
		UI.text(tile,card.name,Rect2(4,214,width-16,57),18,UI.ICE,true,true)
		UI.text(tile,card.rarity,Rect2(4,269,width-16,36),21,UI.GOLD,true,true)
	UI.button(p,"上一包",Rect2(40,548,227,65),_show_pack.bind(n-1)).disabled=n==0
	UI.button(p,"继续选购",Rect2(291,548,353,65),store.bind(pack_type),UI.GOLD)
	UI.button(p,"下一包",Rect2(665,548,227,65),_show_pack.bind(n+1)).disabled=n+1==packs.size()

func square() -> void:
	if busy:
		return
	selected = {}
	front.lobby("square")
	front.notice.text = "正在读取套牌…"
	var response: Dictionary = await net.api("/api/deck-square")
	if not net.authenticated or front.active!="square":
		return
	if response.has("error"):
		front.notice.text = response.error
		return
	posts = response.get("posts",[])
	_filter(search)

func _filter(query: String) -> void:
	search = query.strip_edges()
	results = posts.filter(func(x):return (x.name+" "+x.authorName+" "+x.description+" "+str(x.tags)).containsn(search))
	_list(0)

func _list(n: int) -> void:
	selected = {}
	page = n
	front.lobby("square")
	var p := front.panel
	var field := Front.field(p,Rect2(39,121,659,61),"搜索套牌、标签或作者")
	field.text = search
	field.text_submitted.connect(_filter)
	UI.button(p,"搜索",Rect2(720,121,170,61),func(): _filter(field.text),UI.GOLD)
	if not results:
		UI.text(p,"暂无符合条件的套牌",Rect2(40,218,850,280),26,UI.PALE,false,true)
	for i in mini(4,results.size()-n*4):
		var post: Dictionary = results[n*4+i]
		var tile := UI.button(p,"",Rect2(39,204+i*86,851,76),_preview.bind(post,0))
		UI.text(tile,post.name,Rect2(18,3,550,40),23,UI.ICE,true)
		UI.text(tile,post.authorName+"   ·   "+str(post.description).replace("\n"," "),Rect2(18,40,704,31),18,UI.PALE)
		UI.text(tile,"查看  ›",Rect2(714,6,125,62),21,UI.GOLD,true,true)
	_pages(p,n,results.size(),4,_list)

func _pages(p: Control,n: int,total: int,limit: int,fn: Callable) -> void:
	UI.button(p,"上一页",Rect2(40,564,187,62),fn.bind(n-1)).disabled=n==0
	UI.text(p,"%d / %d"%[n+1,maxi(1,ceili(float(total)/limit))],Rect2(262,564,411,62),22,UI.PALE,false,true)
	UI.button(p,"下一页",Rect2(703,564,187,62),fn.bind(n+1)).disabled=(n+1)*limit>=total

func _preview(post: Dictionary,n: int) -> void:
	selected = post
	front.lobby("square")
	var p := front.panel
	UI.text(p,post.name,Rect2(38,119,504,67),25,UI.ICE,true)
	UI.button(p,"复制到我的卡组",Rect2(588,119,303,67),_copy.bind(post.id),UI.GOLD)
	var groups := {}
	for entry in post.cards:
		var key: String = str(entry.get("id","")) if entry is Dictionary else str(entry)
		if not cards.has(key) and key.length()==9:
			for ref in cards:
				if ref.begins_with(key+":") and not ref.contains(":OHR") and not ref.ends_with(":adjusted"):
					key=ref
					break
		groups[key]=groups.get(key,0)+1
	for i in mini(6,groups.size()-n*6):
		var key: String = groups.keys()[n*6+i]
		if not cards.has(key):
			continue
		var card: Dictionary = cards[key]
		var tile := UI.button(p,"",Rect2(39+143*i,208,136,308),inspect.emit.bind(card))
		UI.picture(tile,UI.face(card),Rect2(4,5,128,198))
		UI.text(tile,card.name,Rect2(4,204,128,58),18,UI.ICE,true,true)
		UI.text(tile,"%s  × %d"%[card.rarity,groups[key]],Rect2(4,263,128,40),20,UI.GOLD,true,true)
	_pages(p,n,groups.size(),6,func(num):_preview(post,num))

func _copy(id: String) -> void:
	if busy:
		return
	busy = true
	var response: Dictionary = await net.api("/api/deck-square/"+id.uri_encode()+"/copy",{})
	busy = false
	if net.authenticated:
		front.notice.text = response.get("error","已复制到「我的收藏」中的我的卡组。")

func back() -> bool:
	if busy:
		return true
	if front.active=="square" and selected:
		_list(page)
		return true
	if front.active=="store" and packs:
		store(pack_type)
		return true
	return false
