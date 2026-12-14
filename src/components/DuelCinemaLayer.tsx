import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { GameState } from '../types/game';
import type { CinemaEvent, CinemaPoint } from '../lib/duelCinema';
import type { CinemaClock } from '../hooks/useDuelCinema';
import { getCardImageUrl } from '../lib/utils';
import { CARD_LIBRARY } from '../services/cardLoader';
import { OHR_RELEASES } from '../lib/ohr';
import { portraitUrl } from './duelArt';
import { attackTrail, drawCinemaFrame, type Pair, type Point } from './duelFrames';
import { DuelMovie } from './duelMovie';

interface LayerProps {
  game: GameState;
  clock: CinemaClock;
  active?: CinemaEvent;
  locked: boolean;
  reduced: boolean;
  cardBackUrl: string;
}

// Keep memory bounded in long games. Only look up a face when the seat
// projection includes a printing; a masked point never consults the deck.
class ArtPool {
  private entries = new Map<string, HTMLImageElement>();
  private portraits = new Map<string, HTMLImageElement>();
  get(url: string, fallback?: string) {
    // Released portraits stay decoded across turns. Board cards and hover
    // previews use the same URL, so they can share the browser's cache.
    if (fallback && this.portraits.has(url)) return this.portraits.get(url)!;
    let image = this.entries.get(url);
    if (image) this.entries.delete(url);
    else {
      image = new Image();
      image.fetchPriority = 'high';
      image.referrerPolicy = 'no-referrer';
      const decode = () => image.decode?.().catch(() => {});
      image.onerror = () => {
        image.onerror = null;
        if (fallback) {
          image.src = fallback;
          decode();
        } else this.entries.delete(url);
      };
      image.src = url;
      decode();
    }
    if (fallback) {
      this.portraits.set(url,image);
      return image;
    }
    this.entries.set(url,image);
    if (this.entries.size > 28) this.entries.delete(this.entries.keys().next().value);
    return image;
  }
  face(ref: string, rarity: string) {
    const original = getCardImageUrl(ref,rarity,false,CARD_LIBRARY[ref]?.availableRarities);
    return rarity === 'OHR' && OHR_RELEASES.some(r => r.cardId === ref)
      ? this.get(portraitUrl(ref),original) : this.get(original);
  }
}

const images = new ArtPool();

export function preloadPortraits() {
  for (const {cardId} of OHR_RELEASES) images.face(cardId,'OHR');
}

// Start downloads directly in the socket callback, not after the library
// and React have rendered the final state. Use only public event fields.
export function preloadCinemaCards(events?: CinemaEvent[]) {
  for (const e of events?.slice(0,10) || []) {
    if (e.card) images.face(e.card.ref,e.card.rarity);
  }
}

function rect(el?: Element | null) {
  if (!el || !el.getClientRects().length) return null;
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? {
    x:box.x+box.width*.5, y:box.y+box.height*.5, w:box.width, h:box.height
  } : null;
}

export function locateCinemaPoint(game:GameState, at:CinemaPoint):Point {
  const uid=game.playerIds[at.owner];
  const p=game.players[uid];
  const anchor=(zone:string) => {
    const key = CSS.escape('player:'+uid+':'+zone);
    return Array.from(document.querySelectorAll('[data-animation-anchor="'+key+'"]')).find(n=>rect(n));
  };
  const zone=at.zone, index=at.index;
  if(zone==='center') {
    const h=Math.min(innerWidth*.56,innerHeight*.37);
    return {x:innerWidth*.5,y:innerHeight*.46,w:h*.735,h};
  }
  if(zone==='waiting') return rect(document.querySelector('[data-cinema-anchor="waiting"]')) ||
    {x:innerWidth-42,y:innerHeight*.5,w:62,h:83};
  let box:Point | null=null;
  if (zone==='erosion') {
    const cards=index>=10?p.erosionBack:p.erosionFront;
    const shown=(index>=10?0:p.erosionBack.filter(Boolean).length)+cards.slice(0,index%10).filter(Boolean).length;
    box=rect(anchor(shown>0?'erosion:'+shown:'erosion')) || rect(anchor('erosion'));
  } else if (zone==='unit') box=rect(anchor('unit:'+index));
  else if (zone==='play') {
    const pile=anchor('play');
    const id=p.playZone?.[index]?.gamecardId;
    box=(id && rect(pile?.querySelector('[data-animation-card-id="'+CSS.escape(id)+'"]'))) || rect(pile);
  }
  else if (zone==='hand' || zone==='player') {
    const hand = anchor('hand');
    box = zone==='hand' ? rect(hand?.querySelectorAll('[data-animation-card-id]')[index]) : null;
    const row=rect(hand);
    if(!box && row)box={...row,w:Math.min(row.h*.74,95),h:Math.min(row.h,130)};
  } else box=rect(anchor(zone));
  if (!box) {
    const strip=rect(anchor('unit-row'));
    const below=strip ? strip.y>innerHeight*.5 : at.owner===0;
    box={x:innerWidth*.5,y:innerHeight*(below?.69:.31),w:90,h:120};
  }
  if(zone==='play' && box.w<30) {
    const h=Math.min(innerHeight*.18,150);
    box={...box,w:h*.75,h};
  }
  return box;
}

function battleLines(game:GameState):Pair[] {
  const battle=game.battleState;
  if (!battle?.attackers?.length || game.gameStatus===2) return [];
  const locate=(id?:string):CinemaPoint|undefined => {
    if (!id) return;
    for (let owner=0;owner<game.playerIds.length;owner++) {
      const index=game.players[game.playerIds[owner]].unitZone.findIndex(c=>c?.gamecardId===id);
      if (index>=0) return {owner,index,zone:'unit'};
    }
  };
  const destination=locate(battle.defender) || locate(battle.unitTargetId);
  const lines:Pair[]=[];
  for (const id of battle.attackers) {
    const start=locate(id);
    if(start) lines.push([locateCinemaPoint(game,start),locateCinemaPoint(game,
      destination || {owner:1-start.owner,index:0,zone:'player'})]);
  }
  return lines;
}

export function DuelCinemaLayer({game,clock,locked,active,reduced,cardBackUrl}:LayerProps) {
  const ref=useRef<HTMLCanvasElement>(null);
  // Duplicate state packets replace event objects, but keep the same decoder.
  const movie=useMemo(()=>new DuelMovie(),[clock]);
  useLayoutEffect(()=>()=>movie.dispose(),[movie]);
  const showCombat=!!game.battleState?.attackers?.length && game.gameStatus!==2;
  useLayoutEffect(()=>{
    const back=images.get(cardBackUrl);
    preloadCinemaCards(clock.queue);
    const canvas=ref.current;
    const ctx=canvas?.getContext('2d');
    if(!ctx || !canvas){movie.pause();return;}
    const face=active?.card ? images.face(active.card.ref,active.card.rarity) : back;
    // The new snapshot may already have removed the waiting tile, while
    // the responder's payment and play still precede its actual departure.
    const departure=clock.queue.find(e=>e.from.zone==='waiting');
    const waiting=departure?.card && active && active.seq<departure.seq &&
      !clock.queue.some(e=>e.seq<departure.seq && e.to.zone==='waiting')
      ? images.face(departure.card.ref,departure.card.rarity) : null;
    const extras=active ? clock.queue.filter(e=>e.seq!==active.seq && e.startAt!==undefined && e.startAt<=active.startAt! && e.startAt+e.ms>active.startAt!) : [];
    const extraFaces=extras.map(e=>e.card ? images.face(e.card.ref,e.card.rarity) : back);
    let rail:Point;
    let raf=0, width=0, height=0;
    let lines:Pair[]=[], pair:Pair;
    let extraPairs:Pair[]=[];
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    let quiet=false;
    const frame=()=>{
      ctx.clearRect(0,0,width,height);
      if(!active || active.kind==='destroy'){
        ctx.save();ctx.globalAlpha=.74;
        for(const path of lines)attackTrail(ctx,path,1,!!game.battleState?.defender);
        ctx.restore();
      }
      if(!active){movie.pause();return;}
      const elapsed=clock.now()-active.startAt!;
      if(elapsed<active.ms && elapsed>=0 && !document.hidden){
        if(rail && waiting?.complete && waiting.naturalWidth) {
          const scale=Math.min(rail.w/waiting.naturalWidth,rail.h/waiting.naturalHeight);
          const w=scale*waiting.naturalWidth,h=scale*waiting.naturalHeight;
          ctx.drawImage(waiting,rail.x-w*.5,rail.y-h*.5,w,h);
        }
        // naturalWidth may become available from the header while the body
        // is still in flight. Drawing that image produces a transparent card.
        const readyBack = back.complete && back.naturalWidth ? back : null;
        for(let i=0;i<extras.length;i++){
          const extra=extras[i];
          const extraElapsed=clock.now()-extra.startAt!;
          if(extraElapsed>=0 && extraElapsed<extra.ms && extraPairs[i]){
            const ef=extraFaces[i];
            drawCinemaFrame(ctx,width,height,extra,extraElapsed,extraPairs[i],ef.complete && ef.naturalWidth ? ef : readyBack,readyBack,quiet);
          }
        }
        const shot=quiet ? undefined : movie.sample(active,elapsed);
        drawCinemaFrame(ctx,width,height,active,elapsed,pair,face.complete && face.naturalWidth ? face : readyBack,readyBack,quiet,shot);
        raf=requestAnimationFrame(frame);
      } else movie.pause();
    };
    const measure=()=>{
      cancelAnimationFrame(raf);
      quiet=reduced||motion.matches;
      if(quiet || document.hidden) movie.pause();
      // The incoming packet can contain a scheduled play before the parent
      // effect has copied it into the local clock queue.
      else if(locked) movie.prepare([...(game.cinema?.events ?? []),...clock.queue]);
      width=canvas.clientWidth;
      height=canvas.clientHeight;
      if(!width || !height){movie.pause();return;}
      const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt(3500000/(width*height)));
      const dw=Math.round(width*ratio),dh=Math.round(height*ratio);
      if(canvas.width!==dw||canvas.height!==dh){canvas.width=dw;canvas.height=dh;}
      ctx.setTransform(ratio,0,0,ratio,0,0);
      if(active) pair=[locateCinemaPoint(game,active.from),locateCinemaPoint(game,active.to)];
      extraPairs=extras.map(e=>[locateCinemaPoint(game,e.from),locateCinemaPoint(game,e.to)]);
      if(waiting) rail=locateCinemaPoint(game,departure.from);
      lines=battleLines(game);
      frame();
    };
    measure();
    window.addEventListener('resize',measure);
    document.addEventListener('visibilitychange',measure);
    motion.addEventListener('change',measure);
    return ()=>{
      cancelAnimationFrame(raf);
      window.removeEventListener('resize',measure);
      document.removeEventListener('visibilitychange',measure);
      motion.removeEventListener('change',measure);
    };
  },[game,clock,locked,active,reduced,cardBackUrl,movie]);
  if(!locked && !showCombat)return null;
  return createPortal(<canvas className="duel-cinema" ref={ref}
    data-locked={locked || undefined} data-seq={active?.seq} data-kind={active?.kind}
    aria-label={locked?'正在播放对局演出':'参战单位的攻击路径'} />,document.body);
}
