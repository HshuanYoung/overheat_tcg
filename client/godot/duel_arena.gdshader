shader_type spatial;
render_mode unshaded, cull_disabled;

uniform float lobby = 1.0;
uniform float motion = 1.0;
uniform vec2 center = vec2(0.);

float stroke(float x, float r) {
	return 1.0 - smoothstep(r, r + max(.0001, fwidth(x)), abs(x));
}

void fragment() {
	vec2 uv = (UV - 0.5) * 28.0;
	vec2 p = uv - center;
	float radius = length(p);
	float angle = atan(p.y, p.x);
	float clock = TIME * motion;
	float rings = stroke(radius - 3.8, .009) + stroke(radius - 4.1, .012)
			+ stroke(radius - 4.45, .005) + stroke(radius - 5.48, .009);
	float marks = stroke(sin(angle * 80.0), .105) * stroke(radius - 4.28, .08);
	float orbit = stroke(radius - 4.54, .026) * smoothstep(.48, .96, cos(5.0 * angle - clock * .24));
	float shadow = smoothstep(0., 7., radius);
	vec3 tint = mix(vec3(.046, .173, .205), vec3(.011, .037, .067), shadow);
	tint += mix(vec3(.05,.15,.18), vec3(.32,.24,.10),lobby) * exp(-radius*.4);
	tint += mix(vec3(.14,.48,.48), vec3(.91,.70,.25), lobby) *
			(rings*.30 + marks*.42 + orbit*.65) * (0.48 + .52*lobby);
	vec2 g = fract(uv * 0.92 + .5) - .5;
	tint += vec3(.015,.026,.03) * stroke(min(abs(g.x), abs(g.y)),.003) * (1.0-lobby);
	float stars = fract(sin(dot(floor(uv * 3.), vec2(27.33,75.77))) * 4287.75);
	float sparkle = .66 + .34 * sin(stars * 60. + clock * 1.1);
	tint += vec3(.74,.77,.58)*step(.78,stars)*stroke(length(fract(uv * 3.)-.5), .011)*sparkle;
	tint += vec3(.22,.115,.04) * lobby * smoothstep(1., 10., uv.x - uv.y);
	if (lobby < 0.5) {
		vec2 xy = (SCREEN_UV - vec2(0.5, 0.463)) * vec2(1.77778, 1.0);
		float d = length(xy);
		float line = stroke(d - 0.693, .008) + stroke(d - .677, .001);
		float ticks = stroke(sin(atan(xy.y,xy.x)*108.),.09)*stroke(d-.654,.009);
		float seams = stroke(fract((xy.y+.09)*3.5)-.5,.001)
			+ stroke(fract((xy.x+xy.y)*2.)-.5,.001);
		vec3 base = mix(vec3(.065,.153,.245),vec3(.215,.093,.113),step(xy.y,0.0));
		base *= 1.42 - smoothstep(.21,1.03,d)*.94;
		base += vec3(.32,.27,.17) * line * .28 + ticks * .15 + .038 * seams;
		tint = base + vec3(.075,.068,.064) * stroke(d-.15,.003);
	}
	ALBEDO = tint;
}
