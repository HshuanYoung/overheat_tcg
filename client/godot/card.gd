extends Button

const PALETTE := ["69e8d5", "ffb471", "b1a0ff", "8ccaff", "f6dc8b"]
var data: Dictionary
var pick := 0
var home := Vector2.ZERO
var motion: Tween
var art: Texture2D
var selectable := true

func setup(card: Dictionary, face: Font, frame: Rect2) -> void:
	data = card
	var base := "res://art/" + str(card.ref).left(9)
	var path := base + ".png" if ResourceLoader.exists(base + ".png") else base + ".jpg"
	if ResourceLoader.exists(path):
		art = load(path)
		texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	home = frame.position
	position = home
	size = frame.size
	pivot_offset = size * 0.5
	flat = true
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	add_theme_font_override("font", face)
	for key in ["normal", "hover", "pressed", "focus"]:
		add_theme_stylebox_override(key, StyleBoxEmpty.new())
	mouse_entered.connect(_lift)
	mouse_exited.connect(_lift)
	focus_entered.connect(queue_redraw)
	focus_exited.connect(queue_redraw)
	tooltip_text = str(card.name) + "  ·  #" + str(int(card.id))

func rank_choice(order: int) -> void:
	pick = order
	_lift()

func _lift() -> void:
	if motion:
		motion.kill()
	motion = create_tween().set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	motion.tween_property(self, "position:y", home.y - (22 if pick else (7 if selectable and is_hovered() else 0)), 0.16)
	queue_redraw()

func _panel(rect: Rect2, fill: Color, edge: Color, stroke: int) -> void:
	var box := StyleBoxFlat.new()
	box.bg_color = fill
	box.border_color = edge
	box.set_border_width_all(stroke)
	box.set_corner_radius_all(12)
	draw_style_box(box, rect)

func _polygon(points: Array, tint: Color) -> void:
	var shape := PackedVector2Array()
	for pair in points:
		shape.append(Vector2(pair[0], pair[1]))
	draw_colored_polygon(shape, tint)

# Hand-drawn geometric emblems share a 200 x 290 design grid.
func _draw() -> void:
	draw_set_transform(Vector2.ZERO, 0, size / Vector2(200, 290))
	var face := get_theme_font("font")
	var mark := absi(hash(str(data.ref))) % PALETTE.size()
	var ink := Color(PALETTE[mark])
	var gold := Color("ffce72")
	var light := ink.lerp(Color.WHITE, 0.62)
	_panel(Rect2(2, 9, 200, 290), Color("00000066"), Color.TRANSPARENT, 0)
	_panel(Rect2(0, 0, 200, 290), Color("091824"), gold if pick else (ink if is_hovered() or has_focus() else ink.darkened(0.42)), 4 if pick else 2)
	if art:
		var ratio := minf(182.0 / art.get_width(), 177.0 / art.get_height())
		var art_size := art.get_size() * ratio
		draw_texture_rect(art, Rect2(Vector2(100, 120) - art_size * 0.5, art_size), false)
	else:
		_draw_emblem(mark, ink, light)
	draw_line(Vector2(16, 213), Vector2(184, 213), Color(ink, 0.48), 1)
	var title := str(data.name)
	var points := 21
	while points > 12 and face.get_string_size(title, HORIZONTAL_ALIGNMENT_LEFT, -1, points).x > 178:
		points -= 1
	draw_string(face, Vector2(8, 244), title, HORIZONTAL_ALIGNMENT_CENTER, 184, points, Color.WHITE)
	var power := int(data.get("power", 0))
	var details := "力 %d    伤 %d" % [power, int(data.damage)] if power > 0 else "编号 " + str(data.ref)
	draw_string(face, Vector2(10, 271), details, HORIZONTAL_ALIGNMENT_CENTER, 180, 15, light)
	var zones := {"deck": "牌库", "hand": "手牌", "grave": "墓地", "unit": "我方场上", "opponent": "对方场上", "erosion": "正面侵蚀", "exile": "放逐区"}
	var source := "%s   #%d" % [zones.get(data.zone, ""), int(data.id)]
	draw_string(face, Vector2(14, 26), source, HORIZONTAL_ALIGNMENT_LEFT, 159, 15, ink)
	if pick:
		draw_circle(Vector2(177, 23), 18, gold)
		draw_string(face, Vector2(157, 30), str(pick), HORIZONTAL_ALIGNMENT_CENTER, 40, 21, Color("12212c"))

func _draw_emblem(mark: int, ink: Color, light: Color) -> void:
	var mid := Vector2(100, 116)
	for n in range(14, 0, -1):
		draw_circle(mid, n * 6.8, Color(ink, 0.024))
	for radius in [55.0, 65.0, 81.0]:
		draw_arc(mid, radius, 0.0, TAU, 84, Color(ink, 0.26), 1.0, true)
	for n in range(12):
		var d := Vector2.RIGHT.rotated(n * TAU / 12.0)
		draw_line(mid + d * 69, mid + d * 78, Color(ink, 0.64), 1.5, true)
	# Mirrored facets form wings, antlers, petals, a star or a crown.
	var shapes := [
		[[108, 108], [180, 61], [151, 130], [114, 146], [156, 157], [125, 163], [104, 148]],
		[[106, 108], [145, 85], [140, 49], [159, 82], [179, 74], [149, 109], [125, 116], [111, 157]],
		[[108, 110], [141, 53], [157, 124], [171, 107], [158, 154], [113, 167]],
		[[106, 94], [157, 65], [139, 110], [180, 123], [136, 139], [145, 165], [108, 150]],
		[[105, 110], [130, 70], [151, 111], [181, 75], [151, 150], [110, 162]]
	]
	for direction in [-1, 1]:
		var half: Array = shapes[mark].duplicate(true)
		for pair in half:
			pair[0] = 100 + direction * (pair[0] - 100)
		_polygon(half, ink if direction == -1 else ink.darkened(0.27))
		draw_line(Vector2(100, 135), Vector2(half[1][0], half[1][1]), light, 2, true)
	_polygon([[100, 50], [126, 119], [100, 188], [74, 119]], Color("122839"))
	_polygon([[100, 68], [119, 119], [100, 170]], ink)
	_polygon([[100, 68], [81, 119], [100, 170]], light)
