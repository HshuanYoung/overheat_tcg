// Shared callback test entry point. The caller supplies fixture layouts, never functions.
// Keep this module free of Node APIs: it is compiled with the card modules for the Lua test CLI.
import { SERVER_CARD_LIBRARY } from '../../server/card_loader';
import { ServerGameService } from '../../server/ServerGameService';
import { EventEngine } from '../../src/services/EventEngine';

const web: any = ServerGameService;
const slots = ['unitZone','itemZone','hand','grave','exile','erosionFront','erosionBack','playZone','deck'];
const locations = ['UNIT','ITEM','HAND','GRAVE','EXILE','EROSION_FRONT','EROSION_BACK','PLAY','DECK'];
const hooks = ['condition','cost','applyContinuous','execute','onCostResolve','onQueryResolve','resolve'];

// Instrument only the requested effect, preserving its real index. Supporting cards retain
// printed stats, names, colors, factions and static wealth, without unrelated event chains.
function instance(ref: string, tag: string, zone: string, index: number, calls: string[], keywords: boolean) {
  const base: any = SERVER_CARD_LIBRARY[ref];
  if (!base) throw new Error('unknown fixture card ' + ref);
  const card: any = { ...base, effects: [], cardlocation: zone, gamecardId: tag, probeTag: tag,
    colorReq: { ...base.colorReq }, baseColorReq: { ...base.colorReq }, baseAcValue: base.acValue,
    basePower: base.basePower ?? base.power, baseDamage: base.baseDamage ?? base.damage,
    baseIsrush: !!base.isrush, baseGodMark: !!base.godMark, isExhausted: false,
    displayState: zone==='DECK' || zone==='EROSION_BACK' ? 'FRONT_FACEDOWN' : 'FRONT_UPRIGHT' };
  if (index >= 0) {
    for (let i=0; i<index; ++i) card.effects.push({type:'INACTIVE'});
    const effect: any = { ...base.effects[index] };
    for (const name of hooks) {
      const callback = effect[name];
      if (callback) {
        effect[name] = (...args: any[]) => {
          if (!calls.includes(name)) calls.push(name);
          return callback(...args);
        };
      }
    }
    card.effects.push(effect);
  } else {
    for (const effect of base.effects || []) {
      if (effect.type==='CONTINUOUS' && effect.wealthValue>0 && !effect.applyContinuous)
        card.effects.push({...effect});
      else if (keywords) card.effects.push({id:effect.id,type:effect.type==='TRIGGER'?'INACTIVE':effect.type,
        description:effect.description,content:effect.content});
    }
  }
  return card;
}

function makeBoard(r: any, calls: string[]) {
  const g: any = {
    gameId:'fixture', phase:r.phase, turnCount:5, gameStatus:1, isCountering:0,
    playerIds:['a','b'], currentTurnPlayer:r.otherTurn ? 1 : 0,
    players:{}, counterStack:[], triggeredEffectsQueue:[], pendingResolutions:[],
    logs:[], passCount:0, effectUsage:{}, skipResolutionDelay:true, phaseTimerStart:Date.now()
  };
  let source: any;
  for (const uid of g.playerIds) {
    const p: any = { uid, displayName:uid, isFirst:uid==='a', isTurn:uid===g.playerIds[g.currentTurnPlayer],
      hasExhaustedThisTurn:[], factionsUsedThisTurn:[], timeRemaining:60, mulliganDone:true,
      confrontationStrategy:'ON' };
    g.players[uid]=p;
    const layout = r[uid];
    let serial=0;
    for (let i=0; i<slots.length; ++i) {
      const cards: any[]=[];
      p[slots[i]]=cards;
      for (const key of layout[i]) {
        const own=key==='@';
        const c=instance(own ? r.ref : key, own ? 'self' : uid+serial, locations[i], own ? r.index : -1, calls,!!r.keywords);
        if (own) source=c;
        ++serial;
        if (i===0 && !own && (cards.length===2 || r.rotated)) {
          c.isExhausted=true;
          c.displayState='FRONT_HORIZONTAL';
        }
        cards.push(c);
      }
      const width = i<2 ? 6 : i===5 || i===6 ? 10 : 0;
      while (cards.length<width) cards.push(null);
    }
    p.isGoddessMode=layout[5].length+layout[6].length>=10;
  }
  if (!source) throw new Error('no source');
  const a=g.players.a, b=g.players.b;
  // Optional snapshots represent moves made earlier in the same turn. These are
  // conditions for the probe, not assertions that the earlier effect was exercised.
  if (r.history) {
    const turn=g.turnCount;
    const d:any={lastMovedByEffectTurn:turn,lastMovedToZone:source.cardlocation,lastMovedFromZone:r.from};
    if (source.cardlocation==='UNIT') {
      source.playedTurn=turn;
      if (r.from==='GRAVE') d.enteredFromGraveTurn=turn;
      const helper=a.grave.find((x:any)=>x.id===r.history);
      if (helper) {
        d.lastMoveEffectSourceCardId=helper.gamecardId;
        if (helper.fullName.includes('神仪')) {
          d.placedByShingiEffectSourceCardId=helper.gamecardId;
          d.placedByShingiEffectSourceName=helper.fullName;
        }
      }
      if (r.history==='promotion') {
        d.placedByPromotionTurn=turn;
        d.placedByPromotionSourceCardId=a.grave[0].gamecardId;
      }
      if (r.history==='irodori') d.enteredByIrodoriTurn=turn;
      if (r.history==='equipment') a.itemZone[0].equipTargetId=source.gamecardId;
      if (r.history==='combat') d.dealtCombatDamageTurn=turn;
      if (r.history==='power') {
        source.temporaryPowerBuff=2000;
        source.power=(source.basePower || 0)+2000;
      }
    }
    if (r.history==='exile') { a.exiledFromErosionTurn=turn; a.cardExiledTurn=turn; }
    if (r.history==='draw') a.drawnByEffectTurn=turn;
    if (r.history==='bounce') a.hasUnitReturnedThisTurn=true;
    source.data=d;
  }
  const attacker=r.otherTurn ? b.unitZone[0] : r.allyAttack ? a.unitZone[1] : a.unitZone[0];
  const defender=r.otherTurn ? a.unitZone[0] : b.unitZone[0];
  const attackers=attacker ? [attacker.gamecardId] : [];
  if (r.alliance && attacker) attackers.push((r.otherTurn ? b : a).unitZone[r.allyAttack ? 2 : 1].gamecardId);
  if (r.battle) {
    g.battleState={battleId:'test', attackers, isAlliance:!!r.alliance, defender:defender.gamecardId};
    if (r.alliance) {
      const second=(r.otherTurn ? b : a).unitZone[r.allyAttack ? 2 : 1];
      second.isExhausted=true;
      second.displayState='FRONT_HORIZONTAL';
    }
    for (const unit of [attacker,defender]) {
      unit.isExhausted=true;
      unit.displayState='FRONT_HORIZONTAL';
    }
  }
  const origin = r.origin==='enemy' ? b.unitZone[0] : r.origin==='ally' ? a.unitZone[1] :
    r.origin==='exiled' ? a.exile[0] : r.origin==='story' ? a.playZone[0] :
    r.origin==='grave' ? a.grave[0] : source;
  const moved = r.event==='CARD_LEFT_ZONE' || r.event==='CARD_LEFT_FIELD' || r.event==='CARD_EXILED';
  const to = r.event==='CARD_LEFT_FIELD' ? 'GRAVE' : r.event==='CARD_EXILED' ? 'EXILE' : origin.cardlocation;
  if (r.resonance) origin.data={resonanceSourceCardId:origin===source ? a.unitZone[0].gamecardId : source.gamecardId};
  const by=r.otherEffect ? b.unitZone[0] : source;
  const event:any = {
    type:r.event, sourceCard:origin, sourceCardId:origin.gamecardId, targetCardId:origin.gamecardId,
    playerUid:r.origin==='enemy' ? 'b' : 'a',
    data: { zone:moved ? r.from : origin.cardlocation, sourceZone:r.from, targetZone:to, fromZone:r.from, toZone:to,
      source:r.battle ? 'BATTLE' : 'EFFECT', phase:r.phase, direction:r.vertical ? 'VERTICAL' : 'HORIZONTAL', isAlliance:!!r.alliance, attackerIds:attackers,
      defenderId:defender?.gamecardId, targetPlayerUid:'b', amount:1, isEffect:true, isCost:false,
      effectSourceCardId:by.gamecardId, effectSourcePlayerUid:r.otherEffect ? 'b' : 'a', cards:[origin] }
  };
  return {g, a, source, event};
}

// Instance ids can be regenerated on a zone change. Compare identities by fixture
// tag and retain exact zone order, modifiers and exhaustion, not timestamps or log ids.
function snapshot(g: any) {
  const result: string[]=[];
  for (const uid of g.playerIds) {
    const p=g.players[uid];
    for (const name of slots) {
      const zone: string[]=[];
      for (const c of p[name]) {
        if (!c) { zone.push('-'); continue; }
        let token=c.probeTag || c.id;
        if (name==='unitZone' || name==='itemZone' || c.probeTag==='self') {
          token+=':'+ (c.power ?? 0) + ':' + (c.damage ?? 0) + ':' + (c.isExhausted ? 1 : 0);
          token+=':'+ (c.temporaryExtraColors || []).join(',');
          token+=':'+ (c.isrush ? 'r':'')+(c.isHeroic ? 'h':'')+(c.isAnnihilation ? 'a':'')+
            (c.isShenyi ? 's':'')+(c.godMark ? 'g':'')+(c.canAttack===false ? 'x':'')+
            (c.data?.cannotDefendTurn===g.turnCount ? 'b':'')+(c.equipTargetId ? 'e':'');
        }
        zone.push(token);
      }
      result.push(zone.join('/'));
    }
  }
  return result;
}

function payment(g: any, p: any, cost: number, id: string, color: string, excluded: string[]) {
  const required=Math.abs(cost);
  if (cost<0) {
    const front=p.erosionFront.filter((x:any)=>!!x && x.gamecardId!==id);
    return {erosionFrontIds:front.slice(0,required).map((x:any)=>x.gamecardId)};
  }
  const capacity=9-p.erosionFront.filter((x:any)=>!!x).length-p.erosionBack.filter((x:any)=>!!x).length;
  const need=Math.max(0,cost-Math.max(0,capacity));
  const crystal=p.hand.find((x:any)=>x.feijingMark && x.color===color && x.gamecardId!==id);
  const ready=p.unitZone.filter((x:any)=>x && !excluded.includes(x.gamecardId) && web.canExhaustForDeclaration(x,g));
  if (need>0 && crystal) return {feijingCardId:crystal.gamecardId,
    exhaustUnitIds:ready.slice(0,Math.max(0,need-3)).map((x:any)=>x.gamecardId)};
  return {exhaustUnitIds:ready.slice(0,need).map((x:any)=>x.gamecardId)};
}

function choice(g: any, q: any, r: any) {
  if (q.type==='SELECT_PAYMENT') {
    const p=g.players[q.playerUid];
    const ctx=q.context || {};
    const id=ctx.paymentTargetId || ctx.targetCardId || ctx.targetId || ctx.sourceCardId;
    const c=web.findCardById(g,id);
    const cost=c && ctx.useEffectiveCardCost ? web.getEffectivePlayCost(p,c,g) : q.paymentCost || 0;
    const pay=payment(g,p,cost,id,c?.color || q.paymentColor,ctx.paymentOptions?.excludeExhaustUnitIds || []);
    return {cards:['payment:'+cost],pick:[JSON.stringify(pay)]};
  }
  const cards: string[]=[], ids: string[]=[];
  for (const opt of q.options || []) {
    const byCard=opt.card && q.type!=='SELECT_CHOICE';
    const stable=byCard ? opt.card.probeTag || opt.card.id : opt.value || opt.optionCode || opt.label || opt.id;
    const id=byCard ? opt.card.gamecardId : opt.id || opt.selectionId || opt.value;
    if (id) { ids.push(id); cards.push(stable || '?'); }
  }
  const n=Math.max(q.minSelections || 0, (q.maxSelections ?? 1)>0 && ids.length>0 ? 1 : 0);
  const pick=ids.slice(0,n);
  if (q.callbackKey==='TRIGGER_CHOICE') return {cards, pick:['YES']};
  // Known top card in this synthetic fixture exercises the positive name branch.
  // The offline game driver never makes this choice on behalf of a player.
  if (r.nameTest && q.type==='SELECT_CHOICE') {
    const deck=g.players[q.playerUid].deck;
    const pos=cards.indexOf(deck[deck.length-1]?.fullName);
    if (pos>=0) return {cards,pick:[ids[pos]]};
  }
  if (r.albert && q.callbackKey==='EFFECT_RESOLVE' && q.context?.effectId==='104030415_cycle_adventurer_through_erosion') {
    const i=cards.indexOf(r.costTag);
    if (i>=0) return {cards, pick:[ids[i]]};
  }
  return {cards,pick};
}

// Test-only fixtures may supply the state left by a preceding play. Never
// change rule callbacks, library cards, their limits, or condition results.
function pathParts(key: string) {
  const parts:string[]=[];
  let part='';
  for (let i=0;i<=key.length;++i) {
    if (i<key.length && key[i]!=='.') { part+=key[i]; continue; }
    if (!part || ['__proto__','constructor','prototype','effects'].includes(part))
      throw new Error('invalid fixture path '+key);
    parts.push(part);
    part='';
  }
  return parts;
}
function reference(roots:any,value:any):any {
  if (typeof value==='string' && value.startsWith('@')) {
    let obj=roots;
    for (const key of pathParts(value.slice(1))) obj=obj[key];
    return obj;
  }
  if (Array.isArray(value)) return value.map(v=>reference(roots,v));
  if (value && typeof value==='object') {
    const o:any={};
    for (const key of Object.keys(value)) {
      pathParts(key);
      o[key]=reference(roots,value[key]);
    }
    return o;
  }
  return value;
}
function setup(roots:any,data:any) {
  for (const key of Object.keys(data)) {
    const path=pathParts(key);
    if (path.length<2 || !['g','a','b','source','event'].includes(path[0])) throw new Error('invalid root');
    let current=roots[path[0]];
    for (let i=1;i<path.length-1;i++) {
      if (current[path[i]]===null || current[path[i]]===undefined) current[path[i]]={};
      current=current[path[i]];
      if (typeof current!=='object') throw new Error('invalid fixture parent '+key);
    }
    current[path[path.length-1]]=reference(roots,data[key]);
  }
}

async function run(r: any) {
  const calls: string[]=[], steps: any[]=[];
  const {g,a,source,event}=makeBoard(r,calls);
  if (r.setup) setup({g,a,b:g.players.b,source,event},r.setup);
  const e=source.effects[r.index];
  let stage='start', detail='';
  const finish=(status: string) => {
    return {ref:r.ref,index:r.index,effect:e?.id || '-',status,stage,detail,calls,steps,
      phase:g.phase,winner:g.winnerId || '-',reason:g.winReason || '-',board:snapshot(g)};
  };
  if (!e) return finish('plain');
  try {
    // The real movement replacement sends this unit directly to exile.
    // A graveyard callback would be too late and should not fire twice.
    if (e.id==='103000463_leave_exile' && source.cardlocation==='UNIT' &&
        source.data?.exileWhenLeavesFieldSourceName) {
      stage='moveReplacement';
      web.moveCard(g,'a','UNIT','a','GRAVE',source.gamecardId,{isEffect:true});
      return finish(a.exile.includes(source) && !a.grave.includes(source) && !a.unitZone.includes(source)
        ? 'replacement' : 'unreached');
    }
    if (r.respond) {
      const b=g.players.b;
      stage='prior';
      if (r.respond==='attack') await web.declareAttack(g,'b',[b.unitZone[0].gamecardId],false);
      else await web.playCard(g,'b',b.hand[0].gamecardId,{});
      if (g.priorityPlayerId!=='a' || g.phase!=='COUNTERING') return finish('noWindow');
    }
    stage='check';
    const play=source.type==='STORY' && source.cardlocation==='HAND' &&
      (e.type==='ACTIVATE' || e.type==='ACTIVATED');
    const zone=play && e.triggerLocation?.includes('PLAY') ? 'PLAY' : source.cardlocation;
    if (!e.battleDestroySave) {
      const check=web.checkEffectLimitsAndReqs(g,'a',source,e,zone,e.type==='TRIGGER' ? event : undefined);
      if (!check.valid) { detail=check.reason || ''; return finish('blocked'); }
    }
    if (e.type==='CONTINUOUS') {
      stage='continuous';
      EventEngine.recalculateContinuousEffects(g);
      return finish(calls.includes('applyContinuous') ? 'resolved' : e.applyContinuous ? 'unreached' : 'marker');
    }
    if (e.battleDestroySave) {
      stage='beforeDestroy';
      await web.destroyUnit(g,'a',a.unitZone[0].gamecardId,false,'b');
    } else if (e.type==='TRIGGER') {
      stage='event';
      EventEngine.dispatchEvent(g,event);
      const hit=g.triggeredEffectsQueue.some((item:any)=>item.effect?.id===e.id && item.card===source);
      if (!hit) return finish('notQueued');
      await web.checkTriggeredEffects(g);
    } else if (play) {
      stage='play';
      const can=web.canPlayCard(g,a,source);
      if (!can.canPlay) { detail=can.reason || ''; return finish('blocked'); }
      const cost=web.getEffectivePlayCost(a,source,g);
      await web.playCard(g,'a',source.gamecardId,payment(g,a,cost,source.gamecardId,source.color,[]));
    } else {
      stage='activate';
      await web.activateEffect(g,'a',source.gamecardId,r.index);
    }
    for (let i=0;i<14;++i) {
      if (g.pendingQuery) {
        const q=g.pendingQuery;
        stage=q.callbackKey || q.type;
        const {cards,pick}=choice(g,q,r);
        steps.push({kind:stage,player:q.playerUid,mode:q.context?.costType || q.context?.step || q.context?.effectId || '-',
          min:q.minSelections ?? 0,max:q.maxSelections ?? 0,cards});
        if (!pick.length && q.minSelections>0) return finish('noChoice');
        await web.handleQueryChoice(g,q.playerUid,q.id,pick);
      } else if (g.phase==='COUNTERING' && g.priorityPlayerId) {
        stage='pass';
        steps.push({kind:stage,player:g.priorityPlayerId,stack:g.counterStack.map((x:any)=>x.type),
          paid:a.grave.map((c:any)=>c.probeTag || c.id)});
        await web.passConfrontation(g,g.priorityPlayerId);
      } else {
        stage='done';
        const action=calls.includes('execute') || calls.includes('onQueryResolve') || calls.includes('resolve') ||
          (e.battleDestroySave && calls.includes('onCostResolve') && a.unitZone.includes(source));
        return finish(action ? 'resolved' : e.execute || e.onQueryResolve ? 'unreached' : 'marker');
      }
    }
    return finish('pending');
  } catch (err:any) {
    detail=err?.message || String(err);
    const expected=detail.includes('合法') || detail.includes('条件') || detail.includes('无法') ||
      detail.includes('费用') || detail.includes('阶段') || detail.includes('选择') || detail.includes('不足');
    return finish(expected ? 'rejected' : 'error');
  }
}

export function probe(request: any): any {
  // Compare the actual static rule data, including limits, zone lists and
  // replacement flags, separately from the instrumented callback scenarios.
  if (request.inspect) {
    const rules:any={};
    for (const ref of request.inspect) rules[ref]=SERVER_CARD_LIBRARY[ref].effects;
    return rules;
  }
  return run(request);
}
