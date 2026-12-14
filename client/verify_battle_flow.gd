extends SceneTree

# Run a real local game through the same control signals as a human player.
# The native policy supplies only the desired action IDs, never a direct act.
const UI := preload("res://duel_theme.gd")
const Board := preload("res://duel_board.gd")
const Catalog := preload("res://full_lobby.gd")
const DECK := "GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw"
var board := Board.new()
var full := Catalog.new()
var sent: Array
var seen := {}
var cinema_seen := {}
var highest_seq := 0

func _initialize() -> void:
	_run.call_deferred()

func _press_id(list: Array, key: String, id: int) -> bool:
	for tile in list:
		if tile.visible and not tile.disabled and int(tile.get_meta(key,-1)) == id:
			tile.pressed.emit()
			return true
	return false

func _card(id: int, pair: bool) -> bool:
	var op: Dictionary = board.options_by_id.get(id,{})
	if op.is_empty():
		return false
	if board.opening.phase=="mulligan":
		return _press_id(board.opening.tiles,"choice_id",id)
	if board.choices:
		for _p in board.state.options.size():
			if _press_id(board.choices.option_tiles,"choice_id",id):
				return true
			if not _press_id(board.choices.find_children("*","Button",true,false),"page_step",1):
				break
		return false
	for i in board.row_cards.size():
		if int(board.row_cards[i].id)==int(op.cardId):
			board._show_page(floori(i/float(Board.PAGE)))
			break
	if op.zone in ["grave","exile","item"]:
		for stack in board.stacks:
			if stack.seat==op.owner and stack.zone==op.zone:
				stack.pressed.emit()
				break
	for tile in board.pieces + board.drawer_tiles:
		if int(tile.card.id)==int(op.cardId):
			tile.pressed.emit()
			break
	if not board.action_popup:
		return id in board.selected
	var kind := "alliance" if pair else str(op.kind)
	for button in board.action_popup.find_children("*","Button",true,false):
		if button.get_meta("kind","")==kind and button.get_meta("choice_id")==id:
			button.pressed.emit()
			return true
	return false

func _input_ids(view: Dictionary, ids: Array) -> bool:
	board.opening.skip()
	for button in view.buttons:
		if ids==[int(button.id)]:
			if board.opening.is_active():
				return _press_id(board.opening.buttons,"choice_id",int(button.id))
			if board.choices:
				return _press_id(board.choices.find_children("*","Button",true,false),"command_id",int(button.id))
			return _press_id(board.actions.find_children("*","Button",true,false),"choice_id",int(button.id))
	for i in ids.size():
		if not _card(ids[i], view.step=="attack" and i==0 and ids.size()==2):
			return false
	if sent.is_empty() and is_instance_valid(board.primary) and not board.primary.disabled:
		board.primary.pressed.emit()
	return true

func _run() -> void:
	UI.fonts()
	root.add_child(full)
	root.add_child(board)
	board.command.connect(func(values): sent.append(values))
	if not full.prepare(DECK):
		printerr("FAIL: native catalog or deck")
		quit(1)
		return
	board.faces=full.cards
	# Check native printing identity, including the alternate balance rules.
	# A deterministic practice hand makes the assertion independent of shuffling.
	var printings := UI.OHR_ART.map(func(base): return base+":OHR")
	printings.append_array(["102050090:OHR:adjusted","102050090:SR:adjusted"])
	for ref in printings:
		var deck := full._practice_deck(full.cards[ref])
		for i in range(1,deck.size()):
			if str(deck[i]).left(9)==str(ref).left(9):
				deck[i]=ref
		var sample := full._request({"op":"start","seed":43431,"deck":deck,"practice":ref,"auto":true,"order":"first"})
		if sample.get("error") or not sample.has("players"):
			printerr("FAIL: practice printing ",ref," ",sample.get("error",""))
			quit(1)
			return
		var card: Dictionary=sample.players[0].hand[0]
		if card.uniqueId!=ref or Board.Motion.Signature.can_show_portrait(card)!=(":OHR" in ref):
			printerr("FAIL: portrait identity ",ref," ",card.uniqueId)
			quit(1)
			return
	print("NATIVE PORTRAITS ",printings.size()," passed")
	var view:=full._request({"op":"start","seed":43431,"deck":full.starter,"auto":true})
	var previous: Dictionary
	for _n in 140:
		if view.get("error") or not view.has("players"):
			printerr("FAIL: native round trip ",view.get("error"))
			quit(1)
			return
		for e in view.get("cinema",{}).get("events",[]):
			var seq := int(e.seq)
			var kind := str(e.kind)
			# A face-up erosion card remains public during the move into hand.
			var public_recovery: bool = e.kind=="move" and e.from.zone=="erosion" and e.from.index>=0 and e.from.index<10 and e.to.zone=="hand"
			var hidden: bool = e.to.zone=="deck" or (e.to.zone=="hand" and not public_recovery) or (e.to.zone=="erosion" and e.to.index>=10)
			if seq<=highest_seq or e.has("startAt") or (hidden and e.has("card")) or (public_recovery and not e.has("card")):
				printerr("FAIL: action order or visibility at ",seq)
				quit(1)
				return
			highest_seq=seq
			cinema_seen[kind]=cinema_seen.get(kind,0)+1
		board.present(view,previous,false)
		await process_frame
		board.opening.skip()
		if board.cinema.active:
			board.cinema.skip_button.pressed.emit()
		if board.cinema.active:
			printerr("FAIL: local skip did not return control")
			quit(1)
			return
		seen[view.step]=seen.get(view.step,0)+1
		if view.done:
			break
		var ids: Array = view.suggested.map(func(id): return int(id))
		sent=[]
		if not _input_ids(view,ids) or sent!=[ids]:
			printerr("FAIL: ",view.step," requested ",ids," received ",sent," at ",_n," ",view.prompt)
			quit(1)
			return
		previous=view
		view=await full.act(int(view.revision),sent[0])
	board.stop_motion()
	board.cinema.reset()
	await create_timer(.22).timeout
	print("BATTLE FLOW ",seen)
	print("NATIVE CINEMA ",highest_seq," ",cinema_seen)
	var moves_ok:=cinema_seen.has("play") and cinema_seen.has("pay") and cinema_seen.has("enter") and cinema_seen.has("attack")
	quit(0 if moves_ok and seen.has("order") and seen.has("mulligan") and seen.has("done") and seen.has("payment") and seen.has("attack") else 1)
