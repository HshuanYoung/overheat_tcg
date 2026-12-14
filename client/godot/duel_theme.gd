extends RefCounted

const ICE := Color("eaf7fa")
const PALE := Color("b6cbd4")
const GREEN := Color("79efd6")
const RED := Color("ffa991")
const GOLD := Color("ffcf78")
const DEEP := Color("071522")
const LINE := Color("34515d")
const INK := Color("0d2030ed")
const GLASS := Color("091928df")
const SCREEN := Rect2(0, 0, 1600, 900)

static var body: Font
static var bold: Font
static var crest: SystemFont
static var cache: Dictionary = {}
const OHR_ART := ["101100096","101140098","102050090","103000082","104010124","105110115"]
const BACKS := {"default":"经典","back_1":"萨拉拉","back_2":"小天使","back_3":"真理","back_4":"万圣节"}
const RAY_CARDS := {"fav_card":"默认","fav_card_1":"风花","fav_card_2":"真理","fav_card_3":"萨拉拉","fav_card_4":"王女","fav_card_5":"小天使"}
const CLASSIC := preload("res://art/default_card_bg.jpg")
static var sleeve: Texture2D = CLASSIC

static func back_art(id: String) -> Texture2D:
	if not BACKS.has(id) or id == "default":
		return CLASSIC
	var path := "res://art/site/" + id + ".jpg"
	return load(path) if ResourceLoader.exists(path) else CLASSIC

static func use_back(id: String) -> void:
	var source := back_art(id)
	if source == CLASSIC:
		sleeve = CLASSIC
		return
	# Alternate backs are square or landscape. Match the web card's centered cover.
	var crop := AtlasTexture.new()
	crop.atlas = source
	var dim := source.get_size()
	var w := roundf(dim.y * CLASSIC.get_width() / CLASSIC.get_height())
	crop.region = Rect2(roundf((dim.x-w)/2),0,w,dim.y)
	sleeve = crop

static func is_ohr(card: Dictionary) -> bool:
	var ref := str(card.get("uniqueId", ""))
	return ref.get_slice(":",0) in OHR_ART and ref.get_slice(":",1) == "OHR" and card.get("rarity","OHR") == "OHR"

static func _face(source: Font, weight: int, use_bundled: bool) -> Font:
	# Noto Sans SC's variable face defaults to weight 100. Select the weight
	# on the actual face even when it is only used to fill missing glyphs.
	var chinese := FontVariation.new()
	chinese.base_font = source
	var axis := TextServerManager.get_primary_interface().name_to_tag("wght")
	chinese.variation_opentype = {axis: weight}
	if use_bundled:
		return chinese
	var system := SystemFont.new()
	system.font_names = PackedStringArray(["Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "sans-serif"])
	system.font_weight = 700 if weight > 600 else 400
	system.fallbacks = [chinese]
	return system

static func fonts(force_bundled := false) -> void:
	if body:
		return
	var chinese: Font = load("res://art/NotoSansSC.ttf")
	var use_bundled := OS.has_feature("android") or force_bundled
	body = _face(chinese, 550, use_bundled)
	bold = _face(chinese, 750, use_bundled)
	crest = SystemFont.new()
	crest.font_names = PackedStringArray(["Arial Black", "Segoe UI", "Roboto", "sans-serif"])
	crest.font_weight = 900
	crest.font_italic = true

static func art(ref: String) -> Texture2D:
	var base := ref.left(9)
	if not base.is_valid_int() or base.length() != 9:
		return null
	if ref.get_slice(":", 1) == "OHR" and base in OHR_ART:
		base = "OHR/" + base
	elif ref.get_slice(":", 1) == "PR":
		if ResourceLoader.exists("res://art/PR/" + base + ".jpg") or ResourceLoader.exists("res://art/PR/" + base + ".png"):
			base = "PR/" + base
	if not cache.has(base):
		for ext in [".png", ".jpg", ".webp"]:
			var path: String = "res://art/" + base + ext
			if ResourceLoader.exists(path):
				# Visible textures are held by their nodes. Bound the warm set when
				# paging through all printings on devices with limited memory.
				if cache.size() >= 32:
					cache.erase(cache.keys()[0])
				cache[base] = load(path)
				break
	return cache.get(base)

static func face(card: Dictionary) -> Texture2D:
	return art(card.get("uniqueId", card.get("ref", "")))

# A back-erosion sleeve may carry a public printing. Hidden zones and
# placeholders from older servers must never open a detail panel.
static func can_inspect(card: Dictionary) -> bool:
	return not card.get("faceDown", false) or (card.get("sourceZone", card.get("zone", "")) == "back" \
		and card.get("type", "CHOICE") != "CHOICE" and not str(card.get("ref", "")).is_empty())

static func clear(parent: Node) -> void:
	for child in parent.get_children():
		child.hide()
		child.queue_free()

static func place(parent: Node, child: Control, rect: Rect2) -> void:
	child.position = rect.position
	child.size = rect.size
	parent.add_child(child)

static func layer(parent: Node) -> Control:
	var child := Control.new()
	child.mouse_filter = Control.MOUSE_FILTER_IGNORE
	place(parent, child, SCREEN)
	return child

static func style(fill: Color, edge := Color.TRANSPARENT, radius := 11, width := 1) -> StyleBoxFlat:
	var box := StyleBoxFlat.new()
	box.bg_color = fill
	box.border_color = edge
	box.set_corner_radius_all(radius)
	box.set_border_width_all(width)
	return box

static func panel(parent: Node, rect: Rect2, fill: Color, edge := Color.TRANSPARENT, radius := 11) -> Panel:
	var child := Panel.new()
	child.add_theme_stylebox_override("panel", style(fill, edge, radius))
	child.mouse_filter = Control.MOUSE_FILTER_IGNORE
	place(parent, child, rect)
	return child

static func text(parent: Node, words: String, box: Rect2, points := 23, tint := ICE, strong := false, center := false) -> Label:
	var node := Label.new()
	node.text = words
	node.clip_text = true
	node.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	node.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	if center:
		node.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	node.add_theme_font_override("font", bold if strong else body)
	node.add_theme_font_size_override("font_size", points)
	node.add_theme_constant_override("line_spacing", 0)
	node.add_theme_color_override("font_color", tint)
	node.mouse_filter = Control.MOUSE_FILTER_IGNORE
	place(parent, node, box)
	while points > 16 and node.get_visible_line_count() < node.get_line_count():
		points -= 1
		node.add_theme_font_size_override("font_size", points)
	return node

static func button(parent: Node, words: String, box: Rect2, callback: Callable, accent := Color.TRANSPARENT, points := 23) -> Button:
	var node := Button.new()
	node.text = words
	node.clip_text = true
	var fill := accent if accent.a else Color("132c3d")
	var edge := fill.lightened(0.12) if accent.a else LINE
	var color := DEEP if accent.a else ICE
	node.add_theme_font_override("font", bold if accent.a else body)
	node.add_theme_font_size_override("font_size", points)
	node.add_theme_color_override("font_disabled_color", Color("8da4b4"))
	for key in ["font_color", "font_pressed_color", "font_hover_color", "font_focus_color"]:
		node.add_theme_color_override(key, color)
	node.add_theme_stylebox_override("normal", style(fill, edge))
	node.add_theme_stylebox_override("hover", style(fill.lightened(0.10), edge.lightened(0.28)))
	node.add_theme_stylebox_override("pressed", style(fill.darkened(0.16), edge))
	node.add_theme_stylebox_override("disabled", style(Color("192b39"), Color("2a424e")))
	node.add_theme_stylebox_override("focus", style(Color.TRANSPARENT, Color(ICE, 0.52), 11, 2))
	node.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	node.pressed.connect(callback)
	place(parent, node, box)
	return node

static func picture(parent: Node, texture: Texture2D, box: Rect2) -> TextureRect:
	var node := TextureRect.new()
	node.texture = texture
	node.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	node.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	node.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	node.mouse_filter = Control.MOUSE_FILTER_IGNORE
	place(parent, node, box)
	return node
