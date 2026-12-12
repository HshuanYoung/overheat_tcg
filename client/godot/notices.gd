extends SceneTree

# Generate notices from the exact editor used for the build.
func _initialize() -> void:
	var output := FileAccess.open("res://NOTICES.txt", FileAccess.WRITE)
	if not output:
		quit(1)
		return
	output.store_line("Godot Engine\n" + Engine.get_license_text())
	for dependency in Engine.get_copyright_info():
		output.store_line("\n" + dependency.name)
		for part in dependency.parts:
			for copyright in part.copyright:
				output.store_line("Copyright " + copyright)
			output.store_line("License: " + part.license)
	var licenses := Engine.get_license_info()
	for name in licenses:
		output.store_line("\n" + name + "\n" + licenses[name])
	output.close()
	quit()
