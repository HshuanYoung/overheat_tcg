// Dedicated local p5_test fixtures only. Set P5_DB_PASSWORD, CROSSPLAY_PORT and CROSSPLAY_PASSWORD.
// node --import tsx script/test-client-targets.mts
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import * as maria from 'mariadb';
import { io, type Socket } from 'socket.io-client';
import { initServerCardLibrary } from '../server/card_loader';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { createFixture } from './p0-battle-scenario.mts';
import type { Card, GameState } from '../src/types/game';

type ProtectedCard = Card & { data?: { preventNextDestroy?: boolean; preventNextDestroySourceName?: string } };

const port = process.env.CROSSPLAY_PORT || '33470';
assert(/^\d{1,5}$/.test(port));
const host = 'http://127.0.0.1:' + port;
const alice = 'p5alice', bob = 'p5bob';
const sockets: Socket[] = [];
const password = process.env.CROSSPLAY_PASSWORD;
assert(password && process.env.P5_DB_PASSWORD);
await initServerCardLibrary();
const db = await maria.createConnection({host:'127.0.0.1',port:33469,user:'root',
  database:'p5_test',password:process.env.P5_DB_PASSWORD});
const ids = new Set<string>();
function targetFixture(withObserver: boolean) {
  const sandbox = createFixture();
  const p = sandbox.players.player;
  p.hand = [{cardRef:'201000059'},{cardRef:'102000093'}];
  p.unitZone = [{cardRef:'101000063'}, {cardRef:'102000092',isExhausted:true},
    {cardRef:'102000092',isExhausted:true}];
  p.grave = [];
  p.deck.length = 45;
  if (withObserver) {
    const q = sandbox.players.opponent;
    p.unitZone[1] = p.unitZone[0];
    p.unitZone[0] = null;
    p.hand.push({cardRef:'103090329'});
    p.unitZone.push({cardRef:'104010308'},{cardRef:'104020339'},{cardRef:'104020310'});
    q.unitZone[2] = {cardRef:'104010308'};
    p.erosionBack[2] = {cardRef:'103000080'};
    q.erosionBack[6] = {cardRef:'103000081'};
    q.exile = [{cardRef:'103000083',displayState:'FRONT_FACEDOWN'}];
    p.deck.length -= 4;
    q.deck.length -= 3;
  }
  return sandbox;
}
async function fixture(mode: 'match' | 'friend', withObserver = false, sandbox = targetFixture(withObserver)) {
  const roomCode = mode === 'friend' ? String(randomInt(10000000, 100000000)) : undefined;
  const gameId = roomCode ? 'friend_' + roomCode : mode + '_target_' + randomUUID().slice(0,8);
  const state = createSandboxGameState({ sandbox, gameId, roomCode, playerUid:alice, opponentUid:bob,
    playerName:alice, opponentName:bob, hostUid:alice });
  state.mode = mode;
  state.status = 'ACTIVE';
  state.participantIds = [alice,bob];
  for (const player of Object.values(state.players)) player.confrontationStrategy = 'ON';
  await db.query('INSERT INTO games (id,state,status,created_at,updated_at) VALUES (?,?,0,?,?)',
    [gameId,JSON.stringify(state),Date.now(),Date.now()]);
  ids.add(gameId);
  return gameId;
}
async function inspect(id: string): Promise<GameState> {
  assert(ids.has(id));
  const [row] = await db.query('SELECT state FROM games WHERE id=?',[id]);
  const state = typeof row.state === 'string' ? JSON.parse(row.state) : row.state;
  assert.deepEqual(state.playerIds,[alice,bob]);
  return state;
}
async function enter(gameId:string, user:string, watching = false) {
  const response = await fetch(host+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:user,password,client:'godot-v1'})});
  const {token} = await response.json();
  assert(token);
  if (watching) {
    const joined = await fetch(host+'/api/games/friend/join',{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({roomCode:gameId.slice('friend_'.length),seat:'spectator'})});
    assert.equal(joined.status,200);
    const room = await joined.json();
    assert.equal(room.gameId,gameId);
    assert.equal(room.mySeat,'spectator');
    assert.deepEqual(room.spectatorIds,[user]);
  }
  const current = await fetch(host+'/api/games/current',{headers:{Authorization:'Bearer '+token}});
  assert.equal((await current.json()).gameId,watching ? null : gameId);
  const socket = io(host,{auth:{client:'godot-v1'},transports:['websocket'],reconnection:false});
  sockets.push(socket);
  let last:any, failure:any;
  socket.on('connect',()=>socket.emit('authenticate',token));
  socket.on('authenticated',()=>socket.emit('joinGame',{gameId,seat:watching ? 'spectator' : 'player'}));
  socket.on('gameStateUpdate',state=>{
    assert.equal(state.watching, watching);
    assert.deepEqual(state.players[1].hand, []);
    assert.doesNotMatch(JSON.stringify(state), /pendingQuery|gamecardId|friendReadyDecks/);
    last=state;
  });
  socket.on('error',e=>{failure=e;});
  socket.on('gameError',e=>{failure=e;});
  async function wait(accept:(v:any)=>boolean) {
    for(let i=0;i<195;i++){
      if(failure) throw Error(JSON.stringify(failure));
      if(last && accept(last))return last;
      await sleep(35);
    }
    throw Error(JSON.stringify([user,last?.phaseKey,last?.step,last?.callbackKey]));
  }
  async function send(action:string, payload:any={}) {
    while (last?.cinema?.until > Date.now()) await sleep(last.cinema.until - Date.now() + 8);
    socket.emit('gameAction',{gameId,action,payload});
  }
  const choose=(...ids:number[])=>send('CLIENT_COMMAND',{revision:last.revision,ids});
  await wait(v=>v.gameId===gameId);
  function option(match: (value:any) => boolean) {
    const choice = last.options.find(match);
    assert(choice, 'Missing option: ' + last.options.map((o:any) => o.ref || o.name).join(', '));
    return choice.id;
  }
  const targetSlot = (slot:number) => {
    const unit = last.players[0].units.find((c:any) => c.slot === slot);
    assert(unit);
    return option(o=>o.cardId===unit.id);
  };
  return {get v(){return last;},choose,wait,socket,option,targetSlot};
}
async function run(mode:'match'|'friend') {
  const id=await fixture(mode);
  const b=await enter(id,bob);
  let a=await enter(id,alice);
  const before=await inspect(id);
  const original=before.players[alice];
  const target=original.unitZone[2]!.gamecardId;
  await a.choose(a.v.options.find((c:any)=>c.ref==='201000059').id);
  await a.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS');
  assert.deepEqual([a.v.min,a.v.max],[1,1]);
  const pending=(await inspect(id)).pendingQuery!;
  assert.equal(pending.callbackKey,'DECLARE_EFFECT_TARGETS');
  a=await enter(id,alice);
  assert.equal(a.v.callbackKey,'DECLARE_EFFECT_TARGETS');
  assert.equal((await inspect(id)).pendingQuery?.id,pending.id);
  await a.choose(a.targetSlot(2));
  await a.wait(v=>v.step==='payment');
  const payment=(await inspect(id)).pendingQuery!;
  assert.equal(payment.context.declaredTargets[0].gamecardId,target);
  assert.equal(payment.paymentCost,2);
  assert.equal(a.v.players[0].deck_count,45);
  const paymentId=payment.id;
  a=await enter(id,alice);
  assert.equal(a.v.step,'payment');
  assert.equal(a.v.players[0].deck_count,45);
  const saved=(await inspect(id)).pendingQuery!;
  assert.equal(saved.id,paymentId);
  assert.equal(saved.context.declaredTargets[0].gamecardId,target);
  await a.choose();
  await b.wait(v=>v.step==='counter' && v.chain[0]?.kind==='PLAY');
  assert.equal((await inspect(id)).counterStack[0].declaredTargets![0].gamecardId,target);
  const timeline = b.v.cinema;
  assert.deepEqual(timeline.events.map((e:any)=>[e.kind,e.ms]),[['pay',500],['pay',500],['play',2200]]);
  assert.deepEqual(timeline.events.slice(0,2).map((e:any)=>e.to.index),[0,1]);
  assert.equal(timeline.events[2].card.rarity,'R');
  assert.equal(timeline.until-timeline.events[0].startAt,3200);
  assert(timeline.until > Date.now());
  const responseClock = (await inspect(id)).players[bob].timeRemaining;
  // Deliberately bypass the test client's normal wait to simulate queued
  // clicks from a previous build. The server must discard both requests.
  b.socket.emit('gameAction',{gameId:id,action:'ADD_ANIMATION_TIME',payload:{duration:5000}});
  b.socket.emit('gameAction',{gameId:id,action:'CLIENT_COMMAND',payload:{revision:b.v.revision,ids:[1007]}});
  await sleep(180);
  const held=await inspect(id);
  assert.equal(held.cinema?.until,timeline.until);
  assert.equal(held.players[bob].timeRemaining,responseClock);
  assert.equal(held.priorityPlayerId,bob);
  assert.equal(held.counterStack.length,1);
  assert.equal(a.v.cinema.until,timeline.until);
  assert.deepEqual(a.v.cinema.events.map((e:any)=>e.seq),timeline.events.map((e:any)=>e.seq));
  console.log('PASS',mode,'Native players share 500+500+2200ms. Early pass and legacy extra time ignored.');
  await b.choose(1007);
  await a.wait(v=>v.step==='main' && v.resolutions.length===1);
  await sleep(180);
  const state=await inspect(id);
  const p=state.players[alice];
  assert.equal(p.deck.length,43);
  assert.equal(p.erosionFront.filter(Boolean).length,2);
  const protectedUnit = p.unitZone[2] as ProtectedCard;
  assert.equal(protectedUnit.gamecardId,target);
  assert(protectedUnit.data?.preventNextDestroy);
  assert.equal(protectedUnit.data.preventNextDestroySourceName,'骑士的誓言');
  assert(!(p.unitZone[1] as ProtectedCard).data?.preventNextDestroy);
  assert.equal(p.grave.filter(c=>c.id==='201000059').length,1);
  console.log('PASS',mode,'骑士的誓言 target and payment takeover, same physical target, charged 2 once');
  if(mode==='match'){
    await a.choose(a.v.options.find((c:any)=>c.ref==='102000093').id);
    await a.wait(v=>v.step==='payment');
    await a.choose();
    await b.wait(v=>v.step==='counter' && v.chain[0]?.ref==='102000093');
    await b.choose(1007);
    await a.wait(v=>v.step==='query');
    assert.deepEqual([a.v.min,a.v.max],[0,2]);
    const chosen=a.v.players[0].units[1];
    await a.choose(a.v.options.find((c:any)=>c.cardId===chosen.id).id);
    await a.wait(v=>v.step==='main' || (v.phaseKey==='COUNTERING' && v.chain.length));
    if(a.v.step!=='main'){
      await b.wait(v=>v.step==='counter' && v.chain[0]?.kind==='EFFECT');
      await b.choose(1007);
    }
    await a.wait(v=>v.step==='main' && v.players[0].units[1].power===chosen.power+500);
    const units=a.v.players[0].units;
    assert.equal(units[1].power,units[2].power+500);
    assert.equal(units[1].damage,units[2].damage+1);
    console.log('PASS 无名的武器工匠 0..2 targets, buffed exactly one of two identical units');
  } else {
    for(let i=2;i<10;i++)p.erosionFront[i]={...p.deck.pop()!,cardlocation:'EROSION_FRONT',displayState:'FRONT_UPRIGHT'};
    p.isGoddessMode=true;
    assert(ids.has(id));
    await db.query('UPDATE games SET state=? WHERE id=? AND status=0',[JSON.stringify(state),id]);
    a=await enter(id,alice);
    await a.choose(a.v.options.find((c:any)=>c.ref==='101000063' && c.kind==='activate').id);
    await a.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS');
    assert.deepEqual([a.v.min,a.v.max],[2,2]);
    const selected=a.v.options.filter((c:any)=>c.ref==='102000092').map((c:any)=>c.id);
    assert.equal(selected.length,2);
    await a.choose(...selected);
    await a.wait(v=>v.callbackKey==='ACTIVATE_COST_RESOLVE');
    await a.choose(...a.v.options.slice(0,2).map((c:any)=>c.id));
    await b.wait(v=>v.step==='counter' && v.chain[0]?.kind==='EFFECT');
    await b.choose(1007);
    await a.wait(v=>v.step==='main' && v.resolutions.length===2);
    assert(a.v.players[0].units.slice(1).every((c:any)=>!c.exhausted));
    assert.equal(a.v.players[0].back_count,2);
    console.log('PASS 小圣女柯莉尔 fixed two targets, two erosion paid and both readied');
  }
  await a.choose(9999);
  await a.wait(v=>v.done);
}

// Keep the deterministic payment and multi-target takeover coverage from
// crossplay without depending on an online two-player sandbox route.
async function confrontation() {
  const id = await fixture('friend',false,createFixture());
  let a = await enter(id,alice), b = await enter(id,bob);
  assert.equal(a.v.strategy,'ON');
  assert.equal(b.v.strategy,'ON');
  const revive = (await inspect(id)).players[alice].grave[0].gamecardId;
  await a.choose(a.option(c=>c.ref==='203000096' && c.kind==='play'));
  for (const key of ['DECLARE_EFFECT_TARGETS','ACTIVATE_COST_RESOLVE']) {
    await a.wait(v=>v.callbackKey===key);
    await a.choose(a.option(c=>c.ref==='103000334'));
  }
  await a.wait(v=>v.step==='payment');
  a = await enter(id,alice);
  assert.equal(a.v.step,'payment');
  assert.equal(a.v.pending.ref,'203000096');
  assert.equal(a.v.players[0].deck_count,46);
  assert.equal(a.v.timerOwner,0);
  // The connection can close before the payment reaches the server.
  // Only a freshly offered payment prompt permits a new confirmation.
  await a.choose();
  a.socket.disconnect();
  a = await enter(id,alice);
  if (a.v.step==='payment') {
    assert.equal(a.v.players[0].deck_count,46);
    await a.choose();
  }
  await Promise.all([b.wait(v=>v.step==='counter' && v.chain.length===1),
    a.wait(v=>v.step==='waiting' && v.chain.length===1)]);
  const clock = b.v.players[0].timeRemaining;
  assert.equal(b.v.timerOwner,0);
  assert.equal(a.v.players[0].deck_count,42);
  assert.equal(a.v.strategy,'ON');
  assert.equal(a.v.timerOwner,1);
  assert.equal((await inspect(id)).pendingQuery ?? null,null);
  b = await enter(id,bob);
  assert.equal(b.v.step,'counter');
  assert.equal(b.v.strategy,'ON');
  assert.equal(b.v.timerOwner,0);
  assert(b.v.players[0].timeRemaining>0 && b.v.players[0].timeRemaining<=clock);
  console.log('PASS payment disconnect, no replay, restored priority, timer and strategy');
  await b.choose(b.option(c=>c.ref==='201000132'));
  await b.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGET_MODE');
  await b.choose(b.option(c=>c.name.includes('对手')));
  await b.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS');
  assert.equal(b.v.min,2);
  // One selection must not commit the two-card draft or spend the card.
  const rejected = new Promise<void>((resolve,reject)=>{
    const timeout = setTimeout(()=>reject(Error('Partial payment was not rejected')),6000);
    b.socket.once('error',()=>{clearTimeout(timeout);resolve();});
  });
  await b.choose(b.option(c=>c.cardId===b.v.players[1].grave[2].id));
  await rejected;
  b = await enter(id,bob);
  assert.equal(b.v.callbackKey,'DECLARE_EFFECT_TARGETS');
  assert.equal(b.v.min,2);
  assert.equal(b.v.players[1].exile.length,0);
  const source = b.v.players[1].grave;
  await b.choose(...[2,1].map(i=>b.option(c=>c.cardId===source[i].id)));
  await b.wait(v=>v.step==='payment');
  b = await enter(id,bob);
  assert.equal(b.v.step,'payment');
  assert.equal(b.v.players[0].deck_count,48);
  await b.choose();
  await a.wait(v=>v.step==='counter' && v.chain.length===2);
  await a.choose(1007);
  await Promise.all([a.wait(v=>v.phaseKey==='MAIN' && v.players[0].units[0]?.ref==='103000334'),
    b.wait(v=>v.phaseKey==='MAIN' && v.resolutions.length===2)]);
  assert.equal((await inspect(id)).players[alice].unitZone[0]?.gamecardId,revive);
  assert.deepEqual(b.v.resolutions.map((r:any)=>[r.card.ref,r.owner,r.result]),
    [['201000132',0,'resolved'],['203000096',1,'resolved']]);
  await b.choose(9999);
  await Promise.all([a.wait(v=>v.done),b.wait(v=>v.done)]);
  // Duplicate, late surrender cannot change the terminal projection.
  await a.choose(9999);
  await sleep(250);
  assert.equal(a.v.winner,0);
  assert.equal(b.v.winner,1);
  console.log('PASS friend room interrupted multi-target draft, both LIFO resolutions and terminal lock');
}

async function observe() {
  const id = await fixture('friend',true);
  const a = await enter(id,alice);
  const b = await enter(id,bob);
  const watch = await enter(id,'p5guest',true);
  for (const [i,slot,ref] of [[0,2,'103000080'],[1,6,'103000081']] as const) {
    const player = a.v.players[i];
    const [back] = player.back;
    assert.deepEqual([back.ref,back.slot,back.faceDown],[ref,slot,true]);
    assert(back.cardId > 0);
    for (const other of [b.v.players[1-i], watch.v.players[i]]) {
      const face = other.back[0];
      assert.deepEqual([face.ref,face.slot,face.faceDown],[ref,slot,true]);
      assert.deepEqual(other.status,player.status);
    }
    assert.equal(player.status.rules.length,1);
    assert.equal(player.status.rules[0].sources.length,2);
    assert.equal(player.status.wealth,i === 0 ? 3 : 0);
    assert.equal(watch.v.players[i].deck,undefined);
    assert.deepEqual(watch.v.players[i].hand,[]);
  }
  assert.deepEqual(b.v.players[1].hand,[]);
  assert.equal(a.v.players[1].hand.length,0);
  assert(!a.v.players[1].exile[0].ref && !watch.v.players[1].exile[0].ref);
  await watch.choose(9999);
  const before = [watch.v,b.v];
  await a.choose(a.v.options.find((c:any)=>c.ref==='201000059').id);
  await Promise.all([a.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS'),
    watch.wait(v=>v!==before[0]), b.wait(v=>v!==before[1])]);
  for (const seat of [watch,b]) {
    assert.equal(seat.v.step,'waiting');
    assert.equal(seat.v.prompt,'');
    assert.equal(seat.v.callbackKey,'');
    assert.deepEqual(seat.v.options,[]);
  }
  const state = await inspect(id);
  assert.deepEqual(state.spectatorIds,['p5guest']);
  assert.equal(state.pendingQuery?.playerUid,alice);
  const resumed = await enter(id,alice);
  assert.equal((await inspect(id)).pendingQuery?.id,state.pendingQuery?.id);
  assert.equal(resumed.v.callbackKey,'DECLARE_EFFECT_TARGETS');
  assert.equal(resumed.v.players[1].back[0].ref,'103000081');
  assert.deepEqual(resumed.v.players[0].status,a.v.players[0].status);
  const events = new Map<number,any>();
  const observedDestinations = new Map<string,Set<string>>();
  watch.socket.on('gameStateUpdate',v=>{
    for (const event of v.cinema?.events || []) {
      events.set(event.seq,event);
      if (event.kind !== 'play') continue;
      const destinations = observedDestinations.get(event.card.ref) || new Set<string>();
      destinations.add(event.to.zone);
      observedDestinations.set(event.card.ref,destinations);
    }
  });
  await resumed.choose(resumed.targetSlot(2));
  await resumed.wait(v=>v.step==='payment');
  await resumed.choose();
  await Promise.all([watch.wait(v=>v.cinema?.waiting?.zone==='waiting' && v.timerOwner===1),
    b.wait(v=>v.step==='counter')]);
  const published = watch.v.cinema;
  const native = await enter(id,alice);
  assert.deepEqual(native.v.cinema.waiting,published.waiting);
  assert.equal(native.v.cinema.until,published.until);
  assert.equal(native.v.players[0].deck_count,state.players[alice].deck.length-2);
  assert.deepEqual(native.v.players[0].status,watch.v.players[0].status);
  assert.equal(native.v.players[0].play[0].cardId,native.v.chain[0].cardId);
  await b.choose(1007);
  await Promise.all([watch.wait(v=>v.players[0].grave.some((c:any)=>c.ref==='201000059')),
    native.wait(v=>v.step==='main')]);
  assert(!watch.v.cinema.waiting);
  assert.deepEqual([...observedDestinations.get('201000059')!],['waiting']);
  assert.deepEqual([...events.values()].filter(e=>e.card?.ref==='201000059').map(e=>[e.from.zone,e.to.zone]),
    [['hand','waiting'],['waiting','grave']]);
  console.log('PASS Spectator observes hand to waiting, device takeover preserves the same deadline, pass goes directly to grave');
  await b.choose(1015);
  await b.wait(v=>v.strategy==='OFF');
  assert.equal(watch.v.strategy,'AUTO');
  await native.choose(native.v.options.find((o:any)=>o.ref==='103090329').id);
  await native.wait(v=>v.step==='payment');
  await native.choose();
  await watch.wait(v=>v.players[0].units.some((c:any)=>c.ref==='103090329' && c.slot===0));
  await native.wait(v=>v.players[0].units.some((c:any)=>c.ref==='103090329'));
  assert.deepEqual([...observedDestinations.get('103090329')!],['center']);
  assert.deepEqual([...events.values()].filter(e=>e.card?.ref==='103090329').map(e=>[e.from.zone,e.to.zone]),
    [['hand','center'],['center','unit']]);
  assert(!watch.v.cinema.waiting && !native.v.cinema.waiting);
  assert.deepEqual(native.v.players[0].status,watch.v.players[0].status);
  assert.equal(watch.v.players[0].status.rules[0].sources.length,2);
  console.log('PASS Every live spectator update for an OFF response goes through center to unit, with no early waiting or play frame');
  await native.choose(9999);
  await watch.wait(v=>v.done);
  assert.equal(watch.v.winner,1);
  console.log('PASS Native players and admitted spectator share back erosion, both rule sources and wealth. Private choices and player-only resume survive takeover.');
}
try {
  assert.equal((await db.query('SELECT DATABASE() AS name'))[0].name,'p5_test');
  for(const mode of ['match','friend'] as const) {
    try { await run(mode); } catch(e) { console.error(e);process.exitCode=1; }
    for(const socket of sockets)socket.disconnect();
  }
  await confrontation();
  await observe();
} finally {
  for(const socket of sockets)socket.disconnect();
  // Only fixtures created by this invocation. No pre-existing row is touched.
  for(const id of ids)await db.query('DELETE FROM games WHERE id=?',[id]);
  await db.end();
}
