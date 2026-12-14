extends SceneTree

# Use the projections from script/test-status-native.mts. No network or account.
const Main := preload("res://main.tscn")
class Offline extends "res://site_session.gd":
	func api(_path: String,_data: Variant=null,_verb:="") -> Dictionary:
		return {}
	func send(_kind: String,_data: Variant={}) -> bool:
		return true

var app
var board
var status
var failed := 0
var checks := 0
var submitted := 0
var shots := ""

func _initialize() -> void:
	call_deferred("_run")

func check(answer: bool, message: String) -> void:
	checks += 1
	if not answer:
		failed += 1
		printerr("FAIL: ",message)

func tap(pos: Vector2) -> void:
	for pressed in [true,false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if pressed else 0
		event.pressed = pressed
		event.position = root.get_final_transform() * pos
		event.global_position = event.position
		root.push_input(event,false)
		await process_frame

func shot(tag: String) -> void:
	if shots:
		await RenderingServer.frame_post_draw
		check(root.get_texture().get_image().save_png(shots.path_join(tag+".png"))==OK,"capture "+tag)

func contents(node: Node) -> String:
	var text := node.text as String if node is Label else ""
	for child in node.get_children():
		text += contents(child)
	return text

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if not args or not FileAccess.file_exists(args[0]):
		printerr("Expected status.json from test-status-native.mts")
		quit(1)
		return
	var views: Array = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	if args.size() > 1:
		shots = args[1]
		DirAccess.make_dir_recursive_absolute(shots)
	app = Main.instantiate()
	app.net.free()
	app.net = Offline.new()
	root.add_child(app)
	app.net.authenticated = true
	app.game_id = "status"
	board = app.board
	status = board.status
	board.command.connect(func(_ids): submitted += 1)
	await process_frame
	app._present(views[0])
	await process_frame
	check(status.controls.get_child_count()==4,"two independent controls for each seat")
	await shot("icons")
	board.selected.append(456)
	await tap(Vector2(52,738))
	check(status.viewing_side==0 and not status.wealth,"own rule opens")
	if status.modal:
		check(contents(status.modal).count("艾琳娜")==2,"two rule sources")
		await shot("two-sources")
	app._present(views[1])
	await process_frame
	check(status.modal != null and contents(status.modal).count("艾琳娜")==1,"refresh one source")
	app._present(views[2])
	await process_frame
	check(status.modal != null and not contents(status.modal).contains("艾琳娜"),"no stale source")
	check(status.controls.get_child_count()==4 and contents(status.controls)=="0300","update zero counts in place")
	app._back()
	check(status.viewing_side==-1 and not app.panels.visible,"back only closes status")
	await tap(Vector2(124,738))
	check(status.viewing_side==0 and status.wealth,"wealth stays put")
	if status.modal:
		var body := contents(status.modal)
		check(body.contains("阿克蒂") and body.contains("+2") and body.contains("科萨珂") and body.contains("+1"),"2+1 contributions")
		await shot("wealth")
	await tap(status.bounds.position+Vector2(285,55))
	check(not status.wealth and status.viewing_side==0,"switch from wealth to rules")
	await tap(status.bounds.position+Vector2(780,55))
	check(status.viewing_side==-1,"close")
	var many: Dictionary = views[0].duplicate(true)
	many.revision = 4
	for p in many.players:
		for i in 4:
			var copy: Dictionary = p.units[0].duplicate(true)
			copy.zone = "item"
			copy.slot = i
			copy.id = 500+i+10*int(copy.owner)
			copy.cardId = copy.id
			copy.exhausted = i==1
			p.items.append(copy)
	app._present(many)
	await process_frame
	for badge in status.controls.get_children():
		for piece in board.pieces:
			if piece.card.zone=="item":
				check(not badge.get_global_rect().intersects(piece.get_global_rect()),"item clear of "+badge.name)
		check(not badge.get_global_rect().intersects(Rect2(1330,130,115,637)),"chain clear of "+badge.name)
	board.selected.clear()
	board.selected.append(789)
	await tap(Vector2(1484,116))
	check(status.viewing_side==1,"opponent badge opens")
	check(not board.inspect_at(Vector2(359,556)),"modal blocks inspecting underlying cards")
	app._notification(Node.NOTIFICATION_WM_GO_BACK_REQUEST)
	check(status.viewing_side==-1 and board.selected==[789],"android back preserves selection")
	check(submitted==0,"opening/closing information never issues a command")
	print("STATUS checks=",checks," failures=",failed)
	app.queue_free()
	await process_frame
	quit(1 if failed else 0)
