extends SceneTree

# Windows counterpart for a local cross-platform test. Source-only, never
# exported into a client. The fixed ephemeral login belongs to the QA server.
func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var path := ProjectSettings.globalize_path("res://../../build/p4-mobile/tickets.json")
	var tickets: Variant = JSON.parse_string(FileAccess.get_file_as_string(path).trim_prefix("\ufeff"))
	if not tickets is Dictionary or not tickets.has("desktop"):
		printerr("Missing mobile test credentials.")
		quit(1)
		return
	var scene = load("res://duel.tscn").instantiate()
	scene.slot = "user://p4-qa-partner"
	root.add_child(scene)
	scene._open_online()
	var lobby = scene.online
	var net = lobby.link
	net.address = "ws://127.0.0.1:19771"
	net.device = Crypto.new().generate_random_bytes(32).hex_encode()
	net.identity = tickets.desktop
	lobby.code = "GihIjIjYGTovnjmfgpP_JeoLo_uA"
	net.login()
	var limit := Time.get_ticks_msec()+1200000
	var steps := 0
	var revision := -1
	var once := false
	while Time.get_ticks_msec() < limit:
		await create_timer(.13).timeout
		if net.stage=="lobby" and not once:
			once = true
			if "--join" in OS.get_cmdline_user_args():
				if net.listings.is_empty():
					once = false
					lobby._refresh_list()
					await create_timer(.4).timeout
					continue
				var entry: Dictionary = net.listings[0]
				if entry.owner != "mobile":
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
			await process_frame
			quit()
			return
		elif net.stage=="login" or net.feedback:
			printerr("Desktop login or action failed ",net.feedback)
			break
		elif net.view and revision!=int(net.view.revision):
			revision=int(net.view.revision)
			print("revision=",revision," actor=",net.view.rawActor," step=",net.view.step," turn=",net.view.turn)
		if net.can_act():
			scene._page("auto")
			steps+=1
	printerr("Partner exited before end")
	quit(1)
