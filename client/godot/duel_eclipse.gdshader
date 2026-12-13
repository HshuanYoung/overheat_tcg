shader_type canvas_item;
render_mode unshaded;

// A bounded canvas quad. Its clock belongs to this flight, independent of TIME.
uniform float phase : hint_range(0.0, 1.0);
uniform float intensity : hint_range(0.0, 1.0);
uniform float closing = 0.0;
uniform vec4 primary : source_color = vec4(1.0, 0.48, 0.09, 1.0);
uniform vec4 accent : source_color = vec4(0.18, 0.84, 1.0, 1.0);
uniform float ornaments = 1.0;

float line(float d, float half_width) {
	return 1.0 - smoothstep(half_width, half_width + max(fwidth(d), 0.002), abs(d));
}

void fragment() {
	vec2 p = (UV - 0.5) * vec2(4.0, 2.0);
	float time = phase * (1.0 - 2.0 * closing);
	float r = length(p);
	float a = atan(p.y, p.x + 0.00001);
	float open = smoothstep(0.0, 0.38, mix(phase, 1.0-phase, closing));
	float sun = mix(0.29, 0.644, open);
	float d = r - sun;
	float side = 0.5 + 0.5*sin(a - time * 2.4);
	vec3 flame = mix(accent.rgb, primary.rgb, side);
	vec3 gold = mix(primary.rgb, vec3(1.0, 0.79, 0.41), 0.46);
	vec3 glint = vec3(1.0, 0.97, 0.81);
	// Offset the dark disk. The crescent travels across the limb as the seal opens.
	vec2 shadow = p - vec2(cos(time * 3.8), sin(time * 3.8)) * (0.092 - 0.055*open);
	float crescent = smoothstep(-0.01, 0.014, length(shadow) - sun + 0.014);
	float rays = sin(57.0*a + 3.1*sin(a*9.0 + time*8.0) - time*4.3);
	rays = (0.6 + 0.4*rays) * (0.54 + 0.46*sin(109.0*a + 8.0*r + time*5.0));
	float glow = exp(-abs(d)*9.0);
	float fire = glow * (0.55 + rays*1.1) + 0.6*exp(-abs(d)*36.0);
	float rim = crescent * (1.0 - smoothstep(-0.005, 0.018, d)) + line(d, 0.003);
	float ring = line(d - 0.13, 0.0015) * 0.52 + line(d - 0.16, 0.002) * 0.28;
	float ticks = line(sin((a+time*0.25)*48.0), 0.096) * line(d - 0.10, 0.015);
	float gates = smoothstep(0.62, 0.67, cos(6.0*a - time*3.0));
	ring += gates*(line(d - 0.143, 0.004) + 0.55*line(d - 0.184, 0.0015));
	vec2 q = vec2(p.x, p.y + p.x*(0.20 - 0.24*time));
	float orbit = length(q * vec2(0.76, 3.4)) - 1.0;
	float orbit2 = length(vec2(p.x*0.89,(p.y - p.x*0.19)*2.75)) - 1.0;
	float sweep = 0.74 + 0.26*cos(a*2.0 - time*6.0);
	float loops = (line(orbit, 0.003) + 0.16*exp(-abs(orbit)*18.0)
			+ 0.50*line(orbit2, 0.002)) * smoothstep(0.51, 0.74, r) * sweep * open;
	float beam = exp(-abs(p.y)*90.0) * exp(-abs(abs(p.x)-sun)*3.0);
	float disk = 1.0 - smoothstep(-0.01, 0.01, d);
	float mist = exp(-2.4*r*r);
	loops *= ornaments * (1.0-closing);
	ticks *= 0.35 + 0.65*ornaments;
	vec3 color = vec3(0.012,0.026,0.091) + flame*fire + glint*rim + gold*(ring + ticks)
			+ mix(accent.rgb,gold,step(0.0,p.x))*loops + glint*beam;
	float alpha = max(max(disk, mist), fire*1.5 + rim + ring + ticks + loops + beam);
	alpha = max(alpha, (1.0-closing) * (0.84 - 0.16*r));
	alpha *= (1.0 - smoothstep(0.88, 1.0, abs(p.y))) * (1.0 - smoothstep(1.45, 1.98, abs(p.x)));
	COLOR = vec4(color, clamp(alpha, 0.0, 1.0) * intensity);
}
