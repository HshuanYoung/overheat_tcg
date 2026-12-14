// Local-only Chromium regression. No API, account, .env or release output.
// node --import tsx script/test-web-cinema.mts  (Playwright Core via P7_PLAYWRIGHT or build/p5/ui-test)
// Add --quick --fenghua for a recorded play and recovery checks. Add --missing-video to exercise fallback.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { gameViewForViewer } from '../server/gameView';
import { createFixture } from './p0-battle-scenario.mts';
import type { CinemaEvent } from '../src/lib/duelCinema';
import { OHR_RELEASES } from '../src/lib/ohr';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.P7_PLAYWRIGHT ||
  (existsSync('node_modules/playwright-core') ? 'playwright-core' : '../build/p5/ui-test/node_modules/playwright-core'));
const p8 = process.argv.includes('--p8');
const fenghua = process.argv.includes('--fenghua');
const missingVideo = process.argv.includes('--missing-video');
const folder = path.resolve(fenghua ? 'build/p9/fenghua-web'+(missingVideo?'-fallback':'') :
  process.argv.includes('--single')?'build/p8/single':p8?'build/p8/cinema/web':'build/p7/web');
await mkdir(folder,{recursive:true});
const result = await build({
  configFile:false,envFile:false,publicDir:false,logLevel:'error',
  plugins:[react(),tailwind(),{
    name:'web-cinema-fixture',enforce:'pre',
    resolveId(id){
      if(id==='cinema-entry')return '\0fixture.js';
      if(/(?:^|\/)socket(?:\.ts)?$/.test(id))return '\0socket.js';
    },
    load(id) {
      if(id==='\0fixture.js') return `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { MemoryRouter, Routes, Route } from "react-router-dom";
        import { BattleField } from "/src/components/BattleField.tsx";
        import "/src/index.css";
        const el=React.createElement;
        createRoot(document.getElementById("root")).render(el(MemoryRouter,
          {initialEntries:["/game/sandbox_cinema"]}, el(Routes,null,el(Route,
            {path:"/game/:gameId",element:el(BattleField)}))));
      `;
      if(id==='\0socket.js')return `
        const handlers=new Map();
        window.sent=[];
        window.publish=(state,event='gameStateUpdate')=>handlers.get(event)?.(state);
        export const socket={id:'local',connected:true,
          on:(name,fn)=>handlers.set(name,fn),off:(name)=>handlers.delete(name),
          emit:(name,data)=>window.sent.push([name,data?.action,data?.payload])};
        export const getAuthUser=()=>({uid:'731',displayName:'甲'});
        export const isSocketAuthenticated=()=>true;
      `;
    }
  }],
  build:{write:false,reportCompressedSize:false,cssCodeSplit:false,minify:false,target:'es2022',
    rollupOptions:{input:'cinema-entry',output:{inlineDynamicImports:true}}}
}) as any;
const assets = new Map<string,any>();
for(const item of result.output)assets.set('/'+item.fileName,item.code || item.source);
const script = [...assets.keys()].find(k=>k.endsWith('.js'));
const css = [...assets.keys()].find(k=>k.endsWith('.css'));
console.log('Compiled',script,css,assets.get(script)?.length);
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link href="'+css+'" rel="stylesheet"><body><div id="root"></div><script type="module" src="'+script+'"></script></body></html>';

await initServerCardLibrary();
const setup=createFixture();
setup.players.player.unitZone=[{cardRef:'101000063'},null,{cardRef:'102000092'},null,null,null];
setup.players.player.hand=[{cardRef:'201000059'},{cardRef:'102000093'},{cardRef:'103000081'}];
const original=createSandboxGameState({sandbox:setup,playerUid:'731',opponentUid:'954',
  playerName:'甲',opponentName:'乙',gameId:'sandbox_cinema'});
const base:any=JSON.parse(JSON.stringify(gameViewForViewer(original,'731')));
base.players['731'].confrontationStrategy='ON';
base.players['731'].timeRemaining=173000;
base.phaseTimerStart=Date.now();
base.cinema={events:[],until:0,now:Date.now()};
const unit=(owner:number,index:number)=>({zone:'unit' as const,owner,index});
const point=(zone:CinemaEvent['from']['zone'],owner=0,index=0)=>({zone,owner,index});
let seq=0;
function event(kind:CinemaEvent['kind'],ref:string,ms:number,props:Partial<CinemaEvent>={}):CinemaEvent {
  const card=SERVER_CARD_LIBRARY[ref];
  assert(!ref||card,ref);
  return {seq:++seq,kind,ms,from:point('hand'),to:point('play'),
    ...(ref ? {card:{ref:card.id,name:card.fullName,rarity:card.rarity}}:{}),...props};
}
const exe=[process.env.P7_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
const browser=await chromium.launch({executablePath:exe,headless:true,args:['--disable-background-networking']});
const errors:string[]=[];
const record=process.argv.includes('--record');
const timeline=record || process.argv.includes('--timeline');
const simulateMissingWebp=process.argv.includes('--fallback');
let videoRequests=0;
const artRequests:string[]=[];
const samples:Record<string,string>={};
for(const sound of ['play','flip','hurt','land','attack','defend','shatter','dissolve']){
  const data=await readFile('public/sfx/'+sound+'.wav');
  samples[data.length+'-'+data.readUInt32LE(2456)]=sound;
}
// Let Chrome request byte ranges directly, isolating movie startup from
// the cost of sending the entire file through the automation channel.
const clips=express();
clips.get('/sfx/104010124.mp4',(_req,res)=>res.sendFile(path.resolve('public/sfx/104010124.mp4')));
const listener=clips.listen(0,'127.0.0.1');
try {
  await once(listener,'listening');
  const address=listener.address();
  assert(address && typeof address==='object');
  const origin='http://127.0.0.1:'+address.port;
  const page=await browser.newPage({viewport:{width:1440,height:810},locale:'zh-CN'});
  // Observe the buffers actually decoded and started. Tap the post-limiter
  // graph, preserving its existing connection to the browser output.
  await page.addInitScript((samples:any)=>{
    const browser=window as any;
    browser.__name=(fn:any)=>fn; // tsx's keepNames helper for evaluated browser callbacks
    const labels=new WeakMap<AudioBuffer,string>();
    browser.decoded=new Set();
    const decode=AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData=async function(raw,...args){
      const key=raw.byteLength+'-'+new DataView(raw).getUint32(2456,true);
      const buffer=await decode.call(this,raw,...args);
      labels.set(buffer,samples[key]);
      browser.decoded.add(samples[key]);
      return buffer;
    };
    const connect=AudioNode.prototype.connect as any;
    DynamicsCompressorNode.prototype.connect=function(dest:any,...rest:any[]){
      if(dest===this.context.destination){
        const stream=(this.context as AudioContext).createMediaStreamDestination();
        const analyzer=this.context.createAnalyser();
        connect.call(this,stream);
        connect.call(this,analyzer);
        browser.track=stream.stream.getAudioTracks()[0];
        browser.analyzer=analyzer;
      }
      return connect.call(this,dest,...rest);
    } as any;
    browser.notes=[];
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
      const canvas=document.querySelector<HTMLCanvasElement>('.duel-cinema');
      browser.notes.push([Number(canvas?.dataset.seq),labels.get(this.buffer),performance.now()]);
      return start.apply(this,args);
    };
    const fillText=CanvasRenderingContext2D.prototype.fillText;
    browser.captions=[];
    browser.playNames=new Map();
    browser.rainbow=new Set();
    const stops=CanvasGradient.prototype.addColorStop;
    CanvasGradient.prototype.addColorStop=function(p:number,c:string){
      if(['#ff5065','#ffac43','#feff8c','#53ffa3','#4aeaff','#8487ff','#ff61e5'].includes(c))
        browser.rainbow.add(c);
      return stops.call(this,p,c);
    };
    browser.shown=new Set();
    browser.portraits=[];
    browser.movies=[];
    browser.movieStarts=[];
    const play=HTMLVideoElement.prototype.play;
    HTMLVideoElement.prototype.play=function(){
      const canvas=document.querySelector<HTMLCanvasElement>('.duel-cinema');
      browser.movieStarts.push([Number(canvas?.dataset.seq),this.currentTime]);
      if(browser.denyPlayback)return Promise.reject(new DOMException('Test autoplay restriction','NotAllowedError'));
      return play.call(this);
    };
    const clear=CanvasRenderingContext2D.prototype.clearRect;
    let movieFrame:any,portraitPainted=false;
    CanvasRenderingContext2D.prototype.clearRect=function(...args){
      if(this.canvas.dataset.kind){movieFrame=undefined;portraitPainted=false;}
      return clear.apply(this,args);
    };
    const drawImage=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(...args:any[]){
      if(this.canvas.dataset.kind && args[0] instanceof HTMLVideoElement){
        const [video,x,y,w,h]=args;
        browser.lastMovie=video;
        movieFrame={kind:this.canvas.dataset.kind,seq:Number(this.canvas.dataset.seq),x,y,w,h,
          vw:this.canvas.clientWidth,vh:this.canvas.clientHeight,alpha:this.globalAlpha,at:performance.now(),
          src:new URL(video.src).pathname,muted:video.muted,time:video.currentTime,portraitPainted,labels:[]};
        browser.movies.push(movieFrame);
      }
      if(this.canvas.dataset.kind && args[0] instanceof HTMLImageElement) {
        const kind=this.canvas.dataset.kind;
        const path=decodeURIComponent(new URL(args[0].src).pathname);
        browser.shown.add(kind+' '+path);
        if((kind==='enter'||kind==='play') && (path.endsWith('.webp') || path.startsWith('/pics/ohr/'))){
          portraitPainted=true;
          const [img,x,y,w,h]=args;
          browser.portraits.push({kind,seq:Number(this.canvas.dataset.seq),w,h,y,ratio:img.naturalWidth/img.naturalHeight,
            vw:this.canvas.clientWidth,vh:this.canvas.clientHeight});
        }
      }
      return drawImage.apply(this,args);
    } as any;
    CanvasRenderingContext2D.prototype.fillText=function(...args){
      if(movieFrame && this.canvas.dataset.kind==='play')movieFrame.labels.push(args[0]);
      if(this.canvas.dataset.kind==='enter')browser.captions.push(args[0]);
      if(this.canvas.dataset.kind==='play' && args.length===4)
        browser.playNames.set(Number(this.canvas.dataset.seq),args[0]);
      return fillText.apply(this,args);
    };
  },samples);
  page.setDefaultTimeout(4500);
  page.on('console',(message:any)=>{if(message.type()==='error')console.error(message.text().slice(0,140))});
  page.on('pageerror',(err:any)=>{errors.push(err.message);console.error(err.message,err.stack?.slice(0,290));});
  await page.route('**/*',async(route:any)=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return u.hostname==='fonts.googleapis.com'
      ? route.fulfill({body:'',contentType:'text/css'}) : route.abort();
    const key=decodeURIComponent(u.pathname);
    if(key==='/sfx/ohr.wav')errors.push('obsolete OHR sound requested');
    if(key==='/sfx/104010124.mp4'){
      videoRequests++;
      if(missingVideo)return route.fulfill({status:404,body:''});
      return route.continue();
    }
    if(key.startsWith('/pics/ohr/') || key.endsWith('.webp')){
      artRequests.push(key);
      if(simulateMissingWebp && key.endsWith('.webp'))return route.fulfill({status:404,body:''});
    }
    if(key==='/')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
    if(key==='/api/user/profile')return route.fulfill({json:{}});
    const type=key.endsWith('.css')?'text/css':key.endsWith('.js')?'text/javascript':
      key.endsWith('.jpg')?'image/jpeg':key.endsWith('.webp')?'image/webp':key.endsWith('.wav')?'audio/wav':'image/png';
    if(assets.has(key))return route.fulfill({body:assets.get(key),contentType:type});
    if(/^\/(pics|assets|sfx)\//.test(key) && !key.includes('..')){
      const f=(key.startsWith('/sfx/')?'public':'')+(key.startsWith('/sfx/')?key:key.slice(1));
      if(existsSync(f))return route.fulfill({body:await readFile(f),contentType:type});
    }
    console.log('Missing',key);
    return route.fulfill({status:404,body:''});
  });
  let originTime=Date.now();
  const frame=async(e:CinemaEvent,offset=0,state=base)=>{
    const v=structuredClone(state);
    originTime+=5000;
    v.cinema={events:[{...e,startAt:originTime-offset}],until:originTime+e.ms-offset,now:originTime};
    v.phaseTimerStart=v.cinema.until;
    // Individual screenshots deliberately seek to a new server position.
    await page.evaluate((v:any)=>{
      const w=window as any;
      w.publish(null,'disconnect');
      w.publish(v);
    },v);
    await page.waitForSelector('canvas[data-seq="'+e.seq+'"]',{timeout:3500});
  };
  const snap=async(label:string)=>{
    await page.screenshot({path:path.join(folder,label+'.png')});
  };
  await page.goto(origin);
  await page.waitForFunction(()=>typeof (window as any).publish==='function');
  await page.waitForFunction(()=>(window as any).sent.some((v:any)=>v[0]==='joinGame'));
  await page.evaluate((v:any)=>(window as any).publish(v),base);
  await page.waitForSelector('.battle-field',{timeout:10000});
  await page.mouse.click(4,5);
  await page.waitForTimeout(350);
  assert.deepEqual(new Set(artRequests.filter(url=>url.endsWith('.webp'))),
    new Set(OHR_RELEASES.map(r=>'/sfx/'+r.cardId+'.webp')));
  if(simulateMissingWebp)assert.deepEqual(new Set(artRequests.filter(url=>url.endsWith('.png'))),
    new Set(OHR_RELEASES.map(r=>'/pics/ohr/'+r.fileName)));
  else assert(!artRequests.some(url=>url.endsWith('.png')));
  if(fenghua && !missingVideo) {
    // Exercise an immediate cold play first, without the recorder or any
    // scheduling lead. A delayed download must consume no extra battle time.
    assert.equal(videoRequests,0);
    const cold=event('play','104010124:OHR',3000,{holdMs:2400,to:point('center')});
    const start=await page.evaluate(()=>performance.now());
    await frame(cold);
    await page.waitForFunction(()=>!document.querySelector('[data-cinema-locked=true]'));
    const capture=await page.evaluate(()=>{
      const w=window as any;
      const result={draws:w.movies,time:performance.now(),paused:w.lastMovie?.paused};
      w.movies=[];w.movieStarts=[];w.notes=[];w.playNames.clear();w.portraits=[];
      return result;
    });
    assert(capture.time-start>=2950 && capture.time-start<3370,'cold clip must follow the 3 s play clock');
    assert(capture.paused && capture.draws.some((f:any)=>f.alpha===1));
    assert(capture.draws.every((f:any)=>Math.abs(f.time*1000-(f.at-start-300))<180));
    console.log('PASS cold play, first video draw at',Math.round(capture.draws[0].at-start),'ms, lock',Math.round(capture.time-start),'ms');
  }
  if(process.argv.includes('--preview') || fenghua) {
    // One public card moving from hand through the named play to the board.
    // A duplicate packet arrives during the hold. The actual field tile must
    // remain hidden until the 800 ms landing finishes.
    await page.waitForFunction(()=>(window as any).decoded.size===8);
    if(fenghua)await page.setViewportSize({width:1280,height:720});
    const source=structuredClone(setup);
    source.players.player.hand[1]={cardRef:fenghua?'104010124:OHR':'102050090:OHR'};
    const state=createSandboxGameState({sandbox:source,playerUid:'731',opponentUid:'954',
      playerName:'甲',opponentName:'乙',gameId:'sandbox_cinema'});
    const start=JSON.parse(JSON.stringify(gameViewForViewer(state,'731')));
    const end=structuredClone(start);
    const card=end.players['731'].hand.splice(1,1)[0];
    card.cardlocation='UNIT';
    end.players['731'].unitZone[3]=card;
    const slot=page.locator('[data-animation-anchor="player:731:unit:3"][data-animation-card-id="'+card.gamecardId+'"]');
    originTime+=10000;
    start.cinema={events:[],now:originTime,until:0};
    const previousRequests=videoRequests;
    await page.evaluate((v:any)=>(window as any).publish(v),start);
    await page.waitForTimeout(600);
    assert.equal(videoRequests,previousRequests,'no unrevealed hand can trigger video preloading');
    const capture=await startCapture(page,fenghua?'fenghua.webm':'single.webm');
    originTime+=1000;
    const lead=400;
    const play=event('play',card.uniqueId,3000,{holdMs:2400,from:point('hand',0,1),to:point('center'),startAt:originTime+lead});
    const enter=event('enter',card.uniqueId,800,{from:point('center'),to:unit(0,3),startAt:play.startAt!+play.ms});
    end.cinema={events:[play,enter],now:originTime,until:enter.startAt!+enter.ms};
    end.phaseTimerStart=end.cinema.until;
    const playAt=lead+await page.evaluate((v:any)=>{
      const at=performance.now();(window as any).publish(v);return at;
    },end);
    await page.waitForSelector('canvas[data-kind="play"]');
    await page.waitForTimeout(800);
    end.cinema.now+=lead+800;
    await page.evaluate((v:any)=>(window as any).publish(v),end);
    await snap('single-name');
    assert.equal(await slot.isVisible(),false);
    await page.waitForFunction(()=>document.querySelector('canvas[data-kind="enter"]')!==null);
    await page.waitForTimeout(200);
    assert.equal(await slot.isVisible(),false);
    await snap('single-flight');
    await slot.waitFor({state:'visible'});
    await page.waitForTimeout(550);
    await snap('single-board');
    await capture();
    const observations=await page.evaluate(()=>{
      const w=window as any;
      return {names:[...w.playNames.entries()],notes:w.notes.map((n:any[])=>n.slice(0,2)),
        frames:w.movies,starts:w.movieStarts,paused:w.lastMovie?.paused,
        colors:w.rainbow.size,landings:w.portraits.filter((p:any)=>p.kind==='enter')};
    });
    assert.deepEqual(observations.names,[[play.seq,card.fullName]]);
    assert.equal(observations.colors,7);
    assert.deepEqual(observations.notes,[[play.seq,'play'],[enter.seq,'land']]);
    assert(observations.landings.length&&observations.landings.every((p:any)=>p.h<=p.vh*.4));
    if(fenghua && !missingVideo){
      const {frames,starts,paused}=observations;
      await writeFile(path.join(folder,'draws.json'),JSON.stringify({playAt,frames,starts},null,2));
      assert(frames.length>10,'missing Fenghua footage');
      assert.deepEqual(starts.map((s:number[])=>s[0]),[play.seq],'duplicate packet restarted the video');
      assert(paused,'decoder paused by exit');
      assert(frames.every((f:any)=>f.seq===play.seq && f.kind==='play' && f.src==='/sfx/104010124.mp4' && f.muted));
      assert(frames.every((f:any)=>f.at-playAt>=296 && f.at-playAt<2750));
      assert(frames.some((f:any)=>f.time<.8 && f.alpha<1) && frames.some((f:any)=>f.time>2 && f.alpha<1));
      assert(frames.some((f:any)=>f.alpha===1) && frames.at(-1).time>2.1);
      assert(frames.every((f:any)=>f.alpha<1 || !f.portraitPainted),'no card underneath a full movie frame');
      assert(frames.every((f:any)=>f.labels.join('|')==='OHR|'+card.fullName),'one caption above the movie');
      assert(frames.every((f:any)=>Math.abs(f.time*1000-(f.at-playAt-300))<165));
      console.log('PASS Fenghua play, silent movie, two fades, no restart, exit and landing',frames.length,'draws');
    } else {
      assert.equal(observations.frames.length,0);
      if(fenghua)assert(videoRequests>0,'missing clip was not requested');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS single named play, duplicate snapshot, one sound per beat and actual visible field card');
  }
  if(fenghua && !missingVideo) {
    const play=()=>event('play','104010124:OHR',3000,{holdMs:2400,to:point('waiting')});
    // A second occurrence arriving mid-hold must seek, even on a tall screen.
    const repeat=play();
    await page.setViewportSize({width:390,height:844});
    await frame(repeat,880);
    await page.waitForFunction((seq:number)=>{
      const last=(window as any).movies.at(-1);
      return last?.seq===seq && last.alpha===1;
    },repeat.seq);
    await snap('portrait');
    const previous=await page.evaluate(()=>{
      const w=window as any;
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      return {paused:w.lastMovie.paused,time:w.lastMovie.currentTime};
    });
    assert(previous.paused && previous.time>.55);
    await page.waitForTimeout(260);
    await page.evaluate(()=>{
      delete (document as any).hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction((time:number)=>(window as any).movies.at(-1)?.time>time+.25,previous.time);
    await page.setViewportSize({width:844,height:390});
    await page.waitForFunction(()=>(window as any).movies.at(-1)?.vw===844);
    await snap('landscape');
    const frames=await page.evaluate((seq:number)=>(window as any).movies.filter((f:any)=>f.seq===seq),repeat.seq);
    assert(frames[0].time>.5 && frames[0].time<1.1,'repeat starts at the current clock position');
    assert(frames.every((f:any)=>Math.abs(f.w/f.h-16/9)<.001 && Math.abs(f.x*2+f.w-f.vw)<.01 &&
      Math.abs(f.y*2+f.h-f.vh)<.01 && Math.min(f.x,f.y)>-.01 && Math.min(f.x,f.y)<.01));
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>(window as any).lastMovie.paused);
    const before=await page.evaluate(()=>(window as any).movieStarts.length);
    await frame(play(),810);
    await page.waitForTimeout(130);
    await frame(event('play','104010124:SR',2400,{holdMs:1800}),790);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForTimeout(130);
    await frame(event('play','102050090:OHR',3000,{holdMs:2400}),810);
    await page.waitForTimeout(130);
    await frame(event('enter','104010124:OHR',800,{from:point('center'),to:unit(0,3)}),110);
    await page.waitForTimeout(130);
    assert.equal(await page.evaluate(()=>(window as any).movieStarts.length),before);
    await page.evaluate(()=>{(window as any).denyPlayback=true;});
    const denied=play();
    await frame(denied,650);
    await page.waitForTimeout(260);
    const fallback=await page.evaluate((seq:number)=>{
      const w=window as any;
      return [w.movieStarts.filter(([id]:any)=>id===seq).length,w.movies.some((f:any)=>f.seq===seq),
        w.portraits.some((p:any)=>p.seq===seq)];
    },denied.seq);
    assert.deepEqual(fallback,[1,false,true],'autoplay denial falls back to the portrait without retrying');
    await page.evaluate(()=>{(window as any).denyPlayback=false;});
    await page.setViewportSize({width:1440,height:810});
    assert.deepEqual(errors,[]);
    console.log('PASS repeat, rejoin, visibility pause, aspect ratios, reduced motion and exclusive OHR play');
  }
  if(p8) {
    await page.waitForFunction(()=>(window as any).decoded.size===8);
    const stopCapture=process.argv.includes('--p8-video') ? await startCapture(page,'response.webm') : null;
    const publish=async (v:any, reconnect=false)=>page.evaluate(({v,reconnect}:any)=>{
      const w=window as any;
      if(reconnect)w.publish(null,'disconnect');
      w.publish(v);
    },{v,reconnect});
    const advance=async (state:any,clips:CinemaEvent[]=[],reconnect=false)=>{
      const v=structuredClone(state);
      originTime+=10000;
      // Leave a short scheduling lead for frame compilation on cold Chrome.
      let startAt=originTime+(clips.length ? 250 : 0);
      const events=clips.map(e=>{
        const clip={...e,startAt};startAt+=e.ms;return clip;
      });
      v.phaseTimerStart=startAt;
      v.cinema={...v.cinema,events,now:originTime,until:startAt};
      await publish(v,reconnect);
      return v;
    };
    const rail=page.locator('[data-waiting-card]');
    const table=structuredClone(base);
    table.phase='COUNTERING';table.previousPhase='MAIN';table.isCountering=1;
    table.currentTurnPlayer=1;table.priorityPlayerId='731';
    table.players['731'].isTurn=false;table.players['954'].isTurn=true;
    const card={...table.players['731'].hand[1],gamecardId:'response-fixture-id',cardlocation:'PLAY'};
    table.players['954'].hand.pop();
    table.players['954'].playZone=[card];
    table.counterStack=[{card,linkNumber:1,type:'PLAY',ownerUid:'954',timestamp:originTime}];
    table.cinema.waiting=point('waiting',1);
    const central=event('play',card.uniqueId,1800,{holdMs:1200,from:point('hand',1),to:point('waiting',1)});
    const toField=event('enter',card.uniqueId,800,{from:point('waiting',1),to:unit(1,3)});
    const pane=page.locator('[data-animation-anchor="player:954:play"] [data-animation-card-id]');
    await advance(table,[central]);
    await page.waitForSelector('canvas[data-kind="play"]');
    assert.equal(await pane.count(),0);
    assert.equal(await rail.count(),0);
    await rail.waitFor({state:'visible'});
    await snap('response-waiting');
    const box=await rail.boundingBox();
    const arena=await page.locator('[data-card-preview-anchor="table"]').boundingBox();
    assert(box.x>arena.x+arena.width*.88 && box.width<90 && box.x+box.width<=arena.x+arena.width);
    const resumed=await advance(table,[],true);
    await publish(resumed);
    await page.waitForTimeout(120);
    assert.equal(await page.locator('canvas[data-seq]').count(),0);
    assert.equal(await pane.count(),0);
    await rail.click({button:'right'});
    await page.locator('h2').filter({hasText:card.fullName}).first().waitFor({state:'attached'});
    await page.waitForTimeout(325);
    await snap('response-details');
    await page.mouse.click(3,5);
    await page.waitForTimeout(400);
    const querying=structuredClone(table);
    querying.pendingQuery={id:'choose-rail',type:'SELECT_CARD',callbackKey:'DECLARE_EFFECT_TARGETS',
      playerUid:'731',minSelections:1,maxSelections:1,options:[{card,source:'PLAY',id:'target'}],
      title:'选择出牌区的卡',description:'选择一张合法目标'};
    await advance(querying);
    await page.waitForTimeout(120);
    await rail.click();
    await page.waitForFunction(()=>(window as any).sent.some((m:any[])=>m[1]==='SUBMIT_QUERY_CHOICE'));
    const answers=await page.evaluate(()=>(window as any).sent.filter((m:any[])=>m[1]==='SUBMIT_QUERY_CHOICE'));
    assert.deepEqual(answers.map((m:any[])=>m[2].selections),[[card.gamecardId]]);
    const landed=structuredClone(base);
    landed.players['954'].hand.pop();
    landed.players['954'].unitZone[3]={...card,cardlocation:'UNIT'};
    await advance(landed,[toField]);
    await page.waitForSelector('canvas[data-kind="enter"]');
    assert.equal(await rail.count(),0);
    assert.equal(await pane.count(),0);
    await page.waitForTimeout(220);await snap('response-pass');
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached'});
    const challenge=structuredClone(table);
    delete challenge.cinema.waiting;
    challenge.counterStack.push({card:challenge.players['731'].unitZone[0],linkNumber:2,type:'EFFECT',ownerUid:'731',timestamp:originTime});
    const promotion=event('move',card.uniqueId,400,{from:point('waiting',1),to:point('play',1)});
    await advance(table,[],true);
    await rail.waitFor();
    await page.mouse.move(box.x+8,box.y+8);
    await page.waitForTimeout(220);
    const joined=await advance(challenge,[promotion]);
    await page.waitForSelector('canvas[data-kind="move"]');
    await publish(joined);
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached'});
    assert.equal(await rail.count(),0);
    assert.equal(await pane.count(),1);
    await page.waitForTimeout(250);
    await snap('response-challenge');
    const direct=event('play',card.uniqueId,1800,{holdMs:1200,from:point('hand',1),to:point('center',1)});
    const arrival=event('enter',card.uniqueId,800,{from:point('center',1),to:unit(1,3)});
    await advance(landed,[direct,arrival]);
    await page.waitForSelector('canvas[data-kind="play"]');
    assert.equal(await rail.count()+await pane.count(),0);
    await page.waitForSelector('canvas[data-kind="enter"]');
    await page.waitForTimeout(135);await snap('response-center');
    assert.equal(await rail.count()+await pane.count(),0);
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached'});
    const actual=await page.evaluate(()=>(window as any).notes.map((n:any[])=>n.slice(0,2)));
    assert.deepEqual(actual,[[central.seq,'play'],[toField.seq,'land'],[direct.seq,'play'],[arrival.seq,'land']]);
    assert.deepEqual(errors,[]);
    if(stopCapture)await stopCapture();
    await advance(base,[],true);
    await page.evaluate(()=>{(window as any).sent=[];});
    console.log('PASS P8 rail inspection, legal target, reconnect, pass, actual link and center; audio',actual);
  }
  if(simulateMissingWebp){
    await frame(event('play','102050090:OHR',3000,{holdMs:2400,to:point('center')}),340);
    await page.waitForFunction(()=>(window as any).shown.has('play /pics/ohr/赛利亚.png'));
    console.log('PASS unavailable WebP portraits fall back to PNG, actual PNG drawn on canvas');
  }
  if(!process.argv.includes('--quick')){
  await snap('board');
  const ranks=['C','U','R','SR','UR','PR','SER','OHR'];
  const plays=ranks.map((rank,i)=>{
    const c=Object.values(SERVER_CARD_LIBRARY).find(c=>c.rarity===rank && (rank!=='OHR'||c.id==='102050090'));
    const holdMs=rank==='PR'?2000:1200+200*(i-(i>=6?1:0));
    return event('play',c!.uniqueId,holdMs+600,{holdMs});
  });
  for(const e of plays){
    await frame(e,360);await page.waitForTimeout(115);await snap('play-'+e.card!.rarity);
  }
  for(const {cardId:id} of OHR_RELEASES){
    const named=event('play',id+':OHR',3000,{holdMs:2400,to:point('center')});
    await frame(named,500);await page.waitForTimeout(85);await snap('named-'+id);
    assert.equal(await page.evaluate((seq:number)=>(window as any).playNames.get(seq),named.seq),named.card!.name);
    const e=event('enter',id+':OHR',800,{from:point('center'),to:unit(0,3)});
    await frame(e,195);await page.waitForTimeout(70);await snap('landing-'+id);
  }
  const fight=structuredClone(base);
  fight.battleState={attackers:[fight.players['731'].unitZone[0].gamecardId,fight.players['731'].unitZone[2].gamecardId],
    defender:fight.players['954'].unitZone[0].gamecardId,isAlliance:true,battleId:'battle_1'};
  const defense=event('defend','103090329',600,{from:unit(1,0),to:unit(0,0)});
  await frame(defense,160,fight);await page.waitForTimeout(90);await snap('defense');
  await page.waitForTimeout(400);await snap('alliance');
  assert.equal(await page.locator('[data-combat="attack"]:visible').count(),2);
  assert.equal(await page.locator('[data-combat="defend"]:visible').count(),1);
  for(const cause of ['battle','effect'] as const){
    const e=event('destroy','101000063',cause==='battle'?800:900,{cause,from:unit(0,0),to:point('grave')});
    await frame(e,140);await page.waitForTimeout(86);await snap('destroy-'+cause);
  }
  await page.setViewportSize({width:844,height:390});
  const mobile=event('play','102050090:OHR',3000,{holdMs:2400});
  await frame(mobile,500);await page.waitForTimeout(150);await snap('mobile');
  for(const [width,height] of [[844,390],[390,844]]){
    await page.setViewportSize({width,height});
    const entry=event('enter','102050090:OHR',800,{from:point('center'),to:unit(0,3)});
    await frame(entry,195);await page.waitForTimeout(65);await snap('entry-'+width+'x'+height);
  }
  await page.setViewportSize({width:1440,height:810});
  assert.deepEqual(await page.evaluate(()=>(window as any).captions),[],'only the single central play is captioned');
  assert.equal(await page.evaluate(()=>(window as any).rainbow.size),7);
  if(!simulateMissingWebp) {
    const shown=await page.evaluate(()=>[...(window as any).shown]);
    for(const {cardId:id} of OHR_RELEASES){
      assert(shown.includes('play /sfx/'+id+'.webp'));
      assert(shown.includes('enter /sfx/'+id+'.webp'));
    }
    assert(!artRequests.some(url=>url.endsWith('.png')));
    console.log('PASS all WebP portraits actually drawn, no large originals downloaded');
    const draws=await page.evaluate(()=>(window as any).portraits);
    assert(draws.every((d:any)=>Math.abs(d.w/d.h-d.ratio)<.00001));
    for(const width of [1440,844,390]){
      const landings=draws.filter((d:any)=>d.kind==='enter' && d.vw===width);
      assert(landings.length>0,'missing landing at '+width);
      assert(landings.every((d:any)=>d.h<=d.vh*.4),'unexpected second enlarged card at '+width);
    }
    console.log('PASS named rainbow plays at original ratio, only ordinary landings at 1440, 844 and 390px');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS Chromium board, eight rarities, all OHR, two destruction effects, alliance and mobile');
  }
  if(timeline || process.argv.includes('--handoff')) {
    originTime+=7500;
    const firstBatch=structuredClone(base),secondBatch=structuredClone(base);
    const ohr=event('play','102050090:OHR',3000,{holdMs:2400,to:point('waiting'),startAt:originTime});
    const flip=event('pay','101000063',500,{from:point('deck',1),to:point('erosion',1,0),startAt:originTime+4400});
    firstBatch.cinema={events:[ohr],until:originTime+3000,now:originTime};
    secondBatch.cinema={events:[flip],until:originTime+4900,now:originTime+4400};
    const t=await page.evaluate((v:any)=>{
      const w=window as any;
      w.notes=[];w.transitions=[];
      const field=document.querySelector('.battle-field');
      const observer=new MutationObserver(()=>{
        const seq=Number(document.querySelector<HTMLCanvasElement>('canvas[data-seq]')?.dataset.seq);
        if(seq && w.transitions.at(-1)?.[0]!==seq)w.transitions.push([seq,performance.now()]);
        if(!field.hasAttribute('data-cinema-locked') && w.transitions.length){
          w.stopped=performance.now();observer.disconnect();
        }
      });
      observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-cinema-locked','data-seq']});
      const at=performance.now();
      w.publish(null,'disconnect');w.publish(v);
      return at;
    },firstBatch);
    await page.waitForTimeout(1800);
    await page.evaluate((v:any)=>(window as any).publish(v),secondBatch);
    await page.waitForTimeout(150);
    assert.equal(await page.locator('canvas[data-seq="'+ohr.seq+'"]').count(),1);
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached'});
    const receipt=await page.evaluate(()=>{
      const w=window as any;
      return {seen:w.transitions,notes:w.notes,end:w.stopped};
    });
    assert.deepEqual(receipt.seen.map((n:any)=>n[0]),[ohr.seq,flip.seq]);
    assert.deepEqual(receipt.notes.map((n:any)=>n[1]),['play','flip','land']);
    const firstMs=receipt.seen[1][1]-t;
    const secondMs=receipt.end-receipt.seen[1][1];
    assert(firstMs>=2950 && firstMs<3180 && secondMs>420 && secondMs<630,JSON.stringify(receipt));
    assert.deepEqual(errors,[]);
    console.log('PASS next batch at 1800 ms, skipped 1400 ms idle gap, full durations:',Math.round(firstMs),Math.round(secondMs),'ms, all three cues');
  }
  if(timeline) {
    await page.setViewportSize({width:1280,height:720});
    await page.waitForTimeout(2300);
    const recording=record ? await startCapture(page) : null;
    const batch=[
      event('draw','',400,{from:point('deck',1),to:point('hand',1)}),
      ...['102000093','103000081','201000059'].map((ref,i)=>event('pay',ref,500,{from:point('deck'),to:point('erosion',0,i)})),
      event('play','102050090:OHR',3000,{holdMs:2400,to:point('center')}),
      event('enter','102050090:OHR',800,{from:point('center'),to:unit(0,3)}),
      event('attack','101000063',600,{from:unit(0,0),to:point('player',1)}),
      event('defend','103090329',600,{from:unit(1,0),to:unit(0,0)}),
      event('destroy','103090329',800,{cause:'battle',from:unit(1,0),to:point('grave',1)}),
      ...['103000081','102000093'].map((ref,i)=>event('damage',ref,500,{first:!i,from:point('deck',1),to:point('erosion',1,i)})),
      event('destroy','101000063',900,{cause:'effect',from:unit(0,0),to:point('grave')}),
      event('move','101000063',400,{from:point('grave'),to:point('exile')})
    ];
    await page.evaluate(()=>{
      const v=window as any;
      v.notes=[];v.observations=[];v.peak=0;v.intervals=[];v.playNames.clear();v.portraits=[];
      // Playwright polls detached selectors with an increasing delay. Use
      // the committed React attribute instead for the true lock duration.
      const board=document.querySelector('.battle-field');
      new MutationObserver(()=>{
        if(!board.hasAttribute('data-cinema-locked'))v.endAt=performance.now();
      }).observe(board,{attributes:true,attributeFilter:['data-cinema-locked']});
      const buf=new Float32Array(1024);
      let last=performance.now();
      v.observing=true;
      function tick() {
        if(!v.observing)return;
        const t=performance.now();
        v.intervals.push(t-last);last=t;
        const id=Number(document.querySelector<HTMLCanvasElement>('canvas[data-seq]')?.dataset.seq || '0');
        const timer=document.querySelector('[aria-label="演出暂停计时"]')?.parentElement?.textContent;
        const prev=v.observations.at(-1);
        if(id!==prev?.[0] || timer!==prev?.[2]) v.observations.push([id,t,timer]);
        v.analyzer.getFloatTimeDomainData(buf);
        for (const n of buf)v.peak=Math.max(v.peak,Math.abs(n));
        requestAnimationFrame(tick);
      }
      tick();
    });
    let total=0;originTime+=7000;
    for(const e of batch){e.startAt=originTime+total;total+=e.ms;}
    const snapshot=structuredClone(base);
    snapshot.cinema={events:batch,until:originTime+total,now:originTime};
    snapshot.phaseTimerStart=snapshot.cinema.until;
    const startMs=await page.evaluate((v:any)=>{const start=performance.now();(window as any).publish(v);return start;},snapshot);
    await page.waitForTimeout(800);
    snapshot.cinema.now+=800;
    snapshot.pendingQuery={id:'answer',title:'请选择一种效果',type:'SELECT_CHOICE',playerUid:'731',
      minSelections:1,maxSelections:1,options:[{id:'A',label:'选择效果甲'},{id:'B',label:'选择效果乙'}]};
    await page.evaluate((v:any)=>{
      const w=window as any;
      const duplicate=structuredClone(v);
      w.publish(v);w.publish(duplicate);
      w.publish({gameId:v.gameId,phaseTimerStart:v.phaseTimerStart,players:{'731':{timeRemaining:173000}}},'gameTimerUpdate');
    },snapshot);
    await page.mouse.click(380,360);await page.keyboard.press('Escape');await page.mouse.click(40,300,{button:'right'});
    assert.equal(await page.locator('[data-cinema-locked=true][inert]').count(),1);
    const query=page.getByText('选择效果甲',{exact:true});
    assert.equal(await query.count(),0);
    assert.equal(await page.locator('[aria-label="演出暂停计时"]').evaluate((el:Element)=>el.parentElement.textContent),'Ⅱ173s');
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached',timeout:18000});
    const elapsed=await page.evaluate(()=>(window as any).endAt)-startMs;
    await page.waitForTimeout(250);
    await snap('query');
    if(recording)await recording();
    const data=await page.evaluate((at:number)=>{
      const v=window as any;
      v.observing=false;
      return {peak:v.peak,notes:v.notes.map(([id,s,t]:any)=>[id,s,Math.round(t-at)]),
        observations:v.observations.map(([id,t,timer]:any)=>[id,Math.round(t-at),timer]),actions:v.sent,
        intervals:v.intervals.slice(2, -12).sort((a:number,b:number)=>a-b)};
    },startMs);
    const active=data.observations.filter(([id]:any)=>id);
    const stats={elapsed,total,peak:data.peak,observations:active,notes:data.notes,actions:data.actions,
      frameTime:{p50:data.intervals[Math.floor(data.intervals.length*.5)],p95:data.intervals[Math.floor(data.intervals.length*.95)]}};
    await writeFile(path.join(folder,'timeline.json'),JSON.stringify(stats,null,2));
    console.log('Time',elapsed.toFixed(0),'of',total,'peak',data.peak,'frames',stats.frameTime);
    console.log('Cues',data.notes.map((n:any)=>n[1]).join(' '));
    assert(elapsed>=total-120 && elapsed<total+500);
    assert.deepEqual([...new Set(active.map((n:any)=>n[0]))],batch.map(e=>e.seq));
    assert(active.every((n:any)=>n[2]==='Ⅱ173s'));
    assert(data.peak>.01 && data.peak<1);
    assert(!data.actions.some(([k]:any)=>k==='gameAction'));
    assert.deepEqual(data.notes.map((n:any)=>n[1]),['flip','land','flip','land','flip','land',
      'play','land','attack','defend','shatter','hurt','flip','land','flip','land','dissolve']);
    const named=batch.find(e=>e.kind==='play')!, landing=batch.find(e=>e.kind==='enter')!;
    const names=await page.evaluate(()=>[...(window as any).playNames.entries()]);
    assert.deepEqual(names,[[named.seq,named.card!.name]]);
    const ohrAudio=data.notes.filter((n:any[])=>n[0]===named.seq||n[0]===landing.seq);
    assert.deepEqual(ohrAudio.map((n:any[])=>n[1]),['play','land']);
    const arrivals=await page.evaluate((seq:number)=>(window as any).portraits.filter((p:any)=>p.seq===seq),landing.seq);
    if(!simulateMissingWebp)assert(arrivals.length && arrivals.every((p:any)=>p.h<=p.vh*.4 && Math.abs(p.w/p.h-p.ratio)<.00001));
    console.log('PASS one named OHR + 800ms ordinary landing, no separate sound or full-screen cut-in');
    await query.waitFor({state:'visible'});
    console.log('PASS 13 events, duplicate snapshots, 0.8s query, lock, actual Web Audio cues, clock, input');
    await page.emulateMedia({reducedMotion:'reduce'});
    originTime+=total;
    const resume=event('enter','102050090:OHR',800,{from:point('waiting'),to:unit(0,3)});
    const t0=await page.evaluate(()=>performance.now());
    await frame(resume,250);
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached'});
    const remaining=await page.evaluate(()=>(window as any).endAt)-t0;
    assert(remaining>490 && remaining<790,'resumption must occupy only the remaining 550 ms: '+remaining);
    const cues=await page.evaluate((id:number)=>(window as any).notes.filter((n:any)=>n[0]===id).map((n:any)=>n[1]),resume.seq);
    assert.deepEqual(cues,['land']);
    await page.evaluate((v:any)=>(window as any).publish(v),snapshot);
    await page.waitForTimeout(180);
    assert.equal(await page.locator('canvas[data-seq]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS reduced motion, resumed 250ms into normal OHR landing:',Math.round(remaining),'ms, no replay');
    await page.emulateMedia({reducedMotion:'no-preference'});
    originTime+=5000;
    const paid=structuredClone(base);
    const flips=['102000093','103000081','201000059','101000063'].map((ref,i)=>
      event('pay',ref,500,{startAt:originTime+500*i,from:point('deck'),to:point('erosion',0,i)}));
    paid.cinema={now:originTime,events:flips,until:originTime+2000};
    const t1=await page.evaluate((v:any)=>{
      const w=window as any;
      w.notes=[];
      const t=performance.now();w.publish(v);return t;
    },paid);
    await page.waitForTimeout(125);
    paid.cinema.now+=725; // second broadcast arrives 600 ms faster and omits the first flip
    paid.cinema.events=flips.slice(1);
    await page.evaluate((v:any)=>(window as any).publish(v),paid);
    await page.waitForSelector('[data-cinema-locked=true]',{state:'detached'});
    const jitter=await page.evaluate(()=>{const w=window as any;return {end:w.endAt,cues:w.notes};});
    assert.deepEqual(jitter.cues.filter((n:any)=>n[1]==='flip').map((n:any)=>n[0]),flips.map(f=>f.seq));
    assert(jitter.end-t1>1920 && jitter.end-t1<2220);
    console.log('PASS 600 ms jitter, all four flips and landings:',Math.round(jitter.end-t1),'ms');
    originTime+=5000;
    const featured=event('play','101100096:OHR',3000,{holdMs:2400,to:point('center'),startAt:originTime});
    const settle=event('enter','101100096:OHR',800,{from:point('center'),to:unit(0,3),startAt:originTime+3000});
    const rejoining=structuredClone(base);
    rejoining.cinema={events:[featured,settle],until:originTime+3800,now:originTime};
    await page.evaluate((v:any)=>(window as any).publish(v),rejoining);
    await page.waitForTimeout(800);
    rejoining.cinema.now+=800;rejoining.pendingQuery=snapshot.pendingQuery;
    await page.evaluate((v:any)=>(window as any).publish(v),rejoining);
    assert.equal(await query.count(),0);
    assert.equal(await page.locator('[aria-label="演出暂停计时"]').evaluate((el:Element)=>el.parentElement.textContent),'Ⅱ173s');
    rejoining.cinema.now=originTime+2000;
    const t2=await page.evaluate((v:any)=>{
      const w=window as any;
      w.publish(null,'disconnect');
      const t=performance.now();w.publish(v);return t;
    },rejoining);
    await query.waitFor({state:'visible'});
    const sinceRejoin=await page.evaluate(()=>(window as any).endAt)-t2;
    assert(sinceRejoin>1710 && sinceRejoin<2020);
    const resumedNotes=await page.evaluate((seqs:number[])=>(window as any).notes
      .filter((n:any)=>seqs.includes(n[0])).map((n:any)=>n[1]),[featured.seq,settle.seq]);
    assert.deepEqual(resumedNotes,['play','land']);
    console.log('PASS OHR query at 0.8 s and explicit reconnect at 2 s:',Math.round(sinceRejoin),'ms');
    if(!simulateMissingWebp)assert(!artRequests.some(url=>url.endsWith('.png')));
    assert.deepEqual(errors,[]);
  }
} finally {
  listener.close();
  await browser.close();
}

/** Capture just this isolated browser page, including its real Web Audio
 * mix. No system audio, microphone, desktop access or remote endpoints. */
async function startCapture(page:any,file='timeline.webm') {
  const cdp=await page.context().newCDPSession(page);
  await page.evaluate(()=>{
    const browser=window as any;
    const canvas=document.createElement('canvas');
    canvas.width=1280;canvas.height=720;
    const ctx=canvas.getContext('2d');
    const stream=canvas.captureStream(30);
    stream.addTrack(browser.track);
    const chunks:Blob[]=[];
    let busy=false;
    browser.ingest=(data:string)=>{
      if(busy)return;
      busy=true;
      const image=new Image();
      image.onload=()=>{ctx.drawImage(image,0,0,1280,720);busy=false;};
      image.onerror=()=>{busy=false;};
      image.src='data:image/jpeg;base64,'+data;
    };
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8,opus',videoBitsPerSecond:3500000});
    recorder.ondataavailable=e=>{if(e.data.size>0)chunks.push(e.data);};
    browser.finish=()=>new Promise<string>(resolve=>{
      recorder.onstop=()=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result).split(',')[1]);
        reader.readAsDataURL(new Blob(chunks,{type:'video/webm'}));
      };
      recorder.stop();
    });
    recorder.start();
  });
  let transferring=false;
  cdp.on('Page.screencastFrame',async({sessionId,data}:any)=>{
    await cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
    if(transferring)return;
    transferring=true;
    try{await page.evaluate((data:string)=>(window as any).ingest(data),data).catch(()=>{});}
    finally{transferring=false;}
  });
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:84,maxWidth:1280,maxHeight:720,everyNthFrame:2});
  return async()=>{
    await cdp.send('Page.stopScreencast');
    const encoded=await page.evaluate(()=>(window as any).finish());
    const contents=Buffer.from(encoded,'base64');
    assert(contents.includes('A_OPUS') && contents.includes('V_VP8'));
    await writeFile(path.join(folder,file),contents);
    await cdp.detach();
    console.log('Recorded VP8 + Opus',contents.length,'bytes');
  };
}
