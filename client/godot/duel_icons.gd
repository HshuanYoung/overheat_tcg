extends RefCounted

const UI := preload("res://duel_theme.gd")

class IconGlyph extends Control:
	var icon_name := ""
	var icon_radius := 11.0
	var fixed_color := Color.TRANSPARENT

	func _init() -> void:
		mouse_filter = MOUSE_FILTER_IGNORE

	func _draw() -> void:
		if icon_name.is_empty():
			return
		var owner_button := get_parent() as Button
		var tint := fixed_color
		if tint == Color.TRANSPARENT:
			if owner_button:
				if owner_button.disabled:
					tint = Color("8da4b4")
				elif owner_button.has_meta("icon_color"):
					tint = owner_button.get_meta("icon_color")
				else:
					tint = owner_button.get_theme_color("font_color")
			else:
				tint = UI.ICE
		render(self, icon_name, size * 0.5, icon_radius, tint)

	static func render(canvas: CanvasItem, kind: String, center: Vector2, radius: float, color: Color, secondary := Color.TRANSPARENT) -> void:
		var stroke := clampf(radius * 0.17, 1.5, 3.0)
		var accent := secondary if secondary != Color.TRANSPARENT else color
		match kind:
			"deck":
				var w := radius * 0.94
				var h := radius * 1.26
				for i in [2, 1, 0]:
					var off := Vector2(-i * radius * 0.16, -i * radius * 0.13) + Vector2(radius * 0.12, radius * 0.10)
					var rect := Rect2(center + off - Vector2(w, h) * 0.5, Vector2(w, h))
					if i == 0:
						canvas.draw_rect(rect, Color(color, 0.16), true)
						canvas.draw_rect(rect, color, false, stroke, true)
						var d := radius * 0.28
						var c := rect.get_center()
						canvas.draw_colored_polygon(PackedVector2Array([
							c + Vector2(0, -d), c + Vector2(d * 0.72, 0), c + Vector2(0, d), c + Vector2(-d * 0.72, 0)
						]), Color(accent, 0.85))
					else:
						canvas.draw_line(rect.position, Vector2(rect.end.x, rect.position.y), Color(color, 0.65), stroke * 0.85, true)
						canvas.draw_line(rect.position, Vector2(rect.position.x, rect.end.y), Color(color, 0.65), stroke * 0.85, true)
			"grave":
				var w := radius * 0.64
				var base_y := center.y + radius * 0.78
				var arch_y := center.y - radius * 0.18
				var pts := PackedVector2Array()
				pts.append(Vector2(center.x - w, base_y))
				pts.append(Vector2(center.x - w, arch_y))
				for step in range(1, 9):
					var ang := PI + (PI * step / 9.0)
					pts.append(Vector2(center.x + cos(ang) * w, arch_y + sin(ang) * radius * 0.62))
				pts.append(Vector2(center.x + w, arch_y))
				pts.append(Vector2(center.x + w, base_y))
				canvas.draw_colored_polygon(pts, Color(color, 0.16))
				pts.append(pts[0])
				canvas.draw_polyline(pts, color, stroke, true)
				canvas.draw_line(Vector2(center.x - w * 1.24, base_y), Vector2(center.x + w * 1.24, base_y), color, stroke * 1.15, true)
				canvas.draw_line(Vector2(center.x, center.y - radius * 0.44), Vector2(center.x, center.y + radius * 0.34), accent, stroke * 0.95, true)
				canvas.draw_line(Vector2(center.x - w * 0.45, center.y - radius * 0.15), Vector2(center.x + w * 0.45, center.y - radius * 0.15), accent, stroke * 0.95, true)
			"exile":
				canvas.draw_set_transform(center, -0.45, Vector2(1.0, 0.46))
				canvas.draw_arc(Vector2.ZERO, radius * 0.96, 0.0, TAU, 36, Color(color, 0.85), stroke * 0.95, true)
				canvas.draw_set_transform(Vector2.ZERO)
				var s := radius * 0.72
				var m := radius * 0.22
				var star := PackedVector2Array([
					center + Vector2(0, -s), center + Vector2(m, -m),
					center + Vector2(s, 0), center + Vector2(m, m),
					center + Vector2(0, s), center + Vector2(-m, m),
					center + Vector2(-s, 0), center + Vector2(-m, -m),
				])
				canvas.draw_colored_polygon(star, Color(accent, 0.25))
				star.append(star[0])
				canvas.draw_polyline(star, accent, stroke, true)
				canvas.draw_circle(center, radius * 0.16, accent, true, -1, true)
			"item":
				var r := radius * 0.95
				canvas.draw_rect(Rect2(center.x - r * 0.28, center.y - r * 0.92, r * 0.56, r * 0.24), Color(color, 0.3), true)
				canvas.draw_line(center + Vector2(-r * 0.36, -r * 0.68), center + Vector2(r * 0.36, -r * 0.68), color, stroke, true)
				var flask := PackedVector2Array([
					center + Vector2(-r * 0.22, -r * 0.68),
					center + Vector2(-r * 0.22, -r * 0.30),
					center + Vector2(-r * 0.74, r * 0.34),
					center + Vector2(-r * 0.48, r * 0.88),
					center + Vector2(r * 0.48, r * 0.88),
					center + Vector2(r * 0.74, r * 0.34),
					center + Vector2(r * 0.22, -r * 0.30),
					center + Vector2(r * 0.22, -r * 0.68),
				])
				canvas.draw_colored_polygon(flask, Color(color, 0.16))
				flask.append(flask[0])
				canvas.draw_polyline(flask, color, stroke, true)
				var gem := PackedVector2Array([
					center + Vector2(0, -r * 0.04),
					center + Vector2(r * 0.36, r * 0.34),
					center + Vector2(0, r * 0.68),
					center + Vector2(-r * 0.36, r * 0.34),
				])
				canvas.draw_colored_polygon(gem, Color(accent, 0.85))
			"god_mark":
				canvas.draw_circle(center, radius * 1.24, Color("ef444442"), true, -1, true)
				canvas.draw_circle(center, radius, Color("090b12f2"), true, -1, true)
				canvas.draw_arc(center, radius, 0.0, TAU, 36, Color("ef4444"), 2.0, true)
				var r := radius * 0.68
				var bolt := PackedVector2Array([
					center + Vector2(0.18, -0.95) * r,
					center + Vector2(-0.56, 0.12) * r,
					center + Vector2(-0.04, 0.12) * r,
					center + Vector2(-0.22, 0.95) * r,
					center + Vector2(0.58, -0.10) * r,
					center + Vector2(0.05, -0.10) * r,
				])
				canvas.draw_colored_polygon(bolt, Color("ff4747"))
			"menu":
				var w := radius * 0.88
				for dy in [-0.54, 0.0, 0.54]:
					var y: float = center.y + dy * radius
					canvas.draw_line(Vector2(center.x - w, y), Vector2(center.x + w, y), color, stroke * 1.15, true)
			"history":
				var r := radius * 0.86
				canvas.draw_rect(Rect2(center - Vector2(r * 0.75, r * 0.9), Vector2(r * 1.5, r * 1.8)), Color(color, 0.12), true)
				canvas.draw_rect(Rect2(center - Vector2(r * 0.75, r * 0.9), Vector2(r * 1.5, r * 1.8)), color, false, stroke * 0.9, true)
				for dy in [-0.42, 0.0, 0.42]:
					var y: float = center.y + dy * r
					canvas.draw_circle(Vector2(center.x - r * 0.42, y), stroke * 0.65, color, true, -1, true)
					canvas.draw_line(Vector2(center.x - r * 0.16, y), Vector2(center.x + r * 0.46, y), color, stroke * 0.9, true)
			"rules":
				var r := radius * 0.9
				var left := PackedVector2Array([
					center + Vector2(0, -r * 0.55), center + Vector2(-r * 0.92, -r * 0.72),
					center + Vector2(-r * 0.92, r * 0.62), center + Vector2(0, r * 0.78),
				])
				var right := PackedVector2Array([
					center + Vector2(0, -r * 0.55), center + Vector2(r * 0.92, -r * 0.72),
					center + Vector2(r * 0.92, r * 0.62), center + Vector2(0, r * 0.78),
				])
				canvas.draw_colored_polygon(left, Color(color, 0.14))
				canvas.draw_colored_polygon(right, Color(color, 0.14))
				left.append(left[0])
				right.append(right[0])
				canvas.draw_polyline(left, color, stroke * 0.95, true)
				canvas.draw_polyline(right, color, stroke * 0.95, true)
			"auto":
				var r := radius * 0.92
				canvas.draw_line(center + Vector2(-r * 0.75, r * 0.75), center + Vector2(r * 0.25, -r * 0.25), color, stroke * 1.2, true)
				var tip := center + Vector2(r * 0.42, -r * 0.42)
				var s := r * 0.48
				var m := r * 0.14
				var star := PackedVector2Array([
					tip + Vector2(0, -s), tip + Vector2(m, -m), tip + Vector2(s, 0), tip + Vector2(m, m),
					tip + Vector2(0, s), tip + Vector2(-m, m), tip + Vector2(-s, 0), tip + Vector2(-m, -m),
				])
				canvas.draw_colored_polygon(star, color)
			"hand":
				var w := radius * 0.62
				var h := radius * 0.98
				for i in [-1, 0, 1]:
					canvas.draw_set_transform(center + Vector2(i * radius * 0.34, absf(i) * radius * 0.12), i * 0.24)
					var rect := Rect2(-Vector2(w, h) * 0.5, Vector2(w, h))
					canvas.draw_rect(rect, Color("071522e6"), true)
					canvas.draw_rect(rect, color, false, stroke * 0.85, true)
				canvas.draw_set_transform(Vector2.ZERO)
			"goddess":
				var r := radius * 0.94
				var crown := PackedVector2Array([
					center + Vector2(-r * 0.88, r * 0.52),
					center + Vector2(-r * 0.96, -r * 0.35),
					center + Vector2(-r * 0.42, r * 0.08),
					center + Vector2(0, -r * 0.74),
					center + Vector2(r * 0.42, r * 0.08),
					center + Vector2(r * 0.96, -r * 0.35),
					center + Vector2(r * 0.88, r * 0.52),
				])
				canvas.draw_colored_polygon(crown, Color(color, 0.28))
				crown.append(crown[0])
				canvas.draw_polyline(crown, color, stroke, true)
				canvas.draw_line(center + Vector2(-r * 0.78, r * 0.78), center + Vector2(r * 0.78, r * 0.78), color, stroke, true)
			"turn":
				var r := radius * 0.84
				var pts := PackedVector2Array([
					center + Vector2(-r * 0.62, -r * 0.82), center + Vector2(r * 0.62, -r * 0.82),
					center + Vector2(-r * 0.62, r * 0.82), center + Vector2(r * 0.62, r * 0.82),
					center + Vector2(-r * 0.62, -r * 0.82),
				])
				canvas.draw_polyline(pts, color, stroke * 0.95, true)
			"confirm":
				var r := radius * 0.86
				var pts := PackedVector2Array([
					center + Vector2(-r * 0.78, r * 0.06),
					center + Vector2(-r * 0.16, r * 0.66),
					center + Vector2(r * 0.84, -r * 0.58),
				])
				canvas.draw_polyline(pts, color, stroke * 1.45, true)
			"skip_confirm":
				var r := radius * 0.82
				for dx in [-0.36, 0.28]:
					var off := Vector2(dx * r, 0)
					canvas.draw_polyline(PackedVector2Array([
						center + off + Vector2(-r * 0.32, -r * 0.56),
						center + off + Vector2(r * 0.30, 0.0),
						center + off + Vector2(-r * 0.32, r * 0.56),
					]), color, stroke * 1.3, true)
			"cancel":
				var r := radius * 0.66
				canvas.draw_line(center + Vector2(-r, -r), center + Vector2(r, r), color, stroke * 1.35, true)
				canvas.draw_line(center + Vector2(r, -r), center + Vector2(-r, r), color, stroke * 1.35, true)
			"undo":
				var r := radius * 0.82
				canvas.draw_arc(center + Vector2(0, r * 0.16), r * 0.64, -PI * 0.88, PI * 0.45, 22, color, stroke * 1.15, true)
				var tip := center + Vector2(-r * 0.68, -r * 0.18)
				canvas.draw_polyline(PackedVector2Array([
					tip + Vector2(-r * 0.06, -r * 0.42),
					tip,
					tip + Vector2(r * 0.44, r * 0.06),
				]), color, stroke * 1.15, true)
			"collapse":
				var r := radius * 0.84
				canvas.draw_line(center + Vector2(0, -r * 0.78), center + Vector2(0, r * 0.62), color, stroke * 1.35, true)
				canvas.draw_polyline(PackedVector2Array([
					center + Vector2(-r * 0.66, r * 0.04),
					center + Vector2(0, r * 0.74),
					center + Vector2(r * 0.66, r * 0.04),
				]), color, stroke * 1.35, true)
			"expand":
				var r := radius * 0.84
				canvas.draw_line(center + Vector2(0, r * 0.78), center + Vector2(0, -r * 0.62), color, stroke * 1.35, true)
				canvas.draw_polyline(PackedVector2Array([
					center + Vector2(-r * 0.66, -r * 0.04),
					center + Vector2(0, -r * 0.74),
					center + Vector2(r * 0.66, -r * 0.04),
				]), color, stroke * 1.35, true)
			"info":
				var r := radius * 0.86
				canvas.draw_arc(center, r, 0.0, TAU, 28, color, stroke, true)
				canvas.draw_circle(center + Vector2(0, -r * 0.40), stroke * 0.62, color, true, -1, true)
				canvas.draw_line(center + Vector2(0, -r * 0.06), center + Vector2(0, r * 0.48), color, stroke * 1.15, true)
			"back":
				var r := radius * 0.82
				canvas.draw_line(center + Vector2(-r * 0.70, 0), center + Vector2(r * 0.76, 0), color, stroke * 1.2, true)
				canvas.draw_polyline(PackedVector2Array([
					center + Vector2(-r * 0.14, -r * 0.56),
					center + Vector2(-r * 0.74, 0),
					center + Vector2(-r * 0.14, r * 0.56),
				]), color, stroke * 1.2, true)
			"prev":
				var r := radius * 0.72
				canvas.draw_polyline(PackedVector2Array([
					center + Vector2(r * 0.34, -r * 0.74),
					center + Vector2(-r * 0.42, 0),
					center + Vector2(r * 0.34, r * 0.74),
				]), color, stroke * 1.35, true)
			"next":
				var r := radius * 0.72
				canvas.draw_polyline(PackedVector2Array([
					center + Vector2(-r * 0.34, -r * 0.74),
					center + Vector2(r * 0.42, 0),
					center + Vector2(-r * 0.34, r * 0.74),
				]), color, stroke * 1.35, true)
			"filter":
				var r := radius * 0.86
				var funnel := PackedVector2Array([
					center + Vector2(-r * 0.86, -r * 0.68),
					center + Vector2(r * 0.86, -r * 0.68),
					center + Vector2(r * 0.22, r * 0.08),
					center + Vector2(r * 0.22, r * 0.82),
					center + Vector2(-r * 0.22, r * 0.58),
					center + Vector2(-r * 0.22, r * 0.08),
				])
				canvas.draw_colored_polygon(funnel, Color(color, 0.20))
				funnel.append(funnel[0])
				canvas.draw_polyline(funnel, color, stroke, true)
			"fast_forward":
				var r := radius * 0.84
				for dx in [-0.46, 0.16]:
					var x: float = center.x + dx * r
					canvas.draw_colored_polygon(PackedVector2Array([
						Vector2(x - r * 0.22, center.y - r * 0.56),
						Vector2(x + r * 0.44, center.y),
						Vector2(x - r * 0.22, center.y + r * 0.56),
					]), color)
				canvas.draw_line(center + Vector2(r * 0.74, -r * 0.54), center + Vector2(r * 0.74, r * 0.54), color, stroke * 1.15, true)
			"sword":
				var r := radius * 0.85
				canvas.draw_line(center + Vector2(-r * 0.68, r * 0.68), center + Vector2(r * 0.74, -r * 0.74), color, stroke * 1.2, true)
				canvas.draw_line(center + Vector2(-r * 0.56, -r * 0.04), center + Vector2(r * 0.04, r * 0.56), color, stroke * 1.0, true)
			"shield":
				var r := radius * 0.82
				var pts := PackedVector2Array([
					center + Vector2(-r * 0.68, -r * 0.72),
					center + Vector2(r * 0.68, -r * 0.72),
					center + Vector2(r * 0.64, r * 0.14),
					center + Vector2(0, r * 0.86),
					center + Vector2(-r * 0.64, r * 0.14),
				])
				canvas.draw_colored_polygon(pts, Color(color, 0.24))
				pts.append(pts[0])
				canvas.draw_polyline(pts, color, stroke, true)
			"unit":
				var r := radius * 0.88
				var pts := PackedVector2Array([
					center + Vector2(-r * 0.62, -r * 0.82),
					center + Vector2(r * 0.62, -r * 0.82),
					center + Vector2(r * 0.62, r * 0.22),
					center + Vector2(0, r * 0.84),
					center + Vector2(-r * 0.62, r * 0.22),
				])
				canvas.draw_colored_polygon(pts, Color(color, 0.22))
				pts.append(pts[0])
				canvas.draw_polyline(pts, color, stroke, true)
				canvas.draw_line(center + Vector2(-r * 0.34, r * 0.24), center + Vector2(r * 0.34, -r * 0.44), accent, stroke, true)
			"erosion":
				var r := radius * 0.88
				var sun := PackedVector2Array([
					center + Vector2(0, -r * 0.90),
					center + Vector2(r * 0.26, -r * 0.26),
					center + Vector2(r * 0.90, 0),
					center + Vector2(r * 0.26, r * 0.26),
					center + Vector2(0, r * 0.90),
					center + Vector2(-r * 0.26, r * 0.26),
					center + Vector2(-r * 0.90, 0),
					center + Vector2(-r * 0.26, -r * 0.26),
				])
				canvas.draw_colored_polygon(sun, Color(color, 0.28))
				sun.append(sun[0])
				canvas.draw_polyline(sun, color, stroke, true)
				canvas.draw_circle(center, r * 0.22, accent, true, -1, true)
			"erosion_back":
				var r := radius * 0.82
				var rect := Rect2(center - Vector2(r * 0.62, r * 0.84), Vector2(r * 1.24, r * 1.68))
				canvas.draw_rect(rect, Color(color, 0.20), true)
				canvas.draw_rect(rect, color, false, stroke, true)
				canvas.draw_line(rect.position + Vector2(r * 0.22, r * 0.26), rect.end - Vector2(r * 0.22, r * 0.26), accent, stroke * 1.1, true)
			"play", "stack":
				var r := radius * 0.86
				var bolt := PackedVector2Array([
					center + Vector2(0.18, -0.92) * r,
					center + Vector2(-0.56, 0.12) * r,
					center + Vector2(-0.04, 0.12) * r,
					center + Vector2(-0.22, 0.92) * r,
					center + Vector2(0.58, -0.10) * r,
					center + Vector2(0.05, -0.10) * r,
				])
				canvas.draw_colored_polygon(bolt, color)

static func icon_button(parent: Node, icon_name: String, box: Rect2, callback: Callable, tooltip: String,
		accent := Color.TRANSPARENT, icon_radius := 11.0, pill := false, icon_color := Color.TRANSPARENT) -> Button:
	var button := UI.button(parent, "", box, callback, accent)
	button.tooltip_text = tooltip
	button.set_meta("label", tooltip)
	button.set_meta("icon", icon_name)
	if icon_color != Color.TRANSPARENT:
		button.set_meta("icon_color", icon_color)
	if pill:
		_apply_pill_style(button, accent)
	var glyph := IconGlyph.new()
	glyph.name = "IconGlyph"
	glyph.icon_name = icon_name
	glyph.icon_radius = icon_radius
	UI.place(button, glyph, Rect2(Vector2.ZERO, box.size))
	return button

static func _apply_pill_style(button: Button, accent: Color, edge_override := Color.TRANSPARENT) -> void:
	var has_accent := accent.a > 0.0
	var fill := accent if has_accent else Color("233448")
	var edge := edge_override if edge_override != Color.TRANSPARENT else (accent.lightened(0.28) if has_accent else Color("496982"))
	for key in ["normal", "hover", "pressed", "focus", "disabled"]:
		var bg := fill
		if key == "hover":
			bg = bg.lightened(0.09)
		elif key == "pressed":
			bg = bg.darkened(0.12)
		elif key == "disabled":
			bg = Color("1a2939")
		elif key == "focus":
			bg = Color.TRANSPARENT
		button.add_theme_stylebox_override(key, UI.style(bg, edge if key != "disabled" else UI.LINE, 26))

static func set_button_icon(button: Button, icon_name: String, tooltip := "", icon_color := Color.TRANSPARENT) -> void:
	button.set_meta("icon", icon_name)
	if not tooltip.is_empty():
		button.tooltip_text = tooltip
		button.set_meta("label", tooltip)
	if icon_color != Color.TRANSPARENT:
		button.set_meta("icon_color", icon_color)
	elif button.has_meta("icon_color"):
		button.remove_meta("icon_color")
	var glyph := button.get_node_or_null("IconGlyph") as IconGlyph
	if glyph:
		glyph.icon_name = icon_name
		glyph.queue_redraw()
	button.queue_redraw()

static func draw_god_mark(canvas: CanvasItem, center: Vector2, radius := 11.0) -> void:
	IconGlyph.render(canvas, "god_mark", center, radius, Color("ef4444"))

static func draw_icon(canvas: CanvasItem, kind: String, center: Vector2, radius: float, color: Color, secondary := Color.TRANSPARENT) -> void:
	IconGlyph.render(canvas, kind, center, radius, color, secondary)

static func zone_color(zone: String) -> Color:
	match zone:
		"deck": return UI.GOLD
		"grave": return Color("c4b5fd")
		"exile": return Color("93c5fd")
		"item": return Color("5eead4")
		"hand": return UI.ICE
		"unit": return Color("86efac")
		"erosion": return Color("fbbf24")
		"back", "erosion_back": return Color("f87171")
		"play", "stack": return Color("fde047")
	return UI.PALE
