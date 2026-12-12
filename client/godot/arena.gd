extends Node3D

var orbit := Node3D.new()
var relic := Node3D.new()
var elapsed := 0.0

func _ready() -> void:
	var camera := Camera3D.new()
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.size = 10.0
	add_child(camera)
	camera.position = Vector3(1.73, 10.8, 6.0)
	camera.look_at(Vector3(1.73, 0.0, 0.0))
	camera.current = true

	var floor_mesh := PlaneMesh.new()
	floor_mesh.size = Vector2(26.0, 26.0)
	var surface := ShaderMaterial.new()
	surface.shader = preload("res://arena.gdshader")
	floor_mesh.material = surface
	var floor_node := MeshInstance3D.new()
	floor_node.mesh = floor_mesh
	add_child(floor_node)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-48, -30, 0)
	sun.light_energy = 1.6
	add_child(sun)
	add_child(orbit)
	add_child(relic)
	for i in range(8):
		var angle := i * TAU / 8.0
		var shard := _crystal(orbit, Color("7cfced") if i % 2 else Color("ffc677"))
		shard.position = Vector3(cos(angle) * 4.33, 0.10, sin(angle) * 4.33)
		shard.rotation = Vector3(PI / 2.0, -angle, 0.0)
		shard.scale = Vector3(0.09, 0.23, 0.09)
	var core := _crystal(relic, Color("6af5df"))
	core.scale = Vector3(0.94, 1.52, 0.94)
	for i in range(2):
		var ring := TorusMesh.new()
		ring.inner_radius = 1.46 + i * 0.29
		ring.outer_radius = ring.inner_radius + 0.028
		ring.rings = 64
		var n := MeshInstance3D.new()
		n.mesh = ring
		n.material_override = _glow(Color("ffe4a1"))
		n.rotation.x = 0.5 + i * 1.2
		relic.add_child(n)

func _glow(color: Color) -> StandardMaterial3D:
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	material.emission_enabled = true
	material.emission = color * 0.32
	return material

func _crystal(parent: Node3D, color: Color) -> MeshInstance3D:
	var shape := PrismMesh.new()
	var gem := MeshInstance3D.new()
	gem.mesh = shape
	gem.material_override = _glow(color)
	parent.add_child(gem)
	gem.rotation.z = PI / 4
	return gem

func _process(delta: float) -> void:
	elapsed += delta
	orbit.rotation.y = elapsed * 0.032
	for shard in orbit.get_children():
		shard.visible = shard.global_position.z > -2.0
	relic.rotation.y = elapsed * 0.51
	relic.position.y = sin(elapsed * 1.8) * 0.12 + 0.25
