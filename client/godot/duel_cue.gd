extends Node

# A short, bounded pool; effects can overlap without cutting off the previous
# sample. Neither a new projection nor an expired timestamp seeks old audio.
const NAMES := ["play","flip","hurt","land","attack","defend","shatter","dissolve"]
const GAIN := {"land":-8.0,"flip":-6.0,"hurt":-6.0,"shatter":-5.0,"dissolve":-5.0}
var streams := {}
var voices: Array[AudioStreamPlayer] = []
var muted := false:
	set(value):
		muted=value
		if muted:
			silence()
var suspended := false
signal triggered(seq: int, cue: String)

func _ready() -> void:
	for name_key in NAMES:
		var path := "res://art/sfx/"+str(name_key)+".wav"
		if ResourceLoader.exists(path):
			streams[name_key]=load(path)
	for i in 6:
		var player := AudioStreamPlayer.new()
		voices.append(player)
		add_child(player)

func _notification(what: int) -> void:
	if what==NOTIFICATION_APPLICATION_PAUSED:
		suspended=true
		silence()
	elif what==NOTIFICATION_APPLICATION_RESUMED:
		suspended=false

static func score(event: Dictionary) -> Array:
	var length := int(event.ms)
	match event.kind:
		"play": return [[0,"play"]]
		"attack","defend": return [[0,event.kind]]
		"damage","pay":
			var beats := [[150,"flip"],[410,"land"]]
			if event.kind=="damage" and event.get("first",true):
				beats.push_front([0,"hurt"])
			return beats
		"destroy":
			match event.get("cause",""):
				"battle": return [[160,"shatter"]]
				"effect": return [[80,"dissolve"]]
		"enter": return [[roundi(length*.8),"land"]]
	return []

func pulse(event: Dictionary, last: float, now: float) -> void:
	if muted or suspended:
		return
	for cue in event.score:
		# The half-open interval prevents replay after a duplicate view. Drop
		# missed triggers following an app suspension instead of playing a burst.
		if last<cue[0] and now>=cue[0] and now-cue[0]<145:
			_play(int(event.seq),str(cue[1]))

func _play(seq: int, key: String) -> void:
	if not streams.has(key):
		return
	var active := 0
	var available: AudioStreamPlayer
	for voice in voices:
		if voice.playing:
			active+=1
		elif not available:
			available=voice
	if not available:
		return
	available.volume_db=float(GAIN.get(key,-4.0))-active*2.0
	available.stream=streams[key]
	available.play()
	triggered.emit(seq,key)

func silence() -> void:
	for voice in voices:
		voice.stop()
