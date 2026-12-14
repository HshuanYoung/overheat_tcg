// Custom, front-facing relief. All control points use the original 768 x 1072
// illustration as the registration plane. Depth is measured towards the camera.
import * as T from 'three';
const {sin,cos,exp,pow,max,min,sqrt,PI,abs} = Math;
const V = T.Vector3;
const clamp = x => max(0,min(1,x));
const bulb = (x,y,cx,cy,w,h) => exp(-(((x-cx)/w)**2+((y-cy)/h)**2));
const smooth=(x)=>clamp(x)**2*(3-2*clamp(x));
const place=(x,y,z)=>new V((x-384)*(1-z/1460),(380-y)*(1-z/1460),z);

// Create a tight indexed mesh, with a fine mask only for the subpixel contour.
// Positions at the registration camera project to the same UV on every layer.
function surface(map,outline,rect,shape,step=4,holes=''){
  const [x0,y0,x1,y1]=rect;
  const W=Math.ceil((x1-x0)/step),H=Math.ceil((y1-y0)/step);
  const mask=document.createElement('canvas');
  mask.width=(x1-x0)*2;mask.height=(y1-y0)*2;
  const ctx=mask.getContext('2d');
  ctx.setTransform(2,0,0,2,-2*x0,-2*y0);
  ctx.fillStyle='white';ctx.fill(new Path2D(outline));
  if(holes){ctx.globalCompositeOperation='destination-out';ctx.fill(new Path2D(holes))}
  const alpha=new T.CanvasTexture(mask);
  const pos=[],tex=[],cut=[],tri=[];
  const path=new Path2D(outline);
  ctx.resetTransform();ctx.lineWidth=step*2;
  for(let j=0;j<=H;j++)for(let i=0;i<=W;i++){
    const u=i/W,v=j/H,x=x0+(x1-x0)*u,y=y0+(y1-y0)*v;
    const [z,tx=x,ty=y]=shape(x,y);
    pos.push(...place(x,y,z).toArray());
    tex.push((tx+.5)/768,1-(ty+.5)/1072);cut.push(u,1-v);
    if(i<W&&j<H){
      const k=j*(W+1)+i;
      if(ctx.isPointInPath(path,x+step*.5,y+step*.5)||ctx.isPointInStroke(path,x+step*.5,y+step*.5))
        tri.push(k,k+W+1,k+1,k+1,k+W+1,k+W+2);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(tex,2));
  geo.setAttribute('cut',new T.Float32BufferAttribute(cut,2));
  geo.setIndex(tri);geo.computeVertexNormals();
  const mat=new T.ShaderMaterial({
    uniforms:{art:{value:map},mask:{value:alpha},time:{value:0}},side:T.DoubleSide,
    vertexShader:`
      attribute vec2 cut;
      varying vec2 paper, edge;
      varying vec3 n,p;
      void main(){
        paper=uv;edge=cut;
        n=normalize(normalMatrix*normal);
        vec4 v=modelViewMatrix*vec4(position,1.);
        p=-v.xyz;
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader:`
      uniform sampler2D art,mask;
      uniform float time;
      varying vec2 paper,edge;
      varying vec3 n,p;
      void main(){
        float a=texture2D(mask,edge).a;
        if(a<.35)discard;
        vec3 normal=normalize(n),view=normalize(p);
        vec3 c=texture2D(art,paper).rgb;
        #ifdef BROCADE
          // Continue the fabric behind the swinging locks. Crossfade the
          // two samples so the flowers keep their shape across the fold.
          vec2 xy=vec2(405.,292.)+vec2(465.,508.)*vec2(edge.x,1.-edge.y);
          float top=1.-smoothstep(489.,513.,xy.y);
          vec2 fold=vec2(661.+.3*(xy.x-540.),xy.y);
          c=mix(c,texture2D(art,vec2(fold.x/768.,1.-fold.y/1072.)).rgb,top);
        #endif
        float key=dot(normal,normalize(vec3(0.8,0.9,0.23)));
        float rim=pow(1.-abs(dot(view,normal)),2.);
        float flare=exp(-pow(abs(paper.x-time*.72+.31+paper.y*.23)*8.,2.));
        c*=vec3(.97,.94,1.03)*(.97+.18*key);
        c+=vec3(.04,.067,.13)*max(0.,-key);
        c+=vec3(1.,.66,.79)*rim*max(0.,key)*.9;
        c+=vec3(1.,.68,.48)*flare*(.08+.33*max(0.,key));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  });
  const mesh=new T.Mesh(geo,mat);
  mesh.frustumCulled=false;
  return mesh;
}

// Flexible sections use weighted bend and torsion from the attachment point.
function bend(mesh,weights){
  const attr=mesh.geometry.attributes.position;
  const rest=attr.array.slice();
  return t=>{
    for(let i=0;i<attr.count;i++){
      const k=i*3,x=rest[k],y=rest[k+1],z=rest[k+2];
      const [dx,dy,dz]=weights(x,y,z,t);
      attr.setXYZ(i,x+dx,y+dy,z+dz);
    }
    attr.needsUpdate=true;
  }
}

export function figure(scene,texture){
  const actor=new T.Group();scene.add(actor);
  const head=new T.Group();
  const pivot=place(394,266,34);
  actor.add(head);head.position.copy(pivot);
  const follow=[];
  const part=(mesh,onHead=false)=>{
    const node=onHead?head:actor;
    if(onHead)mesh.position.sub(pivot);
    node.add(mesh);follow.push(t=>{mesh.material.uniforms.time.value=t});
    return mesh;
  };
  const skull=(x,y)=>{
    const dx=(x-372)/116,dy=(y-147)/134;
    return 18+97*sqrt(max(.03,1-dx*dx-dy*dy))+
      13*bulb(x,y,351,204,65,55)+16*bulb(x,y,332,224,10,18)
      +6*bulb(x,y,426,115,28,24)+11*bulb(x,y,369,81,81,47);
  };
  // Neck, shoulder, bodice and front sleeve form the continuous support surface.
  const edgeY=x=>x<116?545+x*.68:641+(x-135)*.438-(x-135)**2*.000183;
  const trimZ=x=>109+12*sin((x-122)/400);
  const body=(x,y)=>10+51*bulb(x,y,353,358,77,75)+43*bulb(x,y,239,408,62,65)
      +40*bulb(x,y,369,252,64,73)+12*bulb(x,y,417,448,113,157)
      +64*bulb(x,y,299,525,140,73)+24*bulb(x,y,317,733,154,160)
      +12*sin(.012*x+.018*y)*smooth((y-618)/156);
  // A connected surface along the hands, sleeve and lower garment prevents
  // parallax at the edges shared by two pieces of the same printed pattern.
  const robe=part(surface(texture,`
    M338 284 Q388 252 454 220 L479 270 L505 337 Q529 415 489 506
    L505 594 Q567 647 528 716 L486 701 L506 749
    Q684 811 777 818 Q888 845 942 873 Q853 885 777 869
    L935 1094 L265 1131 C228 1041 180 837 241 699
    L155 655 Q109 687 108 638 Q63 644 44 611
    L-81 512 Q-91 497 -68 477 L76 573 Q96 549 140 533
    Q148 517 165 502 Q174 461 194 457 Q161 407 234 377 L287 351
    Q306 311 335 295 Z`,
    [-108,203,959,1150],(x,y)=>{
      let u=x,v=y;
      if(x<0){
        let q=-x%64;
        u=min(q,64-q);
        v+=(u-x)*.687;
      }
      if(x>755){
        u=755-(x-755)*.46;
        v+=edgeY(u)-edgeY(x);
      }
      const field=exp(-pow(abs(y-edgeY(x))/53,2))*smooth((x-121)/101);
      const grip=115*bulb(x,y,90,594,112,92)+27*bulb(x,y,167,517,126,54);
      const z=max(body(x,y),grip,field*trimZ(x),109*smooth((56-x)/97));
      return [z,u,min(v,1069)];
    },3,`M153 591 L183 551 L217 573 L163 590 Z`));
  follow.push(bend(robe,(x,y,z,t)=>{
    const a=smooth((x+130)/260)*smooth((y+398)/75)*smooth((-y-44)/121);
    return [2*a*sin(t*4),a*5*sin(t*5-x*.023),a*11*cos(t*5-x*.021)]
  }));
  // Long locks behind the neck; each one has its own attachment and bend.
  const left=part(surface(texture,`
    M321 243 C278 266 275 277 216 267 Q108 262 52 332
    Q39 369 71 390 C10 363 23 282 67 264 Q32 247 6 279
    C2 231 72 201 164 222 C120 172 90 182 66 220 C87 139 176 196 199 220
    Q244 236 276 196 L318 185 Z`,
    [-5,148,341,401],(x,y)=>[13+36*smooth((x-143)/124)+16*sin(x*.017)+11*sin(y*.06)],4,
    'M48 334 Q68 287 119 280 Q65 306 48 349 Z'),true);
  follow.push(bend(left,(x,y,z,t)=>{
    const a=smooth((-x-65)/280),w=5*t+x*.011;
    return [-7*a*sin(w),a*(21*sin(w)-7*cos(w*1.4)),a*46*cos(w*.83)]
  }));
  const tail=part(surface(texture,`
    M447 198 C514 226 496 295 563 319 C632 341 693 414 598 476
    Q616 442 616 411 Q596 344 565 366 Q610 483 466 485 L436 490
    C484 401 398 349 424 268 Z`,
    [390,189,680,505],(x,y)=>[22+39*bulb(x,y,487,346,49,129)+12*sin((x-y*.38)/17)],3));
  follow.push(bend(tail,(x,y,z,t)=>{
    const a=smooth((x-64)/167),w=t*4.8-x*.016;
    return [7*a*cos(w),9*a*sin(w),31*a*sin(w+.74)]
  }));
  // Broad obi, widening into a wind-blown loop beyond the print's right edge.
  const obi=part(surface(texture,`
    M415 477 Q539 478 563 409 Q598 375 624 360 Q695 327 751 368
    C811 417 808 537 864 548 C833 672 718 797 543 650
    L494 655 L421 530 Z`,
    [405,292,870,800],(x,y)=>{
      const u=x<552?x:552+(x-552)*.68;
      return [-52+19*sin(x*.021+y*.009)-48*bulb(x,y,748,569,108,151),
        u,y>632?632+(y-632)*.51:y];
    },4));
  obi.material.defines={BROCADE:1};
  follow.push(bend(obi,(x,y,z,t)=>{
    const a=smooth((x-116)/386),w=t*4.9-x*.012;
    return [65*a-18*a*sin(w),46*a*sin(w)+13*a*sin(2*w),71*a*cos(w)]
  }));
  // Loose lower lock follows the underside of the sleeve, behind the wrist.
  const under=part(surface(texture,`
    M246 590 Q255 644 219 682 C159 726 128 775 136 838
    Q94 795 141 727 C88 764 67 864 120 914 Q17 844 95 721
    Q-22 787 8 868 C-55 756 75 671 143 633 L190 581 Z`,
    [-171,551,286,958],(x,y)=>{
      const flow=x*.021+y*.015;
      return [-51+28*sin(flow*1.9)+22*cos(flow*3.71),123+19*sin(flow*1.25),713+min(56,(y-590)*.245)+6*cos(flow*2)];
    },4));
  follow.push(bend(under,(x,y,z,t)=>{
    const a=smooth((-y-247)/280);
    return [18*a*cos(4*t+y*.013),9*a*sin(t*3),21*a*sin(t*5+x*.018)]
  }));
  // Head is pivoted under the ear. Eye, hair ornament and lip areas keep their own depth.
  part(surface(texture,`
    M227 144 Q249 119 266 89 Q287 35 346 28 Q382 10 423 32
    C493 55 510 126 494 202 Q511 252 489 262 L459 280
    Q462 257 457 235 C418 259 372 279 339 274
    Q310 245 298 220 Q243 185 259 141 L246 148 Z`,
    [215,4,527,303],(x,y)=>[skull(x,y)],2),true);
  // Segmented silk ribbon, fluttering from the shoulder.
  const lock=part(surface(texture,`
    M270 251 Q267 283 318 292 Q320 263 444 270
    Q405 338 345 303 Q307 301 302 347 Q228 387 177 334
    Q239 351 284 313 Q249 295 263 251 Z`,
    [158,239,455,393],(x,y)=>[body(x,y)+11+15*sin(x*.019)],3));
  follow.push(bend(lock,(x,y,z,t)=>{
    const a=smooth((-x-63)/128);
    return [0,a*8*cos(t*5+x*.017),7*a*sin(t*5+x*.02)]
  }));
  // Thin loose strands on either side of the face.
  function strand(coords,radius,col,parent=actor){
    const points=coords.map(([x,y,z])=>place(x,y,z));
    if(parent===head)points.forEach(v=>v.sub(pivot));
    const g=new T.TubeGeometry(new T.CatmullRomCurve3(points),34,radius,6,false);
    const m=new T.Mesh(g,new T.MeshBasicMaterial({color:col}));
    parent.add(m);
  }
  for(let j=0;j<5;j++){
    const a=j*6;
    strand([[304,204,36],[225,244+a,-2],[72,229+a*.7,-24],[7-a,271+a*2,-12],[48,331+a*2,-21]],.51-j*.08,j%2?0xffdfc7:0xc38e88,head);
    strand([[425,269,45],[544,322+a,17],[641+a,381,9],[638+a*.6,449,-9],[575,483+a*.65,-10],[508+a,479,2]],j===1?1.22:.53,j%2?0x9b6a63:0xffdcc5);
  }
  for(let i=0;i<3;i++){
    strand([[352,80,111],[278,75+i*6,27],[225+i*8,63+7*i,12],[197+3*i,27+3*i,18],[218,6-i*3,16]],.41-i*.122,0xe7ac90,head);
  }
  for(let i=0;i<9;i++){
    const u=i*2.32;
    strand([[176,623,-41],[118+u,691,-28],[64+u,751,-45],[63+u,854,-24],[137,917+u,-18]],
      i===1?1.8:.58,i%2?0xd59893:0x8f606f);
  }
  // A real curved braid looping behind the hair clip.
  for(let s=0;s<2;s++){
    let geo=new T.PlaneGeometry(1,1,54,4);
    let silk=new T.Mesh(geo,new T.MeshStandardMaterial({color:s?0xb8a7eb:0x60529a,roughness:.45,metalness:.19,side:T.DoubleSide}));
    silk.frustumCulled=false;actor.add(silk);
    follow.push(t=>{
      const attr=geo.attributes.position;
      for(let i=0;i<attr.count;i++){
        const u=i%55/54,v=(Math.floor(i/55)/4-.5)*(15-8*u),w=7.3*u+t*3.71+s*2;
        const pos=place(468+335*u+sin(w)*45*u,207-(s?92:131)*u-u*65*cos(w*.9)+v*cos(w),
          -25-114*u+u*82*sin(w*.65)+v*sin(w));
        attr.setXYZ(i,pos.x,pos.y,pos.z)
      }
      attr.needsUpdate=true;geo.computeVertexNormals()
    })
  }
  // Small specular catchlights, attached in local space to the same head pivot.
  for(const [x,y] of [[317,188],[393,210]]){
    const m=new T.Mesh(new T.SphereGeometry(1,12,6),new T.MeshBasicMaterial({color:0xffede8,
        transparent:true,depthWrite:false,blending:T.AdditiveBlending}));
    m.position.copy(place(x,y,skull(x,y)+4)).sub(pivot);head.add(m);
    follow.push(t=>{
      const s=exp(-(((t-.57)/.24)**2))+.6*exp(-(((t-1.72)/.21)**2));
      m.material.opacity=.26+.66*s;
      m.scale.setScalar(.54+.92*s)
    })
  }
  return {
    actor,
    sparkle(x){return actor.localToWorld(place(x,edgeY(x)+6,trimZ(x)+9))},
    sample(t){
      const s=smooth((t-.12)/1.22);
      head.rotation.y=-.155*(1-s)+.063*s-.035*sin(3*t);
      head.rotation.x=.018*(1-s)-.043*sin(t*3.05);
      head.rotation.z=.136*(1-s)+.021*cos(t*3);
      actor.rotation.y=-.024*(1-s)+.026*s;
      actor.position.y=5*sin(PI*t/2.4);
      follow.forEach(f=>f(t));
      actor.updateMatrixWorld(true)
    }
  };
}
