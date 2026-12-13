extends RefCounted

# Only the designated friend-room host touches the full session. Neither a
# raw actor view nor either player's deck is ever exposed to the board.
var engine: Object

func _run(request: Dictionary) -> Dictionary:
	var json: String = engine.dispatch(JSON.stringify(request, "", false, true))
	var view: Variant = JSON.parse_string(json) if json else null
	if view is Dictionary:
		return view
	return {"error":"客户端无法处理这一步"}

func _reject(job: Dictionary, message: String) -> String:
	return JSON.stringify({"op":"reject", "room":job.room, "base":int(job.get("action",{}).get("revision",0)), "message":message})

func resolve(job: Dictionary, show_hands: bool) -> String:
	# Serial worker. Reconstruct solely from committed commands on reconnect.
	var base := 0
	if job.op == "host_start":
		engine = ClassDB.instantiate("OverheatFullSession")
		var start: Dictionary = job.start
		if start.get("op") != "start" or start.get("auto",true) != false or start.has("practice"):
			return _reject(job,"好友房开局配置无效")
		var current := _run(start)
		if current.get("error","") or not current.has("players"):
			return _reject(job,"好友房开局失败")
		for action in job.history:
			if action.get("op") != "act" or action.get("revision") != current.revision:
				return _reject(job,"对局记录版本不匹配")
			current = _run(action)
			if current.get("error",""):
				return _reject(job,"无法恢复好友房对局记录")
	else:
		if not engine or job.action.get("op") != "act":
			return _reject(job,"未收到完整的好友房记录")
		base = int(job.action.revision)
		var result := _run(job.action)
		if result.get("error","") or not result.has("players"):
			return _reject(job,"操作不符合当前局面，请重新选择")
	# Keep integer JSON and avoid reserializing the private hands together.
	var views := PackedStringArray()
	for seat in range(3):
		var raw: String = engine.dispatch(JSON.stringify({"op":"project","seat":seat,"openHands":show_hands}))
		var view: Variant = JSON.parse_string(raw) if raw else null
		if not view is Dictionary or view.get("error","") or not view.has("rawActor") or not view.has("rawWinner"):
			return _reject(job,"无法生成房间视角")
		views.append(raw)
	return '{"op":"publish","room":%s,"base":%d,"views":[%s]}' % [JSON.stringify(job.room),base,",".join(views)]
