// Dedicated local p5_test fixtures only. Set P5_DB_PASSWORD and CROSSPLAY_PASSWORD.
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

const host = 'http://127.0.0.1:33470';
const alice = 'p5alice', bob = 'p5bob';
const sockets: Socket[] = [];
const password = process.env.CROSSPLAY_PASSWORD;
assert(password && process.env.P5_DB_PASSWORD);
await initServerCardLibrary();
const db = await maria.createConnection({host:'127.0.0.1',port:33469,user:'root',
  database:'p5_test',password:process.env.P5_DB_PASSWORD});
const ids = new Set<string>();
async function fixture(mode: 'match' | 'friend', withObserver = false) {
  const roomCode = withObserver ? String(randomInt(10000000, 100000000)) : undefined;
  const gameId = roomCode ? 'friend_' + roomCode : mode + '_target_' + randomUUID().slice(0,8);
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
async function enter(gameId:string, user:string, godot:boolean, watching = false) {
  const response = await fetch(host+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:user,password})});
  const {token} = await response.json();
  assert(token);
  if (watching) {
    const joined = await fetch(host+'/api/games/friend/join',{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({roomCode:gameId.slice('friend_'.length)})});
    assert.equal(joined.status,200);
    const room = await joined.json();
    assert.equal(room.gameId,gameId);
    assert.equal(room.mySeat,'spectator');
    assert.deepEqual(room.spectatorIds,[user]);
  }
  const current = await fetch(host+'/api/games/current',{headers:{Authorization:'Bearer '+token}});
  assert.equal((await current.json()).gameId,watching ? null : gameId);
  const socket = io(host,{auth:godot ? {client:'godot-v1'} : {},transports:['websocket'],reconnection:false});
  sockets.push(socket);
  let last:any, failure:any;
  socket.on('connect',()=>socket.emit('authenticate',token));
  socket.on('authenticated',()=>socket.emit('joinGame',{gameId,seat:watching ? 'spectator' : 'player'}));
  socket.on('gameStateUpdate',state=>{last=state;});
  socket.on('error',e=>{failure=e;});
  socket.on('gameError',e=>{failure=e;});
  async function wait(accept:(v:any)=>boolean) {
    for(let i=0;i<195;i++){
      if(failure) throw Error(JSON.stringify(failure));
      if(last && accept(last))return last;
      await sleep(35);
    }
    throw Error(JSON.stringify([user,last?.phase,last?.step,last?.callbackKey,last?.pendingQuery?.callbackKey]));
  }
  async function send(action:string, payload:any={}) {
    while (last?.cinema?.until > Date.now()) await sleep(last.cinema.until - Date.now() + 8);
    socket.emit('gameAction',{gameId,action,payload});
  }
  const choose=(...ids:number[])=>send('CLIENT_COMMAND',{revision:last.revision,ids});
  await wait(v=>v.gameId===gameId);
  return {get v(){return last;},send,choose,wait,socket};
}
async function run(mode:'match'|'friend') {
  const id=await fixture(mode);
  const b=await enter(id,bob,false);
  let a=await enter(id,alice,true);
  const before=await inspect(id);
  const original=before.players[alice];
  const target=original.unitZone[2]!.gamecardId;
  await a.choose(a.v.options.find((c:any)=>c.ref==='201000059').id);
  await a.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS');
  assert.deepEqual([a.v.min,a.v.max],[1,1]);
  const pending=(await inspect(id)).pendingQuery!;
  assert.equal(pending.callbackKey,'DECLARE_EFFECT_TARGETS');
  a=await enter(id,alice,false);
  assert.equal(a.v.pendingQuery.id,pending.id);
  assert(a.v.pendingQuery.options.some((o:any)=>o.card.gamecardId===target));
  await a.send('SUBMIT_QUERY_CHOICE',{queryId:pending.id,selections:[target]});
  await a.wait(v=>v.pendingQuery?.callbackKey==='PLAY_CARD_PAYMENT');
  assert.equal(a.v.pendingQuery.context.declaredTargets[0].gamecardId,target);
  assert.equal(a.v.pendingQuery.paymentCost,2);
  assert.equal(a.v.players[alice].deck.length,45);
  const paymentId=a.v.pendingQuery.id;
  a=await enter(id,alice,true);
  assert.equal(a.v.step,'payment');
  assert.equal(a.v.players[0].deck_count,45);
  const saved=(await inspect(id)).pendingQuery!;
  assert.equal(saved.id,paymentId);
  assert.equal(saved.context.declaredTargets[0].gamecardId,target);
  await a.choose();
  await b.wait(v=>v.priorityPlayerId===bob && v.counterStack[0]?.type==='PLAY');
  assert.equal(b.v.counterStack[0].declaredTargets[0].gamecardId,target);
  const timeline = b.v.cinema;
  assert.deepEqual(timeline.events.map((e:any)=>[e.kind,e.ms]),[['pay',500],['pay',500],['play',2200]]);
  assert.deepEqual(timeline.events.slice(0,2).map((e:any)=>e.to.index),[0,1]);
  assert.equal(timeline.events[2].card.rarity,'R');
  assert.equal(timeline.until-timeline.events[0].startAt,3200);
  assert(timeline.until > Date.now());
  const responseClock = b.v.players[bob].timeRemaining;
  // Deliberately bypass the test client's normal wait to simulate queued
  // clicks from a previous build. The server must discard both requests.
  b.socket.emit('gameAction',{gameId:id,action:'ADD_ANIMATION_TIME',payload:{duration:5000}});
  b.socket.emit('gameAction',{gameId:id,action:'PASS_CONFRONTATION',payload:{}});
  await sleep(180);
  const held=await inspect(id);
  assert.equal(held.cinema?.until,timeline.until);
  assert.equal(held.players[bob].timeRemaining,responseClock);
  assert.equal(held.priorityPlayerId,bob);
  assert.equal(held.counterStack.length,1);
  assert.equal(a.v.cinema.until,timeline.until);
  assert.deepEqual(a.v.cinema.events.map((e:any)=>e.seq),timeline.events.map((e:any)=>e.seq));
  console.log('PASS',mode,'Web and Godot share 500+500+2200ms. Early pass and legacy extra time ignored.');
  await b.send('PASS_CONFRONTATION');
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
    await b.wait(v=>v.priorityPlayerId===bob && v.counterStack[0]?.card?.id==='102000093');
    await b.send('PASS_CONFRONTATION');
    await a.wait(v=>v.step==='query');
    assert.deepEqual([a.v.min,a.v.max],[0,2]);
    const chosen=a.v.players[0].units[1];
    await a.choose(a.v.options.find((c:any)=>c.cardId===chosen.id).id);
    await a.wait(v=>v.step==='main' || (v.phaseKey==='COUNTERING' && v.chain.length));
    if(a.v.step!=='main'){
      await b.wait(v=>v.priorityPlayerId===bob && v.counterStack[0]?.type==='EFFECT');
      await b.send('PASS_CONFRONTATION');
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
    a=await enter(id,alice,true);
    await a.choose(a.v.options.find((c:any)=>c.ref==='101000063' && c.kind==='activate').id);
    await a.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS');
    assert.deepEqual([a.v.min,a.v.max],[2,2]);
    const selected=a.v.options.filter((c:any)=>c.ref==='102000092').map((c:any)=>c.id);
    assert.equal(selected.length,2);
    await a.choose(...selected);
    await a.wait(v=>v.callbackKey==='ACTIVATE_COST_RESOLVE');
    await a.choose(...a.v.options.slice(0,2).map((c:any)=>c.id));
    await b.wait(v=>v.priorityPlayerId===bob && v.counterStack[0]?.type==='EFFECT');
    await b.send('PASS_CONFRONTATION');
    await a.wait(v=>v.step==='main' && v.resolutions.length===2);
    assert(a.v.players[0].units.slice(1).every((c:any)=>!c.exhausted));
    assert.equal(a.v.players[0].back_count,2);
    console.log('PASS 小圣女柯莉尔 fixed two targets, two erosion paid and both readied');
  }
  await a.choose(9999);
  await a.wait(v=>v.done);
}

async function observe() {
  const id = await fixture('friend',true);
  const a = await enter(id,alice,true);
  const b = await enter(id,bob,false);
  const watch = await enter(id,'p5guest',false,true);
  for (const [i,uid,slot,ref] of [[0,alice,2,'103000080'],[1,bob,6,'103000081']] as const) {
    const player = a.v.players[i];
    const [back] = player.back;
    assert.deepEqual([back.ref,back.slot,back.faceDown],[ref,slot,true]);
    assert(back.cardId > 0);
    for (const web of [b.v,watch.v]) {
      const face = web.players[uid].erosionBack[slot];
      assert.deepEqual([face.id,face.displayState],[ref,'BACK_UPRIGHT']);
      assert.equal(face.gamecardId,watch.v.players[uid].erosionBack[slot].gamecardId);
      assert.deepEqual(web.players[uid].playerStatus,player.status);
    }
    assert.equal(player.status.rules.length,1);
    assert.equal(player.status.rules[0].sources.length,2);
    assert.equal(player.status.wealth,i === 0 ? 3 : 0);
    assert(watch.v.players[uid].deck.every((c:Card)=>!c.id));
  }
  assert(b.v.players[alice].hand.every((c:Card)=>!c.id));
  assert.equal(a.v.players[1].hand.length,0);
  assert(!a.v.players[1].exile[0].ref && !watch.v.players[bob].exile[0].id);
  await watch.send('SURRENDER');
  await a.choose(a.v.options.find((c:any)=>c.ref==='201000059').id);
  await Promise.all([a.wait(v=>v.callbackKey==='DECLARE_EFFECT_TARGETS'),
    watch.wait(v=>v.pendingQuery?.id==='waiting'), b.wait(v=>v.pendingQuery?.id==='waiting')]);
  assert.deepEqual(watch.v.pendingQuery.options,[]);
  const state = await inspect(id);
  assert.deepEqual(state.spectatorIds,['p5guest']);
  assert.equal(state.pendingQuery?.playerUid,alice);
  const resumed = await enter(id,alice,false);
  assert.equal(resumed.v.pendingQuery.id,state.pendingQuery?.id);
  assert.equal(resumed.v.players[bob].erosionBack[6].id,'103000081');
  assert.deepEqual(resumed.v.players[alice].playerStatus,a.v.players[0].status);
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
  const target = state.players[alice].unitZone[2]!.gamecardId;
  await resumed.send('SUBMIT_QUERY_CHOICE',{queryId:resumed.v.pendingQuery.id,selections:[target]});
  await resumed.wait(v=>v.pendingQuery?.callbackKey==='PLAY_CARD_PAYMENT');
  await resumed.send('SUBMIT_QUERY_CHOICE',{queryId:resumed.v.pendingQuery.id,selections:['{}']});
  await watch.wait(v=>v.cinema?.waiting?.zone==='waiting' && v.priorityPlayerId===bob);
  const published = watch.v.cinema;
  const native = await enter(id,alice,true);
  assert.deepEqual(native.v.cinema.waiting,published.waiting);
  assert.equal(native.v.cinema.until,published.until);
  assert.equal(native.v.players[0].deck_count,state.players[alice].deck.length-2);
  assert.deepEqual(native.v.players[0].status,watch.v.players[alice].playerStatus);
  assert.equal(native.v.players[0].play[0].cardId,native.v.chain[0].cardId);
  await b.send('PASS_CONFRONTATION');
  await Promise.all([watch.wait(v=>v.players[alice].grave.some((c:Card)=>c.id==='201000059')),
    native.wait(v=>v.step==='main')]);
  assert(!watch.v.cinema.waiting);
  assert.deepEqual([...observedDestinations.get('201000059')!],['waiting']);
  assert.deepEqual([...events.values()].filter(e=>e.card?.ref==='201000059').map(e=>[e.from.zone,e.to.zone]),
    [['hand','waiting'],['waiting','grave']]);
  console.log('PASS Spectator observes hand to waiting, Web to Godot takeover preserves the same deadline, pass goes directly to grave');
  await b.send('SET_CONFRONTATION_STRATEGY',{strategy:'OFF'});
  await watch.wait(v=>v.players[bob].confrontationStrategy==='OFF');
  await native.choose(native.v.options.find((o:any)=>o.ref==='103090329').id);
  await native.wait(v=>v.step==='payment');
  await native.choose();
  await watch.wait(v=>v.players[alice].unitZone[0]?.id==='103090329');
  await native.wait(v=>v.players[0].units.some((c:any)=>c.ref==='103090329'));
  assert.deepEqual([...observedDestinations.get('103090329')!],['center']);
  assert.deepEqual([...events.values()].filter(e=>e.card?.ref==='103090329').map(e=>[e.from.zone,e.to.zone]),
    [['hand','center'],['center','unit']]);
  assert(!watch.v.cinema.waiting && !native.v.cinema.waiting);
  assert.deepEqual(native.v.players[0].status,watch.v.players[alice].playerStatus);
  assert.equal(watch.v.players[alice].playerStatus.rules[0].sources.length,2);
  console.log('PASS Every live spectator update for an OFF response goes through center to unit, with no early waiting or play frame');
  await native.choose(9999);
  await watch.wait(v=>v.gameStatus===2);
  assert.equal(watch.v.winnerId,bob);
  console.log('PASS Godot, Web and admitted spectator share back erosion, both rule sources and wealth. Private choices and player-only resume survive takeover.');
}
try {
  assert.equal((await db.query('SELECT DATABASE() AS name'))[0].name,'p5_test');
  for(const mode of ['match','friend'] as const) {
    try { await run(mode); } catch(e) { console.error(e);process.exitCode=1; }
    for(const socket of sockets)socket.disconnect();
  }
  await observe();
} finally {
  for(const socket of sockets)socket.disconnect();
  // Only fixtures created by this invocation. No pre-existing row is touched.
  for(const id of ids)await db.query('DELETE FROM games WHERE id=?',[id]);
  await db.end();
}
