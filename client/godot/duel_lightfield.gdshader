shader_type canvas_item;
render_mode unshaded;

// Mipped samples extend the *colours* of the existing portrait. Its actual
// subject is drawn once, in the original aspect ratio, by the foreground.
uniform sampler2D portrait : source_color, filter_linear_mipmap;
uniform vec4 tint : source_color = vec4(1.0);
uniform float phase;
uniform float power;
uniform float speed;
uniform int style;

void fragment() {
	vec2 p = (UV - vec2(0.5)) * vec2(3.55555556, 2.0);
	float r = length(p);
	float a = atan(p.y, p.x + .0001);
	float theta = phase * speed;
	vec3 base = mix(vec3(.009,.012,.045), tint.rgb*.24, max(0., 1.-.58*r));
	float ray = sin(23.*a+theta*3.+.65*sin(17.*a-theta));
	float fine = pow(abs(sin(61.*a-theta*5.+sin(6.*a+theta*5.))),28.);
	float streak = (.035*ray + .06*fine) * (1.-smoothstep(.5,2.,r));
	float light = (.51+streak)*exp(-abs(r-.61)*3.1)+streak;
	if (style>0) {
		vec2 edge=vec2(p.x<0.?0.09:0.91,UV.y);
		vec3 colours=textureLod(portrait,edge,5.).rgb;
		base=mix(base,colours,.38)+tint.rgb*.07;
		light+=.18*pow(.5+.5*sin(9.*a+theta*4.),5.)*exp(-abs(r-.91)*1.9);
		if (style==3) {
			float heat=UV.y+.06*sin(13.*p.x+phase*7.)+.07*sin(19.*p.x-theta*11.);
			base+=vec3(.93,.17,.01)*pow(max(.0,heat),4.)*.43;
		}
	}
	float edges = smoothstep(.77,1.91,r);
	vec3 rgb=base+tint.rgb*light*(.32+.58*speed);
	COLOR=vec4(max(vec3(0.),rgb)*(1.-.52*edges),power);
}
