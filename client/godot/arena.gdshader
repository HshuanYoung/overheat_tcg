shader_type spatial;
render_mode unshaded, cull_disabled;

float line(float x, float width) {
	return 1.0 - smoothstep(width, width + fwidth(x), abs(x));
}

void fragment() {
	vec2 p = (UV - 0.5) * 26.0;
	float d = length(p);
	float a = atan(p.y, p.x);
	vec3 ink = vec3(0.017, 0.043, 0.074);
	vec3 color = mix(ink, vec3(0.039, 0.206, 0.238), exp(-d*d*0.043));
	vec2 grid = abs(fract(p * 0.78) - 0.5);
	color += vec3(0.011, 0.016, 0.020) * line(min(grid.x, grid.y), 0.001);
	float rings = line(d-2.86, .009) + line(d-4.00, .012) + line(d-4.55, .007);
	float index = line(sin(a*80.0), 0.11) * line(d-4.30, 0.070);
	float arc = line(d-3.88, 0.022) * smoothstep(0.0, 0.20, sin(6.0*a + 0.1*TIME));
	float marks = line(sin(a*8.0), .012) * line(d-4.30, .20);
	color += vec3(.23, .67, .68) * (.32*rings + .18*index + .45*arc + .30*marks);
	float dust = fract(sin(dot(floor(p * 5.0), vec2(73.23, 42.13))) * 12094.64);
	color += vec3(.16, .30, .28) * step(.955, dust) * line(length(fract(p * 5.0) - .5), .012);
	ALBEDO = color;
}
