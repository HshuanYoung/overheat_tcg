extends RefCounted

# The Web editor's v1 .sbx format. Fixed zones retain holes; compact zones
# retain their exact ordering (including duplicate copies of one printing).
const ZONES := {"hand":"手牌", "unitZone":"单位区", "itemZone":"道具区", "deck":"牌库",
	"erosionFront":"正面侵蚀", "erosionBack":"背面侵蚀", "grave":"墓地", "exile":"放逐区"}
const LIMIT := {"hand":100,"deck":200,"unitZone":6,"itemZone":60,"erosionFront":10,"erosionBack":10,"grave":200,"exile":200}
const SLOTS := ["unitZone","erosionFront","erosionBack"]
const PHASES := {"START":"开始阶段","DRAW":"抽牌阶段","EROSION":"侵蚀阶段","MAIN":"主要阶段",
	"DECLARE_END":"结束宣言","DISCARD":"手牌调整","END":"结束阶段"}
const SIDES := {"player":"我方", "opponent":"对手"}
const DISPLAY := ["FRONT_UPRIGHT","FRONT_HORIZONTAL","FRONT_FACEDOWN","BACK_UPRIGHT"]
var cards: Dictionary
var original := {}
var error := ""

func load_catalog(catalog: Dictionary) -> void:
	cards = catalog
	original.clear()
	for key in cards:
		var ref := str(key)
		if ref.ends_with(":adjusted") or ref.get_slice(":",1)=="OHR":
			continue
		var base := ref.get_slice(":",0)
		if not original.has(base) or ref.get_slice(":",1)!="PR":
			original[base] = ref

static func now() -> int:
	return int(Time.get_unix_time_from_system()*1000)

static func empty() -> Dictionary:
	var data := {"version":1,"name":"新局面","createdAt":now(),"updatedAt":now(),"turnCount":1,
		"phase":"MAIN","turnTimerLimit":300,"currentTurn":"player","players":{}}
	for side in SIDES:
		var player := {"displayName":SIDES[side]}
		for zone in ZONES:
			player[zone]=[]
			if zone in SLOTS:
				player[zone].resize(LIMIT[zone])
		data.players[side] = player
	return data

static func entry(ref: String, zone: String) -> Dictionary:
	return {"cardRef":ref,"displayState":"BACK_UPRIGHT" if zone in ["deck","erosionBack"] else "FRONT_UPRIGHT","isExhausted":false}

func _invalid(msg: String) -> Dictionary:
	error = msg
	return {}

func parse(input: Variant) -> Dictionary:
	error = ""
	if not input is Dictionary or not input.get("players") is Dictionary or input.get("version",1) != 1:
		return _invalid("无法识别沙盒文件，请使用网页或客户端导出的 .sbx。")
	var data := empty()
	if input.get("name") is String:
		data.name = input.name.strip_edges().left(80)
	for key in ["createdAt","updatedAt","turnCount","turnTimerLimit"]:
		if input.has(key):
			if typeof(input[key]) not in [TYPE_INT,TYPE_FLOAT]:
				return _invalid("沙盒中的数字格式无效。")
			data[key] = int(input[key])
	data.turnCount = clampi(data.turnCount,1,999)
	data.turnTimerLimit = clampi(data.turnTimerLimit,180,999)
	data.phase = input.get("phase","MAIN")
	data.currentTurn = input.get("currentTurn","player")
	if not PHASES.has(data.phase) or not SIDES.has(data.currentTurn):
		return _invalid("无法识别回合或阶段。")
	for side in SIDES:
		var source = input.players.get(side)
		if not source is Dictionary:
			return _invalid("缺少%s的局面。" % SIDES[side])
		var player: Dictionary = data.players[side]
		if source.get("displayName") is String:
			player.displayName = source.displayName.left(40)
		for zone in ZONES:
			var entries = source.get(zone,[])
			if not entries is Array or entries.size()>LIMIT[zone]:
				return _invalid("%s%s数量或格式不正确。"%[SIDES[side],ZONES[zone]])
			for i in entries.size():
				var raw = entries[i]
				if raw == null:
					continue
				if raw is String:
					raw = {"cardRef":raw}
				if not raw is Dictionary:
					return _invalid("无法读取%s的第 %d 张卡。"%[ZONES[zone],i+1])
				var ref := str(raw.get("cardRef",raw.get("uniqueId",raw.get("id",""))))
				if not ":" in ref:
					ref = original.get(ref,ref)
				if not cards.has(ref):
					return _invalid("卡库中没有版本 %s，请检查文件。"%ref.left(48))
				var entry_data := entry(ref,zone)
				if raw.get("displayState") in DISPLAY:
					entry_data.displayState = raw.displayState
				entry_data.isExhausted = raw.get("isExhausted",false) == true
				if zone in SLOTS:
					player[zone][i] = entry_data
				else:
					player[zone].append(entry_data)
	return data
