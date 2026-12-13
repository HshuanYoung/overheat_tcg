extends SceneTree

# Windows counterpart for local and staging QA. Never exported into a client.
func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var cloud := "--cloud" in OS.get_cmdline_user_args()
	var path := ProjectSettings.globalize_path("res://../../build/p4-cloud-test/accounts.json" if cloud else "res://../../build/p4-mobile/tickets.json")
	var tickets: Variant = JSON.parse_string(FileAccess.get_file_as_string(path).trim_prefix("\ufeff"))
	if (cloud and (not tickets is Array or tickets.size()!=2)) or (not cloud and (not tickets is Dictionary or not tickets.has("desktop"))):
		printerr("Missing mobile test credentials.")
		quit(1)
		return
	var scene = load("res://duel.tscn").instantiate()
	scene.slot = "user://p4-qa-partner"
	root.add_child(scene)
	scene._open_online()
	var lobby = scene.online
	lobby._switch_login(cloud)
	var net = lobby.link
	net.address = "ws://127.0.0.1:19771"
	net.device = Crypto.new().generate_random_bytes(32).hex_encode()
	lobby.code = "GihIjIjYGTovnjmfgpP_JeoLo_uA"
	var opponent: String = tickets[0].id if cloud else "mobile"
	if cloud:
		net.account_login(tickets[1].username,tickets[1].password)
	else:
		net.identity = tickets.desktop
		net.login()
	tickets = null
	var previous := {}
	var retries := 0
	var recovering := false
	var limit := Time.get_ticks_msec()+1200000
	var steps := 0
	var revision := -1
	var once := false
	while Time.get_ticks_msec() < limit:
		await create_timer(.13).timeout
		if cloud and net.stage=="login" and net.cloud.has_session() and once and retries<3:
			retries+=1
			recovering=true
			await create_timer(2).timeout
			net.account_login("","")
			continue
		if cloud and net.stage=="room" and net.room.players.any(func(p):return p.user and p.user!=net.user and p.user!=opponent):
			printerr("Unexpected player")
			quit(1)
			return
		if net.stage=="lobby" and not once:
			once = true
			if "--join" in OS.get_cmdline_user_args():
				if net.listings.is_empty():
					once = false
					lobby._refresh_list()
					await create_timer(.4).timeout
					continue
				var entry: Dictionary = net.listings[0]
				if entry.owner != opponent:
					printerr("Unexpected host")
					quit(1)
					return
				lobby._join(false,entry.room)
			elif "--friend" in OS.get_cmdline_user_args():
				lobby.listed = true
				lobby._create()
			else:
				lobby._with_code("queue")
			print("READY desktop pack ", net.codec.pack_version())
		elif net.stage=="room" and net.room.state=="waiting" and not net.room.players[int(net.room.seat)].ready:
			print("ROOM ",net.room.room)
			lobby._with_code("ready")
		elif net.stage=="finished":
			print("END mode=",net.room.mode," seat=",net.room.seat," winner=",net.result.winner," reason=",net.result.reason," turn=",net.view.get("turn",0)," actions=",steps)
			net.logout()
			if cloud:
				await create_timer(.9).timeout
			await process_frame
			quit()
			return
		elif net.stage=="login" or net.feedback:
			printerr("Desktop login or action failed ",net.feedback)
			break
		elif recovering and net.view:
			if net.view!=previous:
				printerr("Resume did not match the last view")
				quit(1)
				return
			print("RESTORED identical desktop view at revision=",revision)
			recovering=false
		elif net.view and revision!=int(net.view.revision):
			revision=int(net.view.revision)
			previous=net.view.duplicate(true)
			print("revision=",revision," actor=",net.view.rawActor," step=",net.view.step," turn=",net.view.turn)
		if net.can_act():
			scene._page("auto")
			steps+=1
	printerr("Partner exited before end")
	quit(1)
