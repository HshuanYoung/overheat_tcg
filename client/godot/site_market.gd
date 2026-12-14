extends Node
const UI := preload("res://duel_theme.gd")
const Front := preload("res://site_front.gd")
const Offers := preload("res://pack_offers.gd")
const Stage := preload("res://pack_stage.gd")
const Receipt := preload("res://pack_receipt.gd")
const AREA := Rect2(0,0,1600,740)
const POSTS_PER_PAGE := 6
const CARDS_PER_PAGE := 8
signal inspect(card: Dictionary)
var offers: Offers
var stage: Stage
var generation := 0
var _balance_version := 0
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
	generation += 1
	_balance_version += 1
	offers = null
	stage = null
	pack_type = "basic"
	index = 0
	pending = {}
	packs = []
	posts = []
	results = []
	selected = {}
	search = ""
	busy = false

func store(kind := "basic") -> void:
	if busy or not net.authenticated:
		return
	pack_type = kind if not pending else pending.packType
	front.lobby("store")
	packs = []
	stage = null
	index = 0
	offers = Offers.new()
	UI.place(front.panel,offers,AREA)
	offers.present(front.profile,pending)
	offers.purchase.connect(_purchase)

func refresh_balance() -> void:
	if busy or packs or not net.authenticated or not is_instance_valid(offers):
		return
	_balance_version+=1
	var ticket := _balance_version
	var view := offers
	var profile: Dictionary = await net.api("/api/user/profile")
	if ticket!=_balance_version or not is_instance_valid(view) or offers!=view or front.active!="store" or profile.has("error"):
		return
	for key in ["coins","cardCrystals","totalPacks","packsSinceSR","packsSinceUR"]:
		if profile.has(key):
			front.profile[key]=profile[key]
	view.update_balance(front.profile)

func _purchase(kind: String, count: int) -> void:
	if busy or packs or (pending and pending.packType!=kind):
		return
	pack_type = kind
	await _buy(count)

func _buy(count: int) -> void:
	if busy or packs or not net.authenticated or front.active!="store":
		return
	if not pending:
		pending = {"packType":pack_type,"count":count,"requestId":Crypto.new().generate_random_bytes(16).hex_encode()}
	_balance_version+=1
	var ticket := generation
	busy = true
	offers.lock()
	front.notice.text = "正在开包…"
	var result: Dictionary = await net.api("/api/store/buy-pack",pending)
	if ticket!=generation:
		return
	busy = false
	if not net.authenticated:
		return
	if not Receipt.valid(result,pending,cards):
		# Only a definitive rejection releases the order number. An incomplete
		# receipt may represent a committed purchase whose response was lost.
		if int(result.get("statusCode",0)) in [400,403,404,409,422]:
			pending = {}
		store(pack_type)
		front.notice.text = result.get("error","开包结果未确认，请重试原订单。")
		return
	pending = {}
	packs = result.packs
	for field in ["coins","cardCrystals","totalPacks","packsSinceSR","packsSinceUR"]:
		var source: String = {"coins":"newCoins","cardCrystals":"newCardCrystals"}.get(field,field)
		if result.has(source):
			front.profile[field] = result[source]
	front.notice.text = ""
	offers.hide()
	offers.queue_free()
	offers = null
	stage = Stage.new()
	UI.place(front.panel,stage,AREA)
	stage.inspect.connect(inspect.emit)
	stage.page_changed.connect(func(n: int): index=n)
	stage.closed.connect(store.bind(pack_type))
	stage.start(packs,cards)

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
	var field := Front.field(p,Rect2(76,28,1196,65),"搜索套牌、标签或作者")
	field.text = search
	field.text_submitted.connect(_filter)
	Front.button(p,"search","搜索",Rect2(1294,28,228,65),func(): _filter(field.text),true)
	if not results:
		UI.text(p,"暂无符合条件的套牌",Rect2(40,218,1520,280),26,UI.PALE,false,true)
	for i in mini(POSTS_PER_PAGE,results.size()-n*POSTS_PER_PAGE):
		var post: Dictionary = results[n*POSTS_PER_PAGE+i]
		var box := Rect2(76+i%2*735,125+floori(i/2.0)*163,710,142)
		var tile := Front.button(p,"post_%d"%i,"",box,_preview.bind(post,0))
		Front.icon(tile,"square",Rect2(26,41,54,54),Color("56d9c5"))
		UI.text(tile,post.name,Rect2(106,17,520,54),27,UI.ICE,true)
		UI.text(tile,post.authorName+"   ·   "+str(post.description).replace("\n"," "),Rect2(106,71,539,50),20,UI.PALE)
		Front.icon(tile,"right",Rect2(650,52,36,36),UI.PALE)
	_pages(p,n,results.size(),POSTS_PER_PAGE,_list)

func _pages(p: Control,n: int,total: int,limit: int,fn: Callable) -> void:
	Front.button(p,"prev","上一页",Rect2(416,638,200,66),fn.bind(n-1)).disabled=n==0
	UI.text(p,"%d / %d"%[n+1,maxi(1,ceili(float(total)/limit))],Rect2(645,638,310,66),22,UI.PALE,false,true)
	Front.button(p,"next","下一页",Rect2(984,638,200,66),fn.bind(n+1)).disabled=(n+1)*limit>=total

func _preview(post: Dictionary,n: int) -> void:
	selected = post
	front.lobby("square")
	var p := front.panel
	UI.text(p,post.name,Rect2(76,28,1095,64),30,UI.ICE,true)
	Front.button(p,"copy","复制到我的卡组",Rect2(1190,28,332,67),_copy.bind(post.id),true)
	var groups := {}
	for entry in post.cards:
		var key: String = str(entry.get("id","")) if entry is Dictionary else str(entry)
		if not cards.has(key) and key.length()==9:
			for ref in cards:
				if ref.begins_with(key+":") and not ref.contains(":OHR") and not ref.ends_with(":adjusted"):
					key=ref
					break
		groups[key]=groups.get(key,0)+1
	for i in mini(CARDS_PER_PAGE,groups.size()-n*CARDS_PER_PAGE):
		var key: String = groups.keys()[n*CARDS_PER_PAGE+i]
		if not cards.has(key):
			continue
		var card: Dictionary = cards[key]
		var tile := Front.button(p,"card_%d"%i,"",Rect2(62+185*i,153,177,405),inspect.emit.bind(card))
		UI.picture(tile,UI.face(card),Rect2(4,5,169,240))
		UI.text(tile,card.name,Rect2(5,248,167,90),20,UI.ICE,true,true)
		UI.text(tile,"%s  × %d"%[card.rarity,groups[key]],Rect2(4,342,169,39),22,UI.GOLD,true,true)
	_pages(p,n,groups.size(),CARDS_PER_PAGE,func(num):_preview(post,num))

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
