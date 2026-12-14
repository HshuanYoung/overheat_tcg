import type { CinemaEvent } from '../lib/duelCinema';
import type { MovieFrame } from './duelMovie';

type Ctx = CanvasRenderingContext2D;
export type Point = { x: number; y: number; w: number; h: number };
export type Pair = [Point, Point];
type Paint = string | CanvasGradient;
export const hues: Record<string,string> = {
  C:'#9da6b6', U:'#dae3ed', R:'#479cff', SR:'#b46cff',
  UR:'#ffbf37', PR:'#ff669b', SER:'#ff3938', OHR:'#76f7fc'
};
const TAU = Math.PI*2;
const clamp = (t:number) => Math.min(1,Math.max(0,t));
const smooth = (a:number,b:number,t:number) => {
  const n = clamp((t-a)/(b-a));
  return n*n*(3-2*n);
};
const lerp = (a:number,b:number,t:number) => a+(b-a)*t;
const blend = (a:Point,b:Point,t:number,lift=0):Point => ({
  x:lerp(a.x,b.x,t), y:lerp(a.y,b.y,t)-Math.sin(Math.PI*t)*lift,
  w:lerp(a.w,b.w,t), h:lerp(a.h,b.h,t)
});
// Card slots, hands and the play shelf use different aspect ratios. Fit each
// endpoint before interpolating so every animation frame keeps the art ratio.
const contain = (area:Point,ratio:number):Point => {
  const h=Math.min(area.h,area.w/ratio);
  return {...area,w:h*ratio,h};
};
const frac = (n:number) => n-Math.floor(n);
const random = (i:number) => frac(Math.sin(i*54.713+14.467)*8192.13);

function glow(ctx:Ctx,x:number,y:number,r:number,tone:string,alpha:number) {
  ctx.save();
  ctx.globalAlpha*=clamp(alpha);
  const gradient=ctx.createRadialGradient(x,y,0,x,y,Math.max(1,r));
  gradient.addColorStop(0,tone);
  gradient.addColorStop(1,tone+'00');
  ctx.fillStyle=gradient;
  ctx.fillRect(x-r,y-r,2*r,2*r);
  ctx.restore();
}

function star(ctx:Ctx,x:number,y:number,r:number,tone:string) {
  ctx.fillStyle=tone;
  ctx.beginPath();
  for(let i=0;i<8;i++){
    const a=i*TAU/8, k=i%2 ? .23 : 1;
    ctx.lineTo(x+Math.cos(a)*k*r,y+Math.sin(a)*k*r*1.4);
  }
  ctx.closePath();
  ctx.fill();
}

function shade(ctx:Ctx,w:number,h:number,amount:number) {
  ctx.save();
  ctx.fillStyle='#060818';
  ctx.globalAlpha*=clamp(amount);
  ctx.fillRect(0,0,w,h);
  ctx.restore();
}

function line(ctx:Ctx,points:number[],color:Paint,width:number,alpha=1) {
  ctx.save();
  ctx.strokeStyle=color;
  ctx.globalAlpha*=clamp(alpha);
  ctx.lineWidth=width;
  ctx.beginPath();
  for(let i=0;i<points.length;i+=2)ctx.lineTo(points[i],points[i+1]);
  ctx.stroke();
  ctx.restore();
}

function seal(ctx:Ctx,x:number,y:number,r:number,phase:number,color:string,n=12) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(phase);
  ctx.strokeStyle=color;
  ctx.lineWidth=Math.max(1,r*.004);
  for(const size of [.72,.82,.835,.972,1]){
    ctx.beginPath();
    ctx.arc(0,0,r*size,0,TAU);
    ctx.stroke();
  }
  for(let i=0;i<n;i++){
    ctx.rotate(TAU/n);
    const a=TAU/n*2;
    line(ctx,[0,r*.82,Math.sin(a)*r*.82,Math.cos(a)*r*.82],color,1,.7);
    const s=i%2 ? .022*r : .036*r;
    line(ctx,[0,r*.85,-s,r*.91,0,r*.96,s,r*.91,0,r*.85],color,1.3);
    star(ctx,0,r,s*.9,'#fffbde');
  }
  ctx.restore();
}

// Positions depend on the clip's elapsed time, never on frame count.
function sparks(ctx:Ctx,box:Point,phase:number,tone:string,count:number) {
  ctx.save();
  ctx.globalCompositeOperation='lighter';
  for(let i=0;i<count;i++){
    const seed=random(i), age=frac(random(i+31)+phase*(.5+seed));
    const x=box.x+(random(i+98)-.5)*box.w;
    const y=box.y+(.5-age)*box.h;
    ctx.globalAlpha=.15+.8*Math.sin(Math.PI*age);
    if(i%5===0)star(ctx,x,y,2+seed*4,tone);
    else line(ctx,[x,y,x-2,y+seed*8],tone,1+seed*1.2);
  }
  ctx.restore();
}

function card(ctx:Ctx,img:HTMLImageElement,box:Point,rotation=0,flip=1,border?:Paint) {
  if(box.w<1 || box.h<1) return;
  ctx.save();
  ctx.translate(box.x,box.y);
  ctx.rotate(rotation);
  ctx.scale(Math.max(.012,Math.abs(flip)),1);
  const {w,h}=box;
  ctx.beginPath();
  ctx.roundRect(-w/2,-h/2,w,h,Math.max(2,w*.034));
  if(border) {
    ctx.strokeStyle=border;
    ctx.lineWidth=Math.max(3,w*.03);
    ctx.stroke();
  }
  ctx.clip();
  if(img?.naturalWidth){
    ctx.drawImage(img,-w/2,-h/2,w,h);
  } else {
    ctx.fillStyle='#212942';
    ctx.fillRect(-w/2,-h/2,w,h);
    seal(ctx,0,0,w*.39,0,'#b5c6e3');
  }
  ctx.restore();
}

function caption(ctx:Ctx,name:string,rank:string,x:number,y:number,width:number,size:number,tone:string,onFilm=false) {
  ctx.save();
  ctx.translate(x,y);
  const h=size*1.08;
  const q=width/2;
  const plate=ctx.createLinearGradient(-q,0,q,0);
  for(const [pos,c] of [[0,'#04081600'],[.16,'#070b19ee'],[.5,'#0d1424'],[.84,'#070b19ee'],[1,'#04081600']] as const)
    plate.addColorStop(pos,c);
  ctx.fillStyle=plate;
  ctx.fillRect(-q,-h,width,h*2.35);
  for(const side of [-1,1]) {
    line(ctx,[side*size*1.45,-h,side*q*.78,-h,side*q*.9,-h*.64],tone,1.7);
    line(ctx,[side*size*1.3,h*1.26,side*q*.64,h*1.26,side*q*.8,h*.92],tone,1.25,.8);
    star(ctx,side*size*1.25,-h,4,tone);
  }
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.fillStyle=tone;
  ctx.font='900 '+Math.round(size*.65)+'px Georgia, serif';
  if(onFilm) {
    ctx.strokeStyle='#060818';
    ctx.lineWidth=Math.max(2,size*.12);
    ctx.lineJoin='round';
    ctx.strokeText(rank,0,-h+1);
  }
  ctx.fillText(rank,0,-h+1);
  ctx.fillStyle='#fffbed';
  ctx.font='800 '+Math.round(size)+'px "Microsoft YaHei", "Noto Sans SC", sans-serif';
  ctx.fillText(name,0,h*.14,width*.81);
  ctx.restore();
}

function rim(ctx:Ctx,box:Point,phase:number,tone:string,rank:string,quiet:boolean):Paint {
  const {x,y,w,h}=box;
  const high=['UR','PR','SER','OHR'].includes(rank);
  const gradient=ctx.createConicGradient(TAU*phase,x,y);
  const colors=rank==='OHR' ? ['#ff5065','#ffac43','#feff8c','#53ffa3','#4aeaff','#8487ff','#ff61e5','#ff5065'] :
    [tone,'#fff',tone,tone,'#fff',tone,tone];
  colors.forEach((color,i)=>gradient.addColorStop(i/(colors.length-1),color));
  glow(ctx,x,y,h*1.1,tone,high ? .49 : .23);
  if(high) {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(phase*.52);
    for(let i=0;i<44;i++){
      ctx.rotate(TAU/44);
      const len=(.63+random(i)*.46)*h;
      line(ctx,[0,h*.31,0,len],rank==='OHR'?colors[i%colors.length]:tone,random(i)*4+1,.19);
    }
    ctx.restore();
    if(rank==='SER'||rank==='OHR')seal(ctx,x,y,h*.57,-phase*.44,tone,16);
  }
  if(!quiet && rank!=='C')sparks(ctx,{x,y,w:w*(high?3:1.7),h:h*1.42},phase,tone,high?68:24);
  if(rank==='PR')for(const sign of [-1,1])for(let i=0;i<7;i++){
    const dx=sign*w*(.55+.14*Math.sin(i*.7+phase*3)),dy=h*(i-3)/7;
    star(ctx,x+dx,y+dy,4+random(i)*7,'#ff94be');
  }
  return rank==='C' ? tone : gradient;
}

function trail(ctx:Ctx,a:Point,b:Point,t:number,tone:string,lift:number) {
  for(let i=0;i<12;i++) {
    const p=blend(a,b,clamp(t-i*.019),lift);
    const q=blend(a,b,clamp(t-(i+1)*.019),lift);
    line(ctx,[p.x,p.y,q.x,q.y],tone,Math.max(1,p.w*.4)*(1-i/12),.26*(1-i/12));
  }
}

function play(ctx:Ctx,w:number,h:number,e:CinemaEvent,img:HTMLImageElement,pair:Pair,ms:number,quiet:boolean,shot?:MovieFrame) {
  const rank=e.card?.rarity||'C';
  const tone=hues[rank]||hues.C;
  const ratio=img?.naturalWidth ? img.naturalWidth/img.naturalHeight : .728;
  const width=Math.min(h*.63*ratio,w*.58);
  const stage={x:w*.5,y:h*.441,w:width,h:width/ratio};
  const arriving=smooth(0,300,ms), leaving=smooth(e.ms-300,e.ms,ms);
  const amount=arriving*(1-leaving);
  const [a,b]=leaving>0 ? [stage,pair[1]] : [pair[0],stage];
  const progress=leaving>0 ? leaving : arriving;
  const path=blend(a,b,progress,quiet?0:38);
  const pos=rank==='OHR' ? contain(path,ratio) : path;
  const mix=shot ? smooth(0,140,shot.fadeInMs)*smooth(0,200,shot.remainingMs) : 0;
  if(mix<1){
    shade(ctx,w,h,amount*.78);
    if(!quiet)trail(ctx,a,b,progress,tone,38);
    const r=rim(ctx,pos,quiet?0:ms/3500,tone,rank,quiet);
    card(ctx,img,pos,quiet?0:Math.sin(progress*Math.PI)*.11,1,r);
  }
  let movieBottom=h;
  if(shot && mix>0) {
    const video=shot.video;
    const box=contain({x:w*.5,y:h*.5,w,h},video.videoWidth/video.videoHeight);
    const x=(w-box.w)*.5, y=(h-box.h)*.5;
    movieBottom=y+box.h;
    // Fill only the letterbox bars so the image gets a single crossfade.
    ctx.save();
    ctx.globalAlpha=mix;
    ctx.fillStyle='#060818';
    if(x>0){ctx.fillRect(0,0,x,h);ctx.fillRect(w-x,0,x,h);}
    if(y>0){ctx.fillRect(0,0,w,y);ctx.fillRect(0,h-y,w,y);}
    ctx.drawImage(video,x,y,box.w,box.h);
    ctx.restore();
  }
  if(e.card && amount>0) {
    ctx.save();
    ctx.globalAlpha=amount;
    const size=Math.max(15,Math.min(w*.048,h*.037));
    const labelY=Math.min(h-size*1.45,stage.y+stage.h*.5+size*1.72);
    const movieY=Math.min(h-size*1.9,movieBottom+size*1.8);
    caption(ctx,e.card.name,rank,w*.5,lerp(labelY,movieY,mix),
      Math.min(w*.96,Math.max(width*1.76,size*13)),size,tone,mix>0);
    ctx.restore();
  }
}

function impact(ctx:Ctx,at:Point,t:number,color:string,quiet:boolean) {
  ctx.save();
  ctx.globalAlpha*=Math.sin(t*Math.PI)*(quiet?.3:1);
  glow(ctx,at.x,at.y,at.h*1.45,color,.6);
  const r=at.w*(.57+t*.6);
  ctx.beginPath();ctx.ellipse(at.x,at.y,r,r*.52,-.17,0,TAU);
  ctx.strokeStyle=color;ctx.lineWidth=3;ctx.stroke();
  ctx.restore();
}

export function attackTrail(ctx:Ctx,[a,b]:Pair,t:number,defense=false) {
  const dx=b.x-a.x,dy=b.y-a.y;
  const d=Math.hypot(dx,dy);
  if(d<1)return;
  const at=clamp(t);
  const tone=defense?'#4ed2ff':'#ff6343';
  const advance=Math.min(d*.25,a.w*.35), end=d-Math.min(b.w*.36,d*.23);
  if(end<=advance)return;
  ctx.save();
  ctx.translate(a.x,a.y);ctx.rotate(Math.atan2(dy,dx));
  const x=lerp(advance,end,at);
  const thick=Math.max(4,Math.min(12,d*.033));
  const g=ctx.createLinearGradient(0,0,d,0);
  g.addColorStop(0,tone+'00');
  g.addColorStop(.4,tone);
  g.addColorStop(1,defense?'#e0faff':'#ffe9ac');
  line(ctx,[advance,0,x,0],g,thick*2,.22);
  line(ctx,[advance,0,x,0],tone,4,.84);
  line(ctx,[advance,0,x,0],'#fff8ef',1.4,.9);
  line(ctx,[x-thick*1.6,-thick,x,0,x-thick*1.6,thick],tone,thick*.54);
  glow(ctx,x,0,thick*3,tone,.75);
  ctx.restore();
}

function destroy(ctx:Ctx,e:CinemaEvent,img:HTMLImageElement,[a,b]:Pair,t:number,quiet:boolean) {
  const slash=e.cause==='battle';
  const onset=slash?.2:.089;
  const tone=slash?'#ff7f3d':'#ca91ff';
  const k=smooth(onset,.73,t);
  if(t<onset || quiet) {
    ctx.save();ctx.globalAlpha=1-k;card(ctx,img,a);ctx.restore();
  } else if(k<1 && img?.naturalWidth) {
    // Pieces carry the matching texture crop as they split. The rule event
    // already accounts for replacement effects, so only this card is broken.
    const cols=slash?4:9,rows=slash?6:12;
    const dw=a.w/cols,dh=a.h/rows;
    for(let i=0;i<rows*cols;i++){
      const x=i%cols,y=Math.floor(i/cols),dir=x/cols+y/rows>.83?1:-1;
      const age=clamp(k*(1+random(i)*.44));
      ctx.save();
      ctx.translate(a.x-a.w*.5+(x+.5)*dw+age*(random(i+91)-.5)*a.w*(slash?1.6:.8),
        a.y-a.h*.5+(y+.5)*dh+age*a.h*(slash?dir*.41+age*.15:-.72));
      ctx.rotate((random(i+64)-.5)*age*5);
      ctx.scale(1-age,1-age);
      ctx.globalAlpha=1-age*age;
      ctx.drawImage(img,x*img.naturalWidth/cols,y*img.naturalHeight/rows,
        img.naturalWidth/cols,img.naturalHeight/rows,-dw/2,-dh/2,dw+1,dh+1);
      ctx.restore();
    }
  }
  ctx.save();
  ctx.globalAlpha=Math.sin(Math.PI*smooth(0,.74,t))*(quiet?.28:1);
  glow(ctx,a.x,a.y,a.h*1.25,tone,.85);
  if(slash){
    const r=a.w*1.45;
    line(ctx,[a.x-r,a.y+r,a.x+r,a.y-r],tone,10);
    line(ctx,[a.x-r,a.y+r,a.x+r,a.y-r],'#fffed4',3);
  } else seal(ctx,a.x,a.y,a.w*(1.13-k*.85),quiet?0:-t*2,tone,8);
  ctx.restore();
  if(t>.55){
    const move=smooth(.55,1,t);
    if(!quiet)trail(ctx,a,b,move,tone,46);
    const p=blend(a,b,move,46);
    glow(ctx,p.x,p.y,25,tone,.8);
    star(ctx,p.x,p.y,12,'#fff4c4');
    ctx.save();ctx.globalAlpha=smooth(.68,.95,t);
    card(ctx,img,p);ctx.restore();
  }
}

export function drawCinemaFrame(ctx:Ctx,w:number,h:number,e:CinemaEvent,ms:number,
    pair:Pair,img:HTMLImageElement,back:HTMLImageElement,quiet:boolean,shot?:MovieFrame) {
  const t=clamp(ms/e.ms);
  const [a,b]=pair;
  if(e.kind==='play')return play(ctx,w,h,e,img,pair,ms,quiet,shot);
  if(e.kind==='destroy')return destroy(ctx,e,img,pair,t,quiet);
  if(e.kind==='attack'||e.kind==='defend'){
    const guard=e.kind==='defend';
    attackTrail(ctx,pair,smooth(0,.57,t),guard);
    impact(ctx,a,t,guard?'#45c1ff':'#ff442f',quiet);
    return;
  }
  const damage=e.kind==='damage', flip=e.kind==='pay'||damage||e.kind==='draw';
  const tone=damage?'#ff463b':e.kind==='enter'?'#ffdf94':'#72dcff';
  const travel=e.kind==='enter'?smooth(0,.8,t):smooth(0,1,t);
  const lift=quiet?0:Math.min(h*.104,Math.hypot(b.x-a.x,b.y-a.y)*.27);
  const pos=blend(a,b,travel,lift);
  const zoom=Math.sin(travel*Math.PI);
  const height=Math.min(h*.34,Math.max(a.h,b.h)+h*.15);
  pos.h=lerp(pos.h,height,zoom);
  pos.w=lerp(pos.w,height*.735,zoom);
  if(!quiet)trail(ctx,a,b,travel,tone,lift);
  if(damage && e.first){
    const g=ctx.createRadialGradient(w*.5,h*.5,h*.22,w*.5,h*.5,Math.max(w,h)*.65);
    g.addColorStop(0,'#ff402000');g.addColorStop(1,'#ff301a');
    ctx.save();
    ctx.globalAlpha=(1-t)*(quiet?.12:.56);
    ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
    ctx.restore();
  }
  const turn=flip && e.card ? smooth(.13,.47,t) : 1;
  glow(ctx,pos.x,pos.y,pos.w*1.34,tone,.46*zoom);
  // OHR uses the ordinary flight and landing. Fit its original illustration
  // throughout the move, including the smaller waiting rail and final slot.
  const box=e.card?.rarity==='OHR' && img?.naturalWidth ? contain(pos,img.naturalWidth/img.naturalHeight) : pos;
  card(ctx,turn<.5?back:img,box,quiet?0:zoom*.095,Math.cos(turn*Math.PI),
    zoom>.08?tone:undefined);
  if(t>.63) impact(ctx,b,smooth(.63,1,t),tone,quiet);
}
