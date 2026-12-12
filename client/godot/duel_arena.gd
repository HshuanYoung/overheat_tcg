extends Node3D

const UI := preload("res://duel_theme.gd")
var camera := Camera3D.new()
var surface := ShaderMaterial.new()
var showcase := Node3D.new()
var reduced := false
var clock := 0.0
var shown: Array

func _ready() -> void:
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.size = 10.0
	camera.position = Vector3(0, 12.0, 6.0)
	add_child(camera)
	camera.look_at(Vector3.ZERO)
	camera.current = true
	var plane := PlaneMesh.new()
	plane.size = Vector2(28, 28)
	surface.shader = preload("res://duel_arena.gdshader")
	plane.material = surface
	var board := MeshInstance3D.new()
	board.mesh = plane
	add_child(board)
	add_child(showcase)
	showcase.position = Vector3(3.80, 0.1, 0.6)
	set_lobby(true)

func show_cards(refs: Array) -> void:
	if refs == shown:
		return
	shown = refs
	for node in showcase.get_children():
		node.hide()
		node.queue_free()
	for n in range(mini(3, refs.size())):
		var face := UI.art(refs[n])
		if not face:
			continue
		var card := Sprite3D.new()
		card.texture = face
		card.shaded = false
		card.pixel_size = (4.08 if n == 2 else 3.55) / face.get_width()
		card.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
		card.position = [Vector3(-2.23, 1.3, 0.22), Vector3(2.23, 1.3, 0.22), Vector3(0, 1.86, 0.08)][n]
		card.rotation = Vector3(-1.13, 0, [0.36, -0.36, 0.0][n])
		card.modulate = Color.WHITE if n == 2 else Color("d5d2c9")
		showcase.add_child(card)
		if not reduced:
			var end := card.position
			card.position.y -= 1.2
			card.create_tween().tween_property(card, "position", end, .26).set_delay(.045 * n).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)

func set_lobby(value: bool) -> void:
	showcase.visible = value
	surface.set_shader_parameter("lobby", 1.0 if value else 0.0)
	surface.set_shader_parameter("center", Vector2(3.8, 0.0) if value else Vector2(-0.98, 0.1))

func set_motion(enabled: bool) -> void:
	reduced = not enabled
	surface.set_shader_parameter("motion", 0.0 if reduced else 1.0)

func _process(delta: float) -> void:
	if reduced or not showcase.visible:
		return
	clock += delta
	showcase.position.y = 0.15 + sin(clock * 1.1) * 0.105
	showcase.rotation.y = sin(clock * 0.6) * .026
