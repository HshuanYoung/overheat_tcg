import * as T from 'three';
import {figure} from './figure.mjs';
import {addSakura} from './sakura.mjs';

const {sin,cos,PI,pow,abs,min,max,sqrt,exp}=Math;
const V=T.Vector3, C=T.Color, tau=2*PI;
const clamp=x=>min(1,max(0,x));
const smooth=(a,b,x)=>{let k=clamp((x-a)/(b-a));return k*k*(3-2*k)};
let seed=187113;
function rand(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
const scene=new T.Scene(),cam=new T.PerspectiveCamera(35,16/9,10,13000);
const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'});
renderer.setSize(1920,1080);
renderer.outputColorSpace=T.SRGBColorSpace;
scene.background=new C(0x342d69);
const clock={value:0},updates=[];
const light=new T.DirectionalLight(0xffedfb,2.72);
light.position.set(5,6,3);
scene.add(light,new T.HemisphereLight(0xffe3f8,0x887ada,1.93));
const moon=new V(798,247,-950);

const noises=`
 float hash(vec2 p){p=fract(p*vec2(.1031,.1077));p+=dot(p,p.yx+19.19);return fract(p.x*p.y);}
 float noise(vec2 p){
   vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
   return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.)),f.x),f.y);
 }
 float fbm(vec2 p){
    float f=0.,s=.5;
    for (int i=0;i<6;i++){f+=noise(p)*s;p=mat2(1.92,-.63,.63,1.92)*p+3.13;s*=.52;}
    return f;
 }`;
function plane(w,h,vertex,fragment,uniforms={},extra={}){
 const mesh=new T.Mesh(new T.PlaneGeometry(w,h),new T.ShaderMaterial({
   uniforms:{time:clock,...uniforms},vertexShader:'varying vec2 coord;varying vec3 world;void main(){coord=uv;world=(modelMatrix*vec4(position,1.)).xyz;'+
     vertex+'gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}',
   fragmentShader:`varying vec2 coord;varying vec3 world;uniform float time;`+noises+fragment,
   ...extra
 }));
 scene.add(mesh);return mesh;
}
function landscape(){
 const sky=plane(17900,10800,'',`
 void main(){
   vec2 uv=world.xy/3200.;
   vec3 base=mix(vec3(.88,.55,.75),vec3(.096,.096,.3),smoothstep(-.36,.58,uv.y));
   base=mix(base,vec3(.021,.029,.16),smoothstep(.38,1.25,uv.y));
   float n=fbm(uv*vec2(3.,10.)+vec2(time*.027,0.));
   float wisps=fbm(uv*vec2(6.,29.)+2.*n);
   float haze=pow(max(0.,n-.16),1.9)*.93+smoothstep(.47,.77,wisps)*.17;
   base+=vec3(.43,.22,.51)*haze;
   float galaxy=exp(-pow(abs(uv.y+.51*uv.x-.35)*2.7,2.))*n*wisps;
   base+=vec3(.29,.31,.69)*galaxy;
   vec2 p=uv*134.;
   vec2 q=floor(p);
   float star=hash(q);
   float a=length(fract(p)-.5);
   base+=step(.938,star)*vec3(.75,.63,.84)*exp(-a*29.)*(.74+.26*sin(time*3.+star*313.));
   gl_FragColor=vec4(base,1.);
 }`);
 sky.position.set(0,0,-5500);sky.renderOrder=-55;
 const lunar=plane(1910,1910,'',`
 void main(){
   vec2 p=(coord-.5)*4.9;
   float r=length(p);
   float haze=exp(-1.55*r*r);
   float inside=1.-smoothstep(.994,1.002,r);
   float craters=fbm(p*5.)*.39+fbm(p*23.)*.18;
   float crescent=smoothstep(.91,1.03,length(p+vec2(.33,-.16)));
   vec3 moon=mix(vec3(.58,.57,.88),vec3(1.,.97,.9),crescent);
   moon+=.18*craters+.18*smoothstep(.72,1.,r);
   float ring=exp(-abs(r-1.113)*310.)*.58+exp(-abs(r-1.122)*420.)*.22;
   float glow=exp(-abs(r-1.)*12.)*.6+ring;
   float clouds=.32*smoothstep(.42,.79,fbm(p*vec2(2.,9.)+vec2(time*.07,3.)));
   vec3 c=mix(vec3(.92,.79,1.),moon,inside)+glow;
   gl_FragColor=vec4(c,max((.92-clouds)*inside,min(1.,glow+.76*haze)));
 }`,{},{transparent:true,depthWrite:false});
 lunar.position.copy(moon);lunar.renderOrder=-24;
 for(let i=0;i<5;i++){
   const z=-4000+i*590;
   const h=plane(15000,1780,'',`
   void main(){
     float x=world.x*.00064+world.z*.0034;
     float n=fbm(vec2(x*2.,.32))+.27*fbm(vec2(x*12.,3.));
     float h=.53+.28*n-.15*exp(-pow(abs(world.x-1260.)/1330.,2.));
     float d=h-coord.y;
     if(d<0.||world.y< -365.)discard;
     vec3 col=mix(vec3(.08,.07,.24),vec3(.46,.4,.73),(-world.z-1600.)/2700.);
     col=mix(col,vec3(.81,.6,.84),smoothstep(0.,.22,d)*.69);
     gl_FragColor=vec4(col,1.);
   }`);
   h.position.set(0,-330-58*i,z);
 }
 const water=plane(12000,10000,'',`
 void main(){
   vec2 p=world.xz;
   vec2 uv=p*vec2(.0031,.019)+vec2(.1,.13)*time;
   float wave=fbm(uv)+.25*noise(p*.062+time*.43);
   float distanceToLight=abs(world.x-614.+.24*world.z+520.*(wave-.54));
   float sheen=exp(-distanceToLight*.006);
   vec3 c=mix(vec3(.065,.056,.22),vec3(.34,.31,.61),wave);
   c+=vec3(.23,.195,.34)*smoothstep(.43,.84,wave);
   c+=vec3(.97,.78,.78)*sheen*(.28+.57*smoothstep(.55,.76,wave));
   float ring=length(p-vec2(30.,-48.));
   float r=ring-265.*time;
   c+=vec3(.52,.33,.77)*smoothstep(.76,1.,cos(.09*r+1.65*wave))*exp(-abs(r)*.011);
   gl_FragColor=vec4(c,1.);
 }`);
 water.rotation.x=-PI/2;water.position.set(0,-365,-1270);water.renderOrder=-54;water.material.depthWrite=false
}

// Additive, depth-tested sprites provide soft optical diffusion around highlights.
const soft=new T.TextureLoader();
function spriteTexture(flare){
 const c=document.createElement('canvas');c.width=c.height=256;
 const g=c.getContext('2d'),img=g.createImageData(256,256);
 for(let i=0;i<65536;i++){
  const x=(i%256-128)/128,y=(Math.floor(i/256)-128)/128,r=sqrt(x*x+y*y);
  let a=exp(-6*r*r)*.64+.36*exp(-r*29);
  if(flare)a=exp(-r*8)*.48+exp(-abs(x)*72-abs(y)*4)+exp(-abs(y)*72-abs(x)*4);
  img.data.set([255,255,255,255*clamp(a)],4*i);
 }
 g.putImageData(img,0,0);
 return new T.CanvasTexture(c)
}
const fog=spriteTexture(false),spark=spriteTexture(true);
function halo(pos,size,col,strength,flare=false){
 const node=new T.Sprite(new T.SpriteMaterial({map:flare?spark:fog,color:col,opacity:strength,
   transparent:true,depthWrite:false,blending:T.AdditiveBlending}));
 node.position.copy(pos);node.scale.set(size,size,1);scene.add(node);node.renderOrder=6;return node
}
function atmosphere(){
 for(let i=0;i<61;i++){
   const p=new V(rand()*4500-2250,-286+rand()*158,-680-rand()*700);
   const node=halo(p,290+rand()*690,i%2?0x875cdb:0xe395d1,.12);
   node.scale.y*=.25;
   const x=p.x;updates.push(t=>{node.position.x=x+38*t})
 }
 for(let i=0;i<340;i++){
   const p=new V(rand()*2730-1365,rand()*1310-530,rand()*1110-720);
   const x=p.x,y=p.y;
   const node=halo(p,4+rand()**3*36,i%5?0xffd0cc:0xbacaff,.7,i%4===0);
   const a=rand()*4,b=rand()*9;
   updates.push(t=>{
     node.position.x=x+t*(25+b*6)+9*sin(t*3+a);
     node.position.y=y+23*sin(t*2+a)+b*t;
     node.material.opacity=.24+.64*(.5+.5*sin(3*t+b))
   })
 }
 halo(new V(-614,369,-310),1090,0xec9dce,.32);
 halo(new V(445,360,-410),1440,0xa8b9ff,.27);
}
function wind(){
 // Cupped petal mesh. The split tip, curled rim and taper catch moonlight as it tumbles.
 const geo=new T.PlaneGeometry(1,1,10,13),pos=geo.attributes.position,colors=[];
 for(let i=0;i<pos.count;i++){
   const x=2*pos.getX(i),y=pos.getY(i)+.5;
   const w=pow(max(0,sin(PI*y)),.53)*(.26+.25*y);
   pos.setXYZ(i,x*w,y-.5-.16*(1-abs(x))*pow(y,7),.16*x*x-.26*y*y+.08*y*x);
   const col=new C(0xec69a2).lerp(new C(0xffeff5),clamp(.18+.9*y-.19*abs(x)));
   colors.push(col.r,col.g,col.b)
 }
 geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 geo.computeVertexNormals();
 const data=[];
 const n=446;
 const flowers=new T.InstancedMesh(geo,new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true,roughness:.67,
    emissive:0xff7fba,emissiveIntensity:.2}),n);
 flowers.frustumCulled=false;scene.add(flowers);
 const temp=new T.Object3D();
 for(let i=0;i<n;i++){
   data.push({x:rand()*3100-2050,y:rand()*1600-560,z:rand()*1350-871,s:6+22*pow(rand(),2),k:rand(),r:rand()*tau});
 }
 updates.push(t=>{
   for(let i=0;i<n;i++){
    const q=data[i],a=t*(3+q.k)+q.r;
    let x=q.x+(t-.4)*(272+q.k*190)+41*sin(a),y=q.y-136*t+65*cos(a*.81),z=q.z+65*sin(a*.7);
    if(i<132){
     const u=q.k*tau+t*1.98-.54*sin(t*3.3);
     x=cos(u)*(564+92*sin(q.r));z=sin(u)*350-84;
     y=-191-.23*x+63*cos(q.r)+73*sin(2*u+t*2.7)+180*smooth(1.18,2.4,t);
    }
    if(i>=410){
      const k=i-410;
      // Two crosswinds carry nearby petals through the lens before and after the reveal.
      let life=(t-(k%2?1.81:.03)-q.k*.46)*1.68;
      x=-515+life*1070;
      y=52+152*sin(q.r)+155*life-128*life*life;
      z=(k%2?974:643)-119*q.k;
      if(k%4===1)y+=119;
    }
    const guard=smooth(104,213,Math.hypot(x+10,y-174));
    const s=i>=410 ? q.s*1.63*smooth(48,122,Math.hypot(x+8,y-112)) : q.s*(z>90?.06+.94*guard:1);
    temp.position.set(x,y,z);temp.scale.setScalar(s);
    temp.rotation.set(a*1.43,q.r+a*.88,1.3+a*.69);
    temp.updateMatrix();flowers.setMatrixAt(i,temp.matrix)
   }
   flowers.instanceMatrix.needsUpdate=true
 });
}
function trail(){
 for(let j=0;j<4;j++){
   const geo=new T.PlaneGeometry(1,1,138,1);
   const mesh=new T.Mesh(geo,new T.ShaderMaterial({
    uniforms:{alpha:{value:0},tint:{value:new C(j%2?0xe3c0ff:0xffc9db)}},
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 v;uniform float alpha;uniform vec3 tint;void main(){
       gl_FragColor=vec4(tint,alpha*pow(sin(3.14159*v.x),.62)*exp(-abs(v.y-.5)*8.));}`,
    depthWrite:false,transparent:true,blending:T.AdditiveBlending,side:T.DoubleSide
   }));
   scene.add(mesh);mesh.frustumCulled=false;
   updates.push(t=>{
    const arr=geo.attributes.position;
    for(let i=0;i<arr.count;i++){
     const u=i%139/138,v=Math.floor(i/139)-.5;
     const a=u*5.65+2.9*t+1.2+.03*j;
     const x=790*cos(a),y=-166-.21*x+24*j+86*sin(2*a+t*2.7)+156*smooth(1.28,2.3,t);
     arr.setXYZ(i,x,y+v*(j===0?58:8),sin(a)*383-25)
    }
    arr.needsUpdate=true;
    mesh.material.uniforms.alpha.value=smooth(.37,1.17,t)*smooth(2.28,1.72,t)*.83
   })
 }
}
function glint(fuka){
 const nodes=[halo(new V(),202,0xffdadf,.85),halo(new V(),214,0xfff7ec,1,true),halo(new V(),760,0xffc5ed,1)];
 nodes[2].scale.y=15;
 updates.push(t=>{
   const s=smooth(.67,1.55,t);
   const p=fuka.sparkle(169+s*579);
   nodes.forEach((n,i)=>{
     n.position.copy(p);n.position.z+=12;
     n.material.rotation=i===2?-.33:t;
     n.material.opacity=(i===2?.74:1.1)*pow(max(0,sin(PI*s)),.48)
   })
 });
}
function bank(){
  // Rock and grass silhouettes under the overhanging tree.
  const stone=new T.DodecahedronGeometry(1,0);
  for(let i=0;i<72;i++){
    const mesh=new T.Mesh(stone,new T.MeshStandardMaterial({flatShading:true,
      color:new C(0x282045).lerp(new C(0x130f35),rand()),roughness:.94}));
    const z=rand()*710-466,x=-1194+rand()*410;
    const scale=34+83*rand();
    mesh.scale.set(scale*1.29,scale*.63,scale*.73);
    mesh.position.set(x,-368-34*rand(),z);mesh.rotation.y=rand()*6;scene.add(mesh)
  }
  const blades=new T.BufferGeometry(),points=[],tones=[];
  for(let i=0;i<360;i++){
    const x=-1095+233*rand(),z=-340+525*rand(),h=38+rand()*72,w=4+rand()*11;
    points.push(x,-352,z,x+w,-352,z,x+rand()*104,-352+h,z+4);
    const c=new C(0x28204c).lerp(new C(0x644881),rand());
    tones.push(.01,.01,.04,.01,.01,.04,c.r,c.g,c.b)
  }
  blades.setAttribute('position',new T.Float32BufferAttribute(points,3));
  blades.setAttribute('color',new T.Float32BufferAttribute(tones,3));
  scene.add(new T.Mesh(blades,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true})));
}
const film=new T.Scene(),quadCamera=new T.OrthographicCamera(-1,1,1,-1,0,1);
const pixels=new T.FramebufferTexture(1920,1080);
pixels.magFilter=pixels.minFilter=T.LinearFilter;
film.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
  uniforms:{source:{value:pixels},time:clock},
  vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:`
  uniform sampler2D source;
  uniform float time;
  varying vec2 v;
  void main(){
    vec3 col=texture2D(source,v).rgb;
    float edge=smoothstep(.20,.65,distance(v,vec2(.5,.57)));
    vec3 glow=vec3(0.), blur=vec3(0.);
    for(int i=0;i<16;i++){
      float a=float(i)*2.3999632;
      vec2 delta=vec2(cos(a),sin(a))*vec2(.5625,1.)*sqrt((float(i)+.35)/16.);
      vec3 s=texture2D(source,v+delta*.058).rgb;
      glow+=s*s*s*s;
      blur+=texture2D(source,v+delta*.0035).rgb;
    }
    col=mix(col,blur/16.,edge*.70);
    col+=glow*.012;
    col*=1.-edge*.39;
    col+=vec3(.035,.012,.029)*edge;
    col+=vec3(.13,.072,.085)*exp(-pow(abs(time-1.17)*7.,2.));
    gl_FragColor=vec4(col,1.);
  }`
})));
window.prepare=async url=>{
 const tex=await soft.loadAsync(url);
 tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=8;
 landscape();atmosphere();
 const fuka=figure(scene,tex);
 updates.push(fuka.sample,addSakura(T,scene));wind();trail();glint(fuka);bank();
};
window.capture=t=>{
 clock.value=t;
 const k=1-pow(1-clamp(t/1.62),2.3);
 const close=smooth(1.46,2.4,t);
 const height=484+469*k-45*close;
 const aim=new V(-18+86*k-18*close,143-154*k+11*close,0);
 const yaw=-.233+.332*k+.031*close;
 const radius=899+k*571-57*close;
 cam.position.set(aim.x+radius*sin(yaw),aim.y+84-62*k,aim.z+radius*cos(yaw));
 cam.fov=2*Math.atan(height/(2*radius))*180/PI;cam.updateProjectionMatrix();
 cam.lookAt(aim);cam.rotateZ(.122*(1-k)-.028*sin(3.46*t));
 updates.forEach(run=>run(t));
 renderer.render(scene,cam);
 renderer.copyFramebufferToTexture(pixels);
 renderer.render(film,quadCamera);
 return renderer.domElement.toDataURL('image/jpeg',.98)
};
