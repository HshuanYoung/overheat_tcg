// Run from repository root. Web alone: node --import tsx script/test-full-probe.mts --web
// Compare with Lua: node --import tsx script/test-full-probe.mts --verify build/p1-native/overheat_full.exe
// Drill down: append --ref 104030415 --effect 0 --verbose. --misses lists every unexercised effect.
// --report path.json writes a per-printing coverage report, even if differential checks fail.
// This is a callback-level differential test. It does not establish card-text correctness.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { initServerCardLibrary, SERVER_CARD_LIBRARY as lib } from '../server/card_loader';
import { ServerGameService as web } from '../server/ServerGameService';
import { probe } from '../native/full/probe.ts';
import { triggerFixture } from './test-full-trigger.mts';
import { abilityFixture } from './test-full-ability.mts';
import type { Card, CardEffect } from '../src/types/game';

const args = process.argv.slice(2);
function value(flag: string, fallback='') {
  const i=args.indexOf(flag);
  if (i<0) return fallback;
  assert.ok(args[i+1] && !args[i+1].startsWith('--'), 'missing value for '+flag);
  return args[i+1];
}
const filter=value('--ref'), selected=value('--effect'), verbose=args.includes('--verbose');
const maxAttempts=Number(value('--attempts','18')), only=value('--variant');
const limit=Number(value('--limit','99999'));
assert.ok(Number.isInteger(maxAttempts) && maxAttempts>0 && maxAttempts<=18);
assert.ok(Number.isInteger(limit) && limit>0);
const webOnly=args.includes('--web'), reportPath=value('--report');
const targeted=args.includes('--targeted');
const vectors=value('--vectors');
const fixtures:string[]=[], expectedResults:string[]=[];
if (reportPath) assert.ok(reportPath.toLowerCase().endsWith('.json'),'--report expects a JSON path');
if (only) assert.ok(Number.isInteger(Number(only)) && Number(only)>=0 && Number(only)<(targeted?36:18));
assert.ok(!webOnly || !args.includes('--verify'));
await initServerCardLibrary();
const all=Object.keys(lib).filter(ref=>ref===lib[ref].uniqueId).sort().map(ref=>lib[ref]);
const lines=all.flatMap(c=>c.effects.map((e,index)=>({c,e,index})));
assert.deepEqual([new Set(all.map(c=>c.id)).size, all.length, new Set(lines.map(x=>x.c.id+':'+x.index)).size,
  lines.length],[644,657,926,956],'updated card manifest requires a coverage review');
const cards=all.filter(c=>!filter || c.id===filter || c.uniqueId===filter);
assert.ok(cards.length,'no matching card '+filter);
const plain=all.filter(c=>!c.effects.length);
const units=all.filter(c=>c.type==='UNIT' && !c.godMark);
const items=all.filter(c=>c.type==='ITEM' && !c.godMark);
const colors=['WHITE','RED','GREEN','BLUE','YELLOW'];
const byColor: Record<string,string>={WHITE:'101130233',RED:'102050240',GREEN:'103090253',BLUE:'104020250',YELLOW:'105110348'};
const item=items[0].id;
const zones=['UNIT','ITEM','HAND','GRAVE','EXILE','EROSION_FRONT','EROSION_BACK','PLAY','DECK'];
const repeat=(n:number,f:(i:number)=>string)=>Array.from({length:n},(_,i)=>f(i));

// Use real printings for both 50-card layouts. The reserved @ is the requested source.
// Other cards have their callbacks muted inside the shared fixture to isolate this effect.
function layout(c:Card, own:boolean, slot:string, squad:string[], hand:string[], grave:string[], equipment:string[],
  front:number,back:number, exile:string[], toolbox:string[]=[], inFront:string[]=[]) {
  const result:string[][]=[squad,equipment,hand,grave,exile,
    repeat(front,i=>inFront[i] || plain[(i+3)%plain.length].id),repeat(back,i=>plain[(i+8)%plain.length].id),[],toolbox];
  if (own) {
    const index=zones.indexOf(slot);
    assert.ok(index>=0,'unknown source location '+slot);
    if (index===5 || index===6) result[index].shift();
    result[index].unshift('@');
  }
  const counts=new Map<string,number>();
  let gods=own && c.godMark ? 1 : 0;
  const special=new Set<string>();
  if (own && c.specialName && ['UNIT','ITEM'].includes(slot)) special.add(c.specialName);
  const next=(id:string, field=false)=>{
    const code=id==='@' ? c.id : id;
    const card=lib[code];
    assert.ok(card,code);
    if (id!=='@' && ((card.godMark && gods>=10) || (field && card.specialName && special.has(card.specialName)) ||
        (counts.get(code)||0)>=4 || (own && code===c.id && (counts.get(code)||0)>=3))) {
      const fallback=plain.find(x=>(counts.get(x.id)||0)<3 && x.id!==c.id)!;
      id=fallback.id;
    }
    const key=id==='@' ? c.id : id;
    if (id!=='@' && lib[key].godMark) gods++;
    if (field && lib[key].specialName) special.add(lib[key].specialName!);
    counts.set(key,(counts.get(key)||0)+1);
    return id;
  };
  for (let i=0;i<result.length;i++) result[i]=result[i].map(id=>next(id,i<2));
  const fill=50-result.flat().length;
  for (let i=0;i<fill;i++) result[8].push(next(plain[i%plain.length].id));
  const deck=result.flat().map(key=>key==='@' ? c : lib[key]);
  const valid=web.validateDeck(deck);
  assert.ok(valid.valid,c.uniqueId+': '+valid.error);
  return result;
}

function fixture(c:Card, e:CardEffect|undefined, index:number, variant:number) {
  const text=e?.description||'';
  const albert=c.id==='104030415';
  const triggers=Array.isArray(e?.triggerEvent) ? e.triggerEvent : [e?.triggerEvent||''];
  const event=triggers[variant%triggers.length];
  const locations=e?.triggerLocation || [];
  let slot=locations.length ? locations[variant%locations.length] : c.type==='STORY' ? 'HAND' : c.type;
  if (c.type==='STORY' && (e?.type==='ACTIVATE'||e?.type==='ACTIVATED') && locations.includes('PLAY')) slot='HAND';
  if (event==='CARD_EXILED' && locations.includes('EXILE')) slot='EXILE';
  const base=colors.indexOf(c.color);
  const color=(offset:number)=>byColor[colors[(base+offset+5)%5]];
  const squad=units.filter(u=>u.id!==c.id && u.faction===c.faction);
  const friends=(n:number)=>repeat(n,i=>squad[(i+variant)%squad.length]?.id || color(i));
  const erosion=text.match(/([0-9]+)\s*[~～至-]\s*([0-9]+)/);
  const preferred=e?.erosionTotalLimit?.[0] ?? e?.erosionFrontLimit?.[0] ?? (/10[+＋]|女神化/.test(text) ? 10 : undefined) ?? (erosion && Number(erosion[2])<=10 ? Number(erosion[1]) : 4);
  const snapshot=variant>=12;
  const respond=snapshot && (e?.type==='ACTIVATE' || e?.type==='ACTIVATED') && variant>=15 ?
    ['unit','item','attack'][variant-15] : '';
  const count=Math.min(10,[preferred,6,10,3,7,1,9,5,2,8,0,4,Math.max(4,preferred),5,10,6,5,4][variant%18]);
  let front=Math.min(count, variant%3===1 ? 0 : variant%3===2 || variant===0 ? count : Math.ceil(count/2));
  if (snapshot) front=Math.max(1,count-Math.max(2,e?.erosionBackLimit?.[0] || 0));
  if (slot==='EROSION_FRONT' || count===10) front=Math.max(1,front);
  if (slot==='EROSION_BACK') front=Math.min(front,9);
  const back=Math.max(slot==='EROSION_BACK'?1:0,count-front);
  const phaseChange=event==='PHASE_CHANGED';
  const battle=!respond && (/ATTACK|DEFENSE|BATTLE|COMBAT/.test(event) || [1,5,7,9,13].includes(variant) ||
    (variant===0 && /战斗自由|正在参战/.test(text)));
  const phase=phaseChange ? ['MAIN','DAMAGE_CALCULATION','END','START','BATTLE_FREE','DRAW'][variant%6] :
    event==='TURN_END' ? 'END' : battle ? 'BATTLE_FREE' : 'MAIN';
  const exiled=event==='CARD_EXILED' && slot!=='EXILE';
  const origin=event==='CARD_PLAYED' ? 'story' : exiled ? 'exiled' : [3,7].includes(variant) ? 'enemy' : [1,9].includes(variant) ? 'ally' : 'self';
  const otherTurn=!!respond || variant===5 || variant===6 || (variant===13 && /对手回合|对手的战斗/.test(text));
  const required=Object.entries(c.colorReq||{}).flatMap(([k,n])=>repeat(n,()=>byColor[k])).filter(Boolean);
  const allies=variant%3===0 ? [color(0),color(0),...friends(2)] :
    variant%3===1 ? [color(1),color(2),color(3),color(4)] : [...friends(3),color(0)];
  // Match named cards and factions from printed descriptions without inspecting callback source.
  const terms=[...text.matchAll(/[《「<【]([^》」>】]{2,20})[》」>】]/g)].map(m=>m[1]);
  const named=all.filter(x=>terms.some(t=>x.fullName.includes(t) || x.specialName===t || x.faction===t));
  const namedUnit=named.find(x=>x.type==='UNIT' && x.id!==c.id);
  const namedItem=named.find(x=>x.type==='ITEM');
  const god=all.find(x=>x.godMark && x.type==='UNIT' && x.faction===c.faction && x.id!==c.id)?.id || '101000063';
  const themed=variant>=2;
  if (themed) {
    allies[0]=namedUnit?.id || color(0);
    allies[1]=variant===2 || variant===8 ? '102000150' : god;
    if (variant===3 || variant===9) allies.fill(color(0));
  }
  const field=albert ? ['104020250','104020251','102050240'] : [...(c.type==='STORY' ? required : []),...allies].slice(0,4);
  const cost=albert ? '104030305' : color(1);
  const hand=[cost,color(0),...friends(1),item,'205110041'];
  const grave=albert ? ['104030412','104030414'] :
    [...colors.map(k=>byColor[k]),...friends(2),item,'205110041'];
  const equipment=[items.filter(x=>x.faction===c.faction)[0]?.id || item];
  const exile=[color(0),...friends(1)];
  const toolbox:string[]=[];
  if (themed && !albert) {
    hand.push(namedUnit?.id || god,'201140101');
    grave.push(god,namedItem?.id || '303090069','201140101');
    if (variant===8 || variant===9) grave.push(c.id);
    if (namedItem) equipment[0]=namedItem.id;
    if (variant===8 || variant===11) exile.push(c.id,...friends(4));
    toolbox.push('201140101', '201000102', ...friends(2), ...named.slice(0,4).map(x=>x.id));
  }
  const inFront:string[]=[];
  let history='';
  let from=event==='CARD_LEFT_FIELD' ? 'UNIT' : event==='CARD_EXILED' ? (variant%2 ? 'UNIT' : 'GRAVE') :
    ['HAND','UNIT','GRAVE','EROSION_FRONT'][variant%4];
  if (snapshot && !albert) {
    const factionCards=squad.slice(0,5).map(x=>x.id);
    const namedUnits=named.filter(x=>x.type==='UNIT' && x.id!==c.id);
    if (/财富/.test(text)) field.splice(0,2,'104020339','104020338');
    else if (/战场没有单位/.test(text) && !battle) field.splice(0);
    else if (/5种颜色/.test(text)) field.splice(0,field.length,...Object.values(byColor));
    else if (/战场上只有白色/.test(text)) field.splice(0,field.length,'101130233','101130231','101130233');
    else if (/雷霆|瑟诺布/.test(text) && variant===14) field.splice(0,4,...factionCards.slice(0,4));
    else if (variant===12 && namedUnits.length) field.splice(0,3,...repeat(3,i=>namedUnits[i%namedUnits.length].id));
    else if (variant===13) field.splice(0,2,'101130233','104020250');
    if (variant===12 && /放逐区/.test(text)) {
      exile.push(c.id,...repeat(12,i=>plain[i].id));
      toolbox.splice(3);
    }
    if (/九夜/.test(text)) {toolbox.push('104000298'); inFront.push('104000298');}
    if (/侵蚀区/.test(text)) inFront.push(...(text.includes('道具') ? [item] : []),...factionCards.slice(-2));
    if (/墓地/.test(text)) grave.push(...named.slice(0,2).map(x=>x.id),color(0),color(0));
    if (/8张绿色/.test(text)) grave.push(...repeat(6,i=>['103090253','103090329','103000215'][i%3]));
    if (/阿克蒂/.test(text)) grave.push('204000098');
    if (/神仪/.test(text)) history='201140101';
    else if (/晋升/.test(text)) history='promotion';
    else if (/异彩/.test(text)) history='irodori';
    else if (/战斗伤害/.test(text)) history='combat';
    else if (/装备/.test(text)) history='equipment';
    else if (/力量.{0,3}[34]500/.test(text)) history='power';
    else if (/放逐/.test(text)) history='exile';
    else if (/抽过卡/.test(text)) history='draw';
    else if (/返回/.test(text)) history='bounce';
    else history='entry';
    if (!event) from=/侵蚀区/.test(text) ? 'EROSION_FRONT' : /墓地/.test(text) ? 'GRAVE' : 'DECK';
  }
  if (field.length+hand.length+grave.length+equipment.length+front+back+exile.length+toolbox.length>=50)
    toolbox.splice(0);
  if ((e as any)?.battleDestroySave) {
    field.splice(0,field.length,'102050240','102050240','102050240');
  }
  const a=layout(c,true,slot,field,hand,grave,equipment,front,back,exile,toolbox,inFront);
  if (origin==='story') {
    const story=a[2].indexOf('205110041');
    assert.ok(story>=0);
    a[7].push(...a[2].splice(story,1));
  }
  const b=layout(c,false,slot,[themed ? god : '105110348','102050240','104020250','103090253'],
    [respond==='item' ? '301000048' : respond==='unit' ? '102050240' : '205110041',color(0),color(1)], [color(2),color(3),item],[item],3,2,[color(4)]);
  return {op:'probe',ref:c.uniqueId,index,seed:123+variant,variant,a,b,phase,battle,otherTurn,
    event,origin,alliance:battle && variant%2===1 && variant!==13,rotated:variant===3,vertical:variant%2===0,
    otherEffect:[2,5,6,7].includes(variant),history,respond,from,allyAttack:variant===13 && !otherTurn,
    resonance:event==='CARD_EXILED' && variant%2===0,
    nameTest:['105110108','205110061','305000082'].includes(c.id),albert,costTag:'a'+(a[0].length+a[1].length)};
}

async function runWeb(r:any) {
  const random=Math.random, now=Date.now;
  let x=r.seed||1;
  Math.random=()=>{ x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x>>>0)/4294967296; };
  Date.now=()=>1700000000000;
  try { return await probe(r); }
  finally { Math.random=random; Date.now=now; }
}
function verifyAlbert(r:any, result:any) {
  assert.equal(result.status,'resolved');
  const [cost,response,target]=result.steps;
  assert.deepEqual([cost.kind,cost.mode,cost.min,cost.max],['ACTIVATE_COST_RESOLVE','DISCARD_HAND_COST',1,1]);
  assert.equal(cost.cards[0],r.costTag);
  assert.equal(response.kind,'pass');
  assert.deepEqual(response.stack,['EFFECT']);
  assert.ok(response.paid.includes(r.costTag),'discard did not settle before response');
  assert.equal(target.kind,'EFFECT_RESOLVE');
  assert.equal(target.mode,'104030415_cycle_adventurer_through_erosion');
  assert.ok(target.cards.includes(r.costTag),'newly discarded adventurer not in target list');
  assert.ok(result.board[0].split('/').some((s:string)=>s.startsWith(r.costTag+':')),'discarded unit did not return');
}

// Fixed expectations independent of the second runtime. The CLI is then checked against
// the full Web trace (not only these projections). Restrict controls to their known layouts.
function checkReference(c:Card, i:number, r:any, out:any): string | undefined {
  if (c.id==='103000463' && i===1 && r.variant===18) {
    assert.equal(out.status,'replacement');
    assert.ok(out.board[4].includes('self:') && !out.board[3].includes('self:'));
    return 'Leave the battlefield directly for exile without a graveyard trigger';
  }
  if (r.variant!==0) return;
  if (c.id==='102050091' && i===1) {
    assert.equal(out.status,'resolved');
    assert.deepEqual(out.steps.map((s:any)=>s.kind),['BATTLE_DESTROY_SAVE_CHOICE','BATTLE_DESTROY_SAVE_PAYMENT']);
    assert.deepEqual(out.steps[1].cards,['payment:3']);
    assert.ok(out.board[0].includes('self:') && out.board[0].startsWith('a0:'));
    return 'Battle save: pay 3, protected unit and rescuer both on field';
  }
  const cells=(slot:number):string[]=>out.board[slot].split('/').filter((s:string)=>!!s && s!=='-');
  const self=()=>cells(0).find(t=>t.startsWith('self:')) || '';
  const [first,second,third,fourth]=out.steps;
  if (r.albert) {
    verifyAlbert(r,out);
    return 'BT08-B06 discard, pass, target discarded adventurer, enter';
  }
  if (c.id==='102050090') {
    if (i===0) {
      assert.deepEqual([first.kind,first.min,first.max,first.cards],['DECLARE_EFFECT_TARGETS',0,2,['b1','b2']]);
      assert.deepEqual(cells(9).filter(s=>s.endsWith('b')).map(s=>s.split(':')[0]),['b1']);
      return 'Celia one eligible unit blocked';
    }
    assert.deepEqual([first.kind,second.mode,third.kind],['TRIGGER_CHOICE','EROSION_COST','EFFECT_RESOLVE']);
    assert.equal(cells(5).length,9);
    assert.ok(third.cards.includes('self') && self());
    assert.match(cells(0)[0],/^a0:4500:2:/);
    return 'Celia erosion payment, entry, buff';
  }
  if (c.id==='103090422' || (c.id==='103090327' && i===0)) {
    assert.deepEqual([first.mode,first.min,first.max],['RESONANCE',1,1]);
    assert.ok(second.paid.includes(first.cards[0]));
    assert.equal(cells(4).at(-1),first.cards[0]);
    assert.ok(!cells(3).includes(first.cards[0]));
    return 'Resonance locks grave target until pass';
  }
  if (c.id==='103090327' && i===1) {
    assert.equal(first.kind,'TRIGGER_CHOICE');
    assert.equal(second.mode,'DISCARD');
    assert.equal(second.cards.at(-1),'a49');
    assert.equal(cells(2).at(-1),'a49');
    assert.equal(cells(3).at(-1),second.cards[0]);
    return 'Organ may discard its new draw';
  }
  if (c.id==='103000081') {
    assert.equal(cells(3).at(-1),'a49'); assert.equal(cells(12).at(-1),'b49');
    return 'Hawk mills both top cards';
  }
  const extra:Record<string,string>={'101000280':'BLUE,GREEN','102000278':'WHITE,YELLOW','105000324':'RED,BLUE'};
  if (extra[c.id]) {
    assert.equal(first.mode,'DISCARD_HAND_COST');
    assert.equal(cells(3).at(-1),first.cards[0]);
    assert.equal(self(),'self:3000:3:0:'+extra[c.id]+':');
    return 'Cheer costs one hand card and grants two colors';
  }
  if (c.id==='102050086') {
    assert.match(self(),/^self:2000:1:1:/);
    return 'Guard gains 500 on own attack';
  }
  if (c.id==='102000277') {
    assert.deepEqual(cells(12).slice(-2),['b49','b48']);
    return 'Spiker mills in top-first order';
  }
  if (c.id==='205110041') {
    assert.deepEqual(first.stack,['PLAY']);
    assert.ok(cells(3).at(-1)?.startsWith('self:'));
    assert.equal(out.phase,'MAIN');
    return 'Escape returns to main';
  }
  if (c.id==='105110108' && i===0) {
    assert.deepEqual([second.mode,third.mode,fourth.mode],['DECLARE_NAME','ASK_BOTTOM','SELECT_GRAVE']);
    assert.ok(cells(3).includes('a49'));
    return 'Name matches top, mill and choose grave cards';
  }
  if (c.id==='205110061') {
    assert.deepEqual([second.mode,third.mode],['CHOOSE_NAME','SEARCH']);
    assert.equal(cells(2).at(-1),third.cards[0]);
    assert.equal(cells(2).length,3);
    return 'Random discard three, named search and shuffle';
  }
  if (c.id==='305000082') {
    assert.equal(cells(2).at(-1),'a49');
    return 'Scan names the top card';
  }
}

const proc=webOnly ? null : spawn(resolve(value('--verify','build/p1-native/overheat_full.exe')),[],
  {stdio:['pipe','pipe','inherit'],windowsHide:true});
const output=proc ? createInterface({input:proc.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]() : null;
async function native(r:any) {
  const timeout=setTimeout(()=>proc!.kill(),15000);
  try {
    proc!.stdin.write(JSON.stringify(r)+'\n');
    const line=await output!.next();
    assert.ok(!line.done,'Lua CLI closed at '+r.ref+'#'+r.index);
    return JSON.parse(line.value);
  } finally {clearTimeout(timeout);}
}
const tallies = new Map<string,Record<string,number>>();
function count(group:string,status:string) {
  if (!tallies.has(group)) tallies.set(group,{});
  const stats=tallies.get(group)!;
  stats[status]=(stats[status]||0)+1;
}
let seen=0, attempts=0, compared=0, mismatches=0, errors=0, checks=0;
const rows:any[]=[],differences:any[]=[];
const reached=new Set<string>(),reachedRefs=new Set<string>();
const hookNames=['condition','cost','execute','onCostResolve','onQueryResolve','applyContinuous','resolve'] as const;
const explanations:Record<string,string>={
  plain:'无卡牌效果，核对印刷与基本属性',
  marker:'静态标记或由公共机制处理，未计入回调结算',
  replacement:'通过区域移动替换直接放逐，未进入墓地回调',
  blocked:'局面未满足发动要求',
  notQueued:'事件未使本效果进入待结算队列',
  unreached:'未观察到执行或结算回调',
  noChoice:'没有满足最低选择数的候选',
  noWindow:'没有得到所需对抗窗口',
  pending:'超过单次选择步数上限',
  resolved:'已执行效果、选择结算或持续效果回调'
};
const seenIds=new Set<string>(),seenRefs=new Set<string>(),seenEffects=new Set<string>();
try {
  for (const c of cards) for (let i=c.effects.length ? 0 : -1; i<c.effects.length; i++) {
    if (seen>=limit || (selected && i!==Number(selected))) continue;
    const e=c.effects[i];
    const tag=c.uniqueId+'#'+i+' '+(e?.id||'plain');
    let result:any;
    let r:any;
    const outcomes:Record<string,number>={};
    let tried=0;
    for (let n=0;n<(only ? 1 : maxAttempts*(targeted?2:1));++n) {
      const attempt=only ? Number(only) : n>=maxAttempts ? n-maxAttempts+18 : n;
      r=fixture(c,e,i,attempt%18);
      if (attempt>=18 && e) {
        const adjust=e.type==='TRIGGER' ? triggerFixture : abilityFixture;
        adjust(r,c,e,i,attempt-18);
        r.variant=attempt;
      }
      result=await runWeb(r);
      ++attempts;
      ++tried;
      outcomes[result.status]=(outcomes[result.status]||0)+1;
      if (verbose) console.log('WEB',JSON.stringify({variant:r.variant,...result}));
      if (['error','plain','resolved','marker','replacement'].includes(result.status)) break;
    }
    if (vectors) {
      fixtures.push(JSON.stringify(r));
      expectedResults.push(JSON.stringify(result));
    }
    const control=checkReference(c,i,r,result);
    if (control) ++checks;
    if (result.status==='resolved') { reached.add(c.id+':'+i); reachedRefs.add(c.uniqueId); }
    const row:any={ref:c.uniqueId,id:c.id,name:c.fullName,index:e ? i : null,effect:e?.id||null,
      type:e?.type || 'plain',event:r.event||null,phase:r.phase,variant:r.variant,seed:r.seed,tried,outcomes,
      status:result.status,stage:result.stage,reason:result.detail || explanations[result.status] || result.status,
      hooks:hookNames.filter(k=>e?.[k]),called:result.calls,
      steps:result.steps.map((s:any)=>s.mode ? s.kind+'/'+s.mode : s.kind),
      control,matched:null};
    rows.push(row);
    ++seen;
    seenIds.add(c.id); seenRefs.add(c.uniqueId);
    if (e) seenEffects.add(c.id+':'+i);
    count('all',result.status);
    count(e?.type||'plain',result.status);
    if (e?.triggerEvent) count('event:'+r.event,result.status);
    if (e?.targetSpec) count('targets',result.status);
    for (const k of hookNames) {
      if (e?.[k]) count('hook:'+k,result.calls.includes(k) ? 'called' : 'notCalled');
    }
    if (result.status==='error') { ++errors; console.error('WEB ERROR',tag,r.variant,result.stage,result.detail); }
    if (args.includes('--misses') && !['plain','resolved'].includes(result.status))
      console.log('MISS',tag,'variant='+r.variant,result.status,result.stage,result.detail);
    if (proc) {
      const actual=await native(r);
      ++compared;
      if (verbose) console.log('LUA',JSON.stringify(actual));
      row.matched=isDeepStrictEqual(result,actual);
      row.luaStatus=actual.luaError ? 'luaError' : actual.status;
      if (!row.matched) {
        ++mismatches;
        const bad=[...new Set([...Object.keys(result),...Object.keys(actual)])].filter(k=>!isDeepStrictEqual(result[k],actual[k]));
        differences.push({ref:c.uniqueId,index:i,effect:e?.id||null,variant:r.variant,seed:r.seed,
          delta:bad.map(field=>({field,web:result[field]??null,lua:actual[field]??null}))});
        count('diff:'+result.stage,'different');
        console.error('DIFF',tag,'variant='+r.variant,actual.luaError || bad.join(','));
        if (mismatches<=5 && !verbose) {
          const first=bad[0];
          console.error('  '+first,JSON.stringify(result[first]),'vs',JSON.stringify(actual[first]));
        }
      } else count('parity',result.status);
    }
  }
} finally { proc?.stdin.end(); }
assert.ok(seen,'empty selection');
console.log('Coverage: '+seenIds.size+' ids, '+seenRefs.size+' printings, '+seenEffects.size+' base effects, '+
  seen+' cases, '+attempts+' Web attempts, '+compared+' Lua comparisons');
for (const key of [...tallies.keys()].sort()) console.log(key,JSON.stringify(tallies.get(key)));
console.log('Independent reference controls:',checks);
if (vectors) {
  mkdirSync(resolve(vectors),{recursive:true});
  writeFileSync(resolve(vectors,'requests.jsonl'),fixtures.join('\n')+'\n');
  writeFileSync(resolve(vectors,'expected.jsonl'),expectedResults.join('\n')+'\n');
}
if (reportPath) {
  const summary={ids:seenIds.size,printings:seenRefs.size,uniqueEffects:seenEffects.size,
    cases:seen,effectInstances:rows.filter(row=>row.index!==null).length,webAttempts:attempts,
    printingsWithResolvedCallback:reachedRefs.size,uniqueEffectsWithResolvedCallback:reached.size,
    referenceControls:checks,compared,matched:compared-mismatches,mismatches,webErrors:errors};
  const data={schema:1,mode:webOnly?'web':'web-lua',node:process.version,summary,
    coverage:'按印刷和效果索引分别选取首个命中或最终尝试的局面。未满足条件、标记及普通卡的一致性不计为效果已结算。',
    limits:'合成局面保留印刷信息和静态财富，隔离陪测卡的可执行回调。历史状态为测试输入。命中仅指进入相应回调，不证明全部分支或卡面规则均正确。',
    command:'node --import tsx script/test-full-probe.mts '+(webOnly?'--web':'--verify build/p1-native/overheat_full.exe')+(targeted?' --targeted':'')+
      ' --ref <ref> --effect <index> --variant <variant> --verbose',
    groups:Object.fromEntries([...tallies.entries()].sort(([a],[b])=>a.localeCompare(b))),rows,differences};
  mkdirSync(dirname(resolve(reportPath)),{recursive:true});
  writeFileSync(reportPath,JSON.stringify(data,null,2)+'\n','utf8');
  console.log('Wrote',reportPath);
}
if (!filter && !selected && !only && limit>=975) {
  assert.equal(seen,975,'expected one case per printed effect or effectless printing');
  // Celia's two independent effects now run for both OHR rule versions too.
  assert.equal(checks,targeted?24:23,'one of the independent positive controls was not reached');
}
if (errors || mismatches) throw new Error(errors+' Web exceptions, '+mismatches+' parity failures');
console.log('PASS '+(webOnly?'Web fixtures only':'Web/Lua parity')+'; blocked, marker and unreached cases are not resolved actions');
