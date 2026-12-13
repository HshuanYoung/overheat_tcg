// Supplemental callback fixtures. We reconstruct the preceding move or turn marker,
// then let the real trigger condition, queue, payment and resolution run unchanged.
// A recorded prior event is not itself a replay of the earlier chain of abilities.
import assert from 'node:assert/strict';
import { SERVER_CARD_LIBRARY as lib } from '../server/card_loader';
import { ServerGameService as web } from '../server/ServerGameService';

const zones=['UNIT','ITEM','HAND','GRAVE','EXILE','EROSION_FRONT','EROSION_BACK','PLAY','DECK'];
const W='101130233', R='102050240', G='103090253', B='104020250', Y='105110348';
const white='101130231', red='102050356', green='103090076', blue='104020251', yellow='105110224';
const shingi='201140101', alchemy='205000103', blueprint='305110061';
const filler=[W,R,G,B,Y,white,red,green,blue,yellow,'102000245','103000215','103090329','104000263','104010219','104020067','105110226','105120264','105120265'];

function side():string[][] {
  return [[W,R,B],['301000048'],[white,red,blue],[W,R,B],[G],[white,red,yellow],[green,blue],[],[]];
}

function finish(rows:string[][], source:any, slot?:string) {
  if (slot && slot!=='DECK') rows[zones.indexOf(slot)].unshift('@');
  const ids=rows.flat().map(id=>id==='@'? source.id:id);
  for (let i=0;ids.length<(slot==='DECK'?49:50);++i) {
    const id=filler[i%filler.length];
    if (ids.filter(x=>x===id).length<4) {
      ids.push(id);
      rows[8].push(id);
    }
  }
  if (slot==='DECK') rows[8].push('@');
  const valid=web.validateDeck(rows.flat().map(id=>id==='@'?source:lib[id]));
  assert.ok(valid.valid,source.uniqueId+': '+valid.error);
}

export function triggerFixture(r:any, c:any, e:any, index:number, attempt:number) {
  if (e?.type!=='TRIGGER' || !e.triggerEvent) return;
  const a=side(), b=side(), s:Record<string,any>={};
  b[0].push(Y);
  const card=c.id;
  let slot=e.triggerLocation?.[0] || c.type;
  const event=Array.isArray(e.triggerEvent)?e.triggerEvent[0]:e.triggerEvent;
  const req:any={ a,b,event,setup:s,origin:'self',phase:event==='TURN_END'?'END':'MAIN',from:'HAND',
    history:'',respond:'',resonance:false,allyAttack:false,otherTurn:false,battle:false,alliance:false,
    rotated:false,otherEffect:false,vertical:false };
  const self='@source.gamecardId';
  const data=(x:any)=>{s['source.data']=x;};
  const payload=(x:any)=>{for (const key of Object.keys(x)) s['event.data.'+key]=x[key];};
  const origin=(ref:string,uid=ref.startsWith('b.')?'b':'a')=>{
    s['event.sourceCard']='@'+ref;
    s['event.sourceCardId']=s['event.targetCardId']='@'+ref+'.gamecardId';
    s['event.playerUid']=uid;
  };
  const move=(ref:string,from:string,to:string,by='a.unitZone.1',cost=false)=>{
    origin(ref);
    req.from=from;
    payload({ zone:req.event==='CARD_ENTERED_ZONE'?to:from, targetZone:to, toZone:to,
      isEffect:!cost, isCost:cost, effectSourcePlayerUid:by.startsWith('b.')?'b':'a',
      effectSourceCardId:'@'+by+'.gamecardId', cards:['@'+ref] });
    if (cost) s[ref+'.data']={lastMovedAsCostTurn:5,lastMovedAsCostSourceCardId:'@'+by+'.gamecardId'};
  };
  const destroyed=(ref:string,battle=true)=>{
    req.event=battle?'CARD_DESTROYED_BATTLE':'CARD_DESTROYED_EFFECT';
    origin(ref);
    req.phase=battle?'DAMAGE_CALCULATION':'MAIN';
    payload({source:battle?'BATTLE':'EFFECT',targetZone:'GRAVE',sourcePlayerId:'a',isEffect:!battle});
  };
  const exhaust=(ref:string)=>{
    s[ref+'.isExhausted']=true;
    s[ref+'.displayState']='FRONT_HORIZONTAL';
  };
  const goddess=(p:string[][])=>{p[6]=[green,blue,'102000245','103000215','104010219','104020067','105120265'];};
  const enemyTurn=()=>{req.otherTurn=true;s['event.playerUid']='b';};
  switch (card) {
    // Delayed markers stored on the player or the moved instance.
    case '101000293':
      a[3][0]=Y; a[8].push('101000291');
      s['a.seisoRecruitMarks']=[{turn:5,targetId:'@a.grave.0.gamecardId',sourceCardId:self}];
      destroyed('a.grave.0');
      break;
    case '101000501':
      req.phase='BATTLE_FREE';
      data({returnFromExileAfterBattleTurn:5});
      break;
    case '101060059':
      a[3].unshift('302050013'); a[8].push('304010051');
      destroyed('a.grave.0',false);
      break;
    case '101130201':
      a[0]=[W,white]; a[8].push(card);
      destroyed('source');
      break;
    case '101130203':
      req.otherTurn=true;
      a[0]=[W,white]; goddess(a);
      break;
    case '101130376': move('a.hand.0','UNIT','HAND','b.unitZone.0'); break;
    case '101140097': move('a.deck.0','GRAVE','DECK'); break;
    case '101140098': goddess(a); data({tenFormActive:true,tenFormOwnerUid:'a',tenFormActivatedTurn:3}); break;
    case '101140100':
      a[0]=['101140062','101140345'];
      s['a.blinkReturns']=[{cardId:'@a.exile.0.gamecardId',ownerUid:'a',zone:'UNIT',slotIndex:4,sourceCardId:self,afterTurn:5}];
      break;
    case '101140151':
      enemyTurn();
      s['a.escortReturns']=[{cardId:'@a.exile.0.gamecardId',ownerUid:'a',zone:'UNIT',slotIndex:4,sourceCardId:self,returnTurn:5}];
      break;
    // Cycle: enter against a wider field and send two face-up cards of the right color.
    case '101140230': case '102050479': case '103080262': case '104020477': case '105110480':
      a[0]=[];
      if (card==='101140230') a[8].push('201000058');
      a[5]=filler.filter(id=>lib[id].color===c.color).slice(0,2);
      s['source.__playSnapshot']={sourceZone:'HAND'};
      payload({isEffect:false});
      data({lastMovedFromZone:'HAND'});
      break;
    case '101140343': case '101140374': case '101140395':
      a[3].unshift(shingi);
      move('source','UNIT','EXILE','a.grave.0',true);
      break;
    case '101140344': case '101140347':
      slot='GRAVE'; req.event='CARD_ENTERED_ZONE';
      a[3].unshift('201140100','101000063','102050090');
      move('source','UNIT','GRAVE','b.unitZone.0');
      if (card==='101140347') data({placedByShingiEffectSourceCardId:'@a.grave.1.gamecardId',placedByShingiEffectSourceName:'@a.grave.1.fullName'});
      break;
    // A cost is not an effect destruction. Track both the zone change and the payer.
    case '102000279': case '102060320': case '102060393': case '302000058':
      if (card==='102060320') {slot='GRAVE';a[8].push(card);}
      move(slot==='GRAVE'?'source':'a.grave.0','UNIT','GRAVE','a.unitZone.1',true);
      if (card==='302000058') data({lastEquipTargetId:'@a.grave.0.gamecardId',lastEquipTargetLostTurn:5});
      break;
    case '102000372': case '102070358':
      destroyed('b.grave.0',false);
      a[8].push('102070357');
      break;
    case '102050089': case '102050238':
      req.phase='DAMAGE_CALCULATION';
      s['event.playerUid']='b'; payload({attackerIds:[self],source:'BATTLE'});
      exhaust('source');
      a[8].push('102050090');
      break;
    case '102050259':
      goddess(a); payload({damageSource:'EFFECT',effectSourcePlayerUid:'a'});
      break;
    case '102050390': case '102050391':
      s['source.hasAttackedThisTurn']=true; exhaust('source');
      a[8].push(card==='102050390'?'102050391':'102050392');
      break;
    case '102050429':
      goddess(a); a[5]=['102050430','102050431',red];
      break;
    case '102060433':
      a[7]=['202000153']; a[0]=['102060320',R];
      origin('a.playZone.0');
      break;
    // Resonance tags the actual exiled card with the field unit paying the cost.
    case '103000333': case '103000334': case '103090328': case '103090330': case '103090421': case '103090505': {
      const by=(card==='103000333'||card==='103090328')?'source':'a.unitZone.'+(slot==='EXILE'?0:1);
      if (by!=='source') a[0][0]='103090422';
      const target=slot==='EXILE'?'source':'a.exile.0';
      a[4][0]=card==='103000333'?'103000334':card==='103090421'?'103090180':'303090069';
      a[3].push('103000334','303090069');
      // The god and the item must not be offered as non-god Silver Music units.
      if (card==='103090505') a[3].push('103090421','103090422','103090327');
      move(target,'GRAVE','EXILE',by,true);
      s[target+'.data'].resonanceSourceCardId='@'+by+'.gamecardId';
      break;
    }
    case '103000424':
      destroyed('source'); payload({attackerIds:[self]});
      break;
    case '103000425': case '305000074':
      enemyTurn(); req.phase='START';
      a[0]=['103100129','101000063'];
      break;
    case '103000463':
      // CARD_LEFT_FIELD is emitted with the same object still in UNIT. The
      // printed trigger listens in GRAVE only and does not opt in to snapshots.
      slot=attempt%2===0?'UNIT':'GRAVE';
      move('source','UNIT','GRAVE','b.unitZone.0');
      data({exileWhenLeavesFieldSourceName:c.fullName});
      break;
    case '103000493':
      req.phase='DAMAGE_CALCULATION'; req.battle=true; b[0][0]='102050391';
      break;
    case '103000500': move('b.deck.0','GRAVE','DECK','b.unitZone.1'); break;
    case '103080182': case '103080185':
      a[7]=['203000075']; origin('a.playZone.0'); s['event.targetCardId']=self;
      payload({isSpiritEffect:true,effectSourceCardId:'@a.playZone.0.gamecardId'});
      break;
    case '103080212': case '303080070':
      s['a.unitsReturnedToDeckThisTurn']=3; a[8].push('103080181');
      break;
    case '103080315': move('a.deck.0','UNIT','DECK'); break;
    case '103080316': a[3].push('103080313'); exhaust('source'); data({enteredByCubEffectTurn:5}); break;
    case '103090248': case '104020246': case '105120254':
      enemyTurn();
      a[0][0]=card==='103090248'?'103090180':card==='104020246'?'104020339':'105120167';
      origin('b.unitZone.0'); exhaust('b.unitZone.0');
      payload({attackerIds:['@b.unitZone.0.gamecardId']});
      break;
    case '103090257': data({playedUsingFeijingTurn:5}); break;
    case '104000269': move('a.unitZone.1','HAND','UNIT'); break;
    case '104000271':
      destroyed('b.grave.0'); exhaust('source'); exhaust('a.unitZone.1');
      s['a.canglanBattleSupportTurn']=5;
      s['a.canglanBattleSupportSourceCardId']=self;
      s['a.canglanBattleSupportTargetId']='@a.unitZone.1.gamecardId';
      payload({attackerIds:['@a.unitZone.1.gamecardId']});
      break;
    case '104010172':
      a[6].pop(); a[2].push('104010219');
      move('source','UNIT','HAND');
      break;
    case '104010268':
      move('a.grave.1','UNIT','GRAVE','b.unitZone.0');
      s['a.grave.1.data']={fuhuaDrawOnLeaveTurn:5,fuhuaDrawOnLeaveControllerUid:'a',fuhuaDrawOnLeaveSourceCardId:self};
      break;
    case '104020069':
      a[0]=[B,blue]; b[0]=[W,R,Y];
      break;
    case '104020304': a[8].push('304020009'); break;
    case '104020490':
      // The cost needs the original rotation event after targets are declared.
      a[0][0]='102000150';
      origin('b.unitZone.2'); payload({direction:'HORIZONTAL',effectSourcePlayerUid:'a',effectSourceCardId:'@a.unitZone.1.gamecardId'});
      break;
    case '104030125': payload({reason:'MAIN_PHASE_START'}); break;
    case '104040464': a[5]=['102040456','105040457']; break;
    case '105000229': a[8].push('305000017'); break;
    case '105000323':
      req.keywords=true; a[0][0]='101000280';
      break;
    case '105000325':
      a[0]=[W,R,G,B,Y]; req.rotated=true;
      data({enteredBy105000325ActivateTurn:5});
      break;
    // Prior alchemy moves must point back at the same story as the deck entry.
    case '105000353': case '105000354': case '105120165': {
      a[3].push(alchemy); a[8].push('105000353');
      const moved={lastMovedByEffectTurn:5,lastMoveEffectSourceCardId:'@a.grave.3.gamecardId'};
      s['a.grave.0.data']={...moved,lastMovedFromZone:'UNIT',lastMovedToZone:'GRAVE',
        sentToGraveFromFieldByEffectTurn:5,sentToGraveFromFieldByEffectSourceCardId:moved.lastMoveEffectSourceCardId};
      data({...moved,enteredFromDeckByAlchemyTurn:5,lastMovedFromZone:'DECK',lastMovedToZone:'UNIT'});
      if (card==='105000354') {destroyed('b.grave.0');payload({attackerIds:[self]});}
      else move('source','DECK','UNIT','a.grave.3');
      break;
    }
    case '105000384': case '305000062':
      slot='GRAVE'; a[3].unshift(alchemy); a[8].push('305000062');
      move('source',c.type,'GRAVE','a.grave.1');
      data({lastMovedFromZone:c.type,lastMovedToZone:'GRAVE',lastMovedByEffectTurn:5,lastMoveEffectSourceCardId:'@a.grave.1.gamecardId'});
      break;
    case '105000408':
      move('b.exile.0','UNIT','EXILE','source'); payload({exileWhenLeavesFieldSourceCardId:self});
      break;
    case '105000446':
      a[0][0]='105000470';
      origin('a.unitZone.0'); payload({cards:['@source'],sourceCardName:'@a.unitZone.0.fullName'});
      break;
    case '105110114': goddess(a); data({enteredGoddessTurn_105110114:5}); break;
    case '105110351': case '105110386':
      a[3].push(blueprint);
      move('source','DECK','UNIT','a.grave.3'); data({placedByBlueprintEffectTurn:5,placedByBlueprintSourceCardId:'@a.grave.3.gamecardId'});
      break;
    case '105110382':
      move('b.unitZone.0','GRAVE','UNIT','b.unitZone.1'); a[8].push(Y);
      break;
    case '105110442':
      // One god the player controls, distinct from the entering unit.
      a[0]=['105120167',Y];
      s['source.__playSnapshot']={sourceZone:'HAND'}; payload({isEffect:false});
      break;
    // Story cards with a delayed trigger may have already left the play zone.
    case '201000039': data({syncEndTurn:5}); break;
    case '202000107':
      data({sacrificeRetaliationTurn:5,sacrificeRetaliationOwnerUid:'a'});
      move('a.exile.0','UNIT','EXILE','b.unitZone.0');
      break;
    case '202000147':
      if (index===0) {
        req.phase='DRAW'; payload({cardId:self});
      } else {
        payload({reason:'MAIN_PHASE_START'});
        data({flameBombRevealedTurn:5,flameBombRevealOwnerUid:'a'});
        s['a.revealedHandCardIds']=[self]; a[0]=[R,red,'102000245'];
      }
      break;
    case '202000151':
      data({windFestivalTurn:5,windFestivalOpponentUid:'b'});
      origin('b.hand.0'); payload({cardId:'@b.hand.0.gamecardId'});
      break;
    case '203100090':
      a[3][0]='103100129';
      destroyed('a.grave.1'); s['a.grave.1.data']={witchNightReviveTurn:5};
      break;
    case '204000069':
      data({playedTurn:5,markedTargetId:'@b.grave.1.gamecardId'});
      move('b.grave.1','UNIT','GRAVE','a.unitZone.0');
      break;
    case '204000115':
      move('a.unitZone.0','HAND','UNIT','a.unitZone.1'); exhaust('a.unitZone.0');
      s['a.unitZone.0.data']={fullEffectSilencedTurn:5,placedByOwnEffectForcedExhaustedTurn:5,fullEffectSilenceSource:'@source.fullName'};
      s['a.ownEffectPlacedUnitsEnterExhaustedSilencedControllerUid']='a';
      break;
    case '205000152':
      slot='GRAVE'; req.phase='START'; a[4][0]=W;
      s['a.bt08Y08FeijingExcavationReturns']=[{turn:3,ids:['@a.exile.0.gamecardId']}];
      break;
    // Equipment and field snapshots.
    case '301000047': case '301000078':
      slot='GRAVE'; move('source','ITEM','GRAVE','b.unitZone.0');
      break;
    case '301000048':
      req.keywords=true; a[0][0]='101000293'; a[1]=[];
      if (index===1) destroyed('a.grave.0');
      else {
        origin('a.unitZone.0'); exhaust('a.unitZone.0');
        payload({attackerIds:['@a.unitZone.0.gamecardId']});
      }
      break;
    case '301130025':
      s['source.equipTargetId']=s['event.targetCardId']='@a.unitZone.2.gamecardId';
      break;
    case '301140059':
      a[6].pop(); a[0][0]='101140062'; a[3].unshift(shingi);
      move('a.unitZone.0','DECK','UNIT','a.grave.0');
      break;
    case '302050014':
      goddess(b); s['event.playerUid']='b';
      s['source.equipTargetId']='@a.unitZone.0.gamecardId';
      req.battle=true; req.phase='DAMAGE_CALCULATION';
      break;
    case '303000022':
      s['source.data']={boundTargetId:'@b.grave.0.gamecardId'};
      move('b.grave.0','UNIT','GRAVE');
      break;
    case '303000032': s['a.unitFromGraveToFieldTurn']=5; break;
    case '304010054':
      if (index===2) {
        a[0][0]='104010124'; move('a.unitZone.0','HAND','UNIT');
        s['a.unitZone.0.__playSnapshot']={sourceZone:'HAND'};
      } else {
        // The unit, not the equipment, is the actual event source in both events.
        req.event=attempt%2===0?'CARD_LEFT_FIELD':'CARD_LEFT_ZONE';
        s['source.equipTargetId']='@a.hand.0.gamecardId';
        move('a.hand.0','UNIT','HAND');
      }
      break;
    case '304020050':
      if (index===0) {
        a[0]=['104020339','104020335'];
        data({wealthBeforeLeftField:3});
        move('source','ITEM','GRAVE','b.unitZone.0');
      } else move('a.unitZone.2','HAND','UNIT');
      break;
    case '304020067':
      if (index===0) {
        // Ten turns of 104020504 plus five printed wealth on four other units.
        s['g.turnCount']=25;
        a[0]=['104020504','104020339','104020335','104020338','104020411'];
        s['a.unitZone.0.data']={grantedWealthValue:10,grantedWealthSourceCardId:'@a.unitZone.0.gamecardId',grantedWealthSourceName:'@a.unitZone.0.fullName'};
      } else move('b.hand.0','DECK','HAND','b.unitZone.0');
      break;
    case '305000045':
      s['source.equipTargetId']='@a.grave.1.gamecardId';
      a[8].push('102050086'); destroyed('a.grave.1');
      break;
    case '305000055': case '305110061': case '305110083':
      a[4]=[G,Y,R,blue]; a[8].push('105110351','105000385');
      for (let i=0;i<a[4].length;++i) s['a.exile.'+i+'.displayState']='FRONT_FACEDOWN';
      break;
    case '305000079':
      a[8].push('305000079'); destroyed('source',false);
      break;
    case '305110028': data({sentToGraveFromFieldByEffectTurn:5}); break;
    default: return;
  }
  finish(a,c,slot); finish(b,c);
  Object.assign(r,req);
}
