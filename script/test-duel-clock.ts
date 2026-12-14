// node --import tsx --test script/test-duel-clock.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { initServerCardLibrary } from '../server/card_loader';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { createFixture, createSteps } from './p0-battle-scenario.mts';
import { cinemaLocked, getActiveTimerPlayerUid, getRuntimeTimedState, scheduleCinema } from '../server/gameTime';
import { gameViewForViewer, restoreQuerySelections } from '../server/gameView';
import { ServerGameService as rules } from '../server/ServerGameService';
import type { GameState } from '../src/types/game';
import { ClientBattle } from '../server/clientBattle';
import { emptyCinema, type CinemaEvent } from '../src/lib/duelCinema';

await initServerCardLibrary();
const seat = '112', other = '911';
function fixture(now: number) {
  const state = createSandboxGameState({
    sandbox: createFixture(), gameId: 'sandbox_cinema_clock',
    playerUid: seat, playerName: '甲', opponentUid: other, opponentName: '乙',
  });
  state.players[seat].timeRemaining = 60000;
  state.players[other].timeRemaining = 80000;
  state.phaseTimerStart = now - 4000;
  return Object.assign(state, { cinema:emptyCinema() });
}
function event(seq: number, ms=500): CinemaEvent {
  return { seq, ms, kind:'pay', from: {owner:0, zone:'deck',index:0},
    to: {owner:0,zone:'erosion',index:(seq-1)%10} };
}

test('two long batches append in order, deduplicate and preserve time spent before the lock', () => {
  const t = 100000;
  const g = fixture(t);
  const a = g.cinema;
  a.events = Array.from({length:13},(_,i)=>event(i+1));
  scheduleCinema(g,t);
  assert.equal(a.until,t+6500);
  assert.equal(g.players[seat].timeRemaining,56000);
  a.events.push({...event(14,3000),kind:'enter',first:true});
  scheduleCinema(g,t+40);
  const timeline = a.events.map(e=>[e.seq,e.startAt]);
  assert.deepEqual(timeline,Array.from({length:14},(_,i)=>[i+1,t+i*500]));
  scheduleCinema(g,t+180);
  assert.deepEqual(a.events.map(e=>[e.seq,e.startAt]),timeline);
  assert.equal(a.until,t+9500);
  assert.equal(g.phaseTimerStart,t+9500);
  assert.equal(getRuntimeTimedState(g,t+8700)[seat].timeRemaining,56000);
  scheduleCinema(g,t+8700);
  assert.deepEqual(a.events.map(e=>e.seq),[14]);
  assert.equal(getRuntimeTimedState(g,t+9700)[seat].timeRemaining,55800);
  scheduleCinema(g,t+9700);
  assert.equal(a.events.length,0);
  assert.equal(cinemaLocked(g,t+9700),false);
  a.events.push(event(15));
  scheduleCinema(g,t+9900);
  assert.equal(g.players[seat].timeRemaining,55600);
  assert.equal(a.events[0].startAt,t+9900);
});

test('priority can change inside an already scheduled animation without charging the next player', () => {
  const t=100000;
  const g=fixture(t);
  g.cinema.events.push(event(1,3000));
  scheduleCinema(g,t);
  g.priorityPlayerId=other;
  g.phaseTimerStart=t+800;
  scheduleCinema(g,t+800);
  assert.equal(g.phaseTimerStart,t+3000);
  assert.equal(cinemaLocked(g,t+2999),true);
  assert.equal(cinemaLocked(g,t+3000),false);
  for (const when of [t+800,t+2000,t+3000]) {
    const clocks=getRuntimeTimedState(g,when);
    assert.equal(clocks[seat].timeRemaining,56000);
    assert.equal(clocks[other].timeRemaining,80000);
  }
  assert.equal(getRuntimeTimedState(g,t+3123)[other].timeRemaining,79877);
});

test('a real counter pass charges only the responder, excluding the stack wait and OHR entrance', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(rules, 'waitForVisualDelay', async (_: GameState, delay: number) => { now += delay; });
  const setup = createFixture();
  setup.players.player.hand = [{cardRef:'102050090:OHR'}];
  setup.players.player.unitZone = [null,{cardRef:'102050240'},null,{cardRef:'102000245'},null,{cardRef:'102000245'}];
  const g = createSandboxGameState({sandbox:setup, gameId:'sandbox_ohr_clock',
    playerUid:seat, playerName:'甲', opponentUid:other, opponentName:'乙'});
  g.players[other].confrontationStrategy = 'ON';
  now += 2000;
  await rules.playCard(g, seat, g.players[seat].hand[0].gamecardId, {});
  scheduleCinema(g);
  assert.equal(g.priorityPlayerId,other);
  assert.equal(g.cinema!.until,now+5000);
  const saved = JSON.parse(JSON.stringify(g)) as GameState;
  rules.hydrateGameState(saved);
  now = saved.cinema!.until + 7000;
  scheduleCinema(saved);
  assert.deepEqual(saved.cinema!.events,[]);
  assert.equal(saved.priorityPlayerId,other);
  assert.deepEqual(gameViewForViewer(saved,seat)!.cinema!.waiting,{owner:0,zone:'waiting',index:0});
  assert.deepEqual(new ClientBattle().view(saved,other)!.cinema.waiting,{owner:1,zone:'waiting',index:0});
  const check = () => {
    const timers = getRuntimeTimedState(saved);
    assert.deepEqual([timers[seat].timeRemaining,timers[other].timeRemaining],[598000,593000]);
  };
  check();
  await rules.passConfrontation(saved,other,async state=>{
    scheduleCinema(state);
    assert.equal(getActiveTimerPlayerUid(state),undefined);
    check();
  });
  scheduleCinema(saved);
  check();
  assert.equal(saved.cinema!.until,now+800);
  assert.equal(saved.cinema!.events[0].kind,'enter');
  assert.equal(saved.cinema!.events[0].from.zone,'waiting');
  assert.equal(saved.cinema!.events.length,1);
  assert.equal(saved.cinema!.waiting,undefined);
  assert.equal(getActiveTimerPlayerUid(saved),seat);
  assert.deepEqual(Object.keys(gameViewForViewer(saved,other)!.cinema!).sort(),['events','now','until']);
  assert.deepEqual(Object.keys(new ClientBattle().view(saved,seat)!.cinema).sort(),['events','now','until']);
  now += 1000;
  assert.equal(getRuntimeTimedState(saved)[seat].timeRemaining,597800);
});

test('two real links and their queries transfer clocks through persisted snapshots without charging resolution delays', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(rules, 'waitForVisualDelay', async (_: GameState, delay: number) => { now += delay; });
  let g: GameState = fixture(now);
  g.phaseTimerStart = now;
  const remaining = [60000,80000];
  const steps = createSteps(gameViewForViewer(g,seat)!,gameViewForViewer(g,other)!);
  const update = async (state: GameState) => { scheduleCinema(state); };
  let promoted = 0;
  for (const step of steps) {
    g = JSON.parse(JSON.stringify(g));
    rules.hydrateGameState(g);
    const uid = g.playerIds[step.actor];
    const payload = step.payload(gameViewForViewer(g,uid)!) as any;
    if (step.action === 'SET_CONFRONTATION_STRATEGY') {
      g.players[uid].confrontationStrategy = 'ON';
    } else {
      assert.equal(getActiveTimerPlayerUid(g),uid,step.name);
      now = Math.max(now,g.cinema!.until) + 1000;
      remaining[step.actor] -= 1000;
      if (step.action === 'PLAY_CARD') await rules.playCard(g,uid,payload.cardId,payload.paymentSelection);
      if (step.action === 'SUBMIT_QUERY_CHOICE') {
        const answer = restoreQuerySelections(g.pendingQuery,uid,payload.queryId,payload.selections);
        await rules.handleQueryChoice(g,uid,payload.queryId,answer,update);
      }
      if (step.action === 'PASS_CONFRONTATION') await rules.passConfrontation(g,uid,update);
    }
    scheduleCinema(g);
    if (step.name==='pay-ambush') {
      assert.deepEqual(gameViewForViewer(g,other)!.cinema!.waiting,{owner:0,zone:'waiting',index:0});
      now = g.cinema!.until;
      scheduleCinema(g);
      assert.deepEqual(g.cinema!.events,[]);
    }
    if (['counter-breath','select-grave','exile-twin-and-eagle'].includes(step.name)) {
      const resumed = new ClientBattle().view(g,other)!;
      assert.deepEqual(resumed.cinema.waiting,{owner:1,zone:'waiting',index:0});
      assert.equal(g.priorityPlayerId,other);
      assert.equal(resumed.chain.length,1);
    }
    if (step.name==='pay-breath') {
      assert(!g.cinema!.waiting);
      const clips = g.cinema!.events;
      const promotion = clips.filter(e=>e.from.zone==='waiting' && e.to.zone==='play');
      assert.equal(promotion.length,1);
      const before = g.cinema!.until;
      assert.equal(g.phaseTimerStart,before);
      scheduleCinema(g);
      assert.equal(g.cinema!.until,before);
      assert(g.cinema!.events.every(e=>e.kind!=='play' || e.card?.ref==='201000132'));
      promoted++;
    }
    const timers = getRuntimeTimedState(g);
    assert.deepEqual(g.playerIds.map(id=>timers[id].timeRemaining),remaining,step.name);
    assert(step.expect(gameViewForViewer(g,uid)!),step.name);
  }
  assert.equal(promoted,1);
});

test('an answer on the last popped link keeps its elapsed time when the engine leaves the stack', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(rules, 'waitForVisualDelay', async (_: GameState, delay: number) => { now += delay; });
  const g = fixture(now);
  const source = g.players[seat].hand[1];
  source.effects = [{
    id:'paused-link', type:'ACTIVATE', description:'确认',
    execute: async (_card, state) => {
      state.pendingQuery = {id:'paused', title:'选择', description:'选择', playerUid:other,
        type:'SELECT_CHOICE', callbackKey:'EFFECT_RESOLVE', options:[{id:'ok',label:'确认'}],
        minSelections:1, maxSelections:1, context:{sourceCardId:source.gamecardId,effectIndex:0}};
    },
    onQueryResolve: async () => {}
  }];
  const update = async (state: GameState) => { scheduleCinema(state); };
  rules.enterCountering(g,seat,{type:'EFFECT',card:source,ownerUid:seat,timestamp:now});
  scheduleCinema(g);
  await rules.resolveCounterStack(g,update);
  assert.equal(g.pendingQuery?.id,'paused');
  assert.equal(g.counterStack.length,0);
  assert.equal(getActiveTimerPlayerUid(g),other);
  now += 4200;
  assert.equal(getRuntimeTimedState(g)[other].timeRemaining,75800);
  await rules.handleQueryChoice(g,other,'paused',['ok'],update);
  scheduleCinema(g);
  assert.equal(g.phase,'MAIN');
  assert.equal(getRuntimeTimedState(g)[seat].timeRemaining,56000);
  assert.equal(getRuntimeTimedState(g)[other].timeRemaining,75800);
});

test('real 3s presentation blocks early native input and resumes across web and native seats', async () => {
  const g=fixture(Date.now());
  const first=new ClientBattle();
  const old=first.view(g,seat)!;
  const start=Date.now();
  g.phaseTimerStart=start;
  g.cinema.lastSeq=1;
  // Only the named play locks for 3 s, including its flight.
  g.cinema.events.push({...event(1,3000),kind:'play',holdMs:2400,
    from:{owner:0,zone:'hand',index:0},to:{owner:0,zone:'center',index:0},
    card:{ref:'102050090',name:'第二王女「赛利亚」',rarity:'OHR'}});
  scheduleCinema(g,start);
  const live=first.view(g,seat)!;
  assert.ok(live.revision>old.revision);
  assert.equal(live.cinema.until,start+3000);
  const until=async (dt:number)=>sleep(Math.max(0,start+dt-Date.now()));
  await until(800);
  assert.throws(()=>first.command(g,seat,{revision:live.revision,ids:[1013]}),/演出/);
  assert.equal(first.view(g,seat)!.revision,live.revision);
  assert.equal(first.view(g,seat)!.players[0].timeRemaining,60000);
  await until(2000);
  const restored=JSON.parse(JSON.stringify(g));
  const viaWeb=gameViewForViewer(restored,other)!;
  const viaNewDevice=new ClientBattle().view(restored,other)!;
  const remaining=viaNewDevice.cinema.until-viaNewDevice.cinema.now;
  assert.ok(remaining>600 && remaining<=1050, 'remaining '+remaining);
  assert.equal(viaWeb.cinema?.events[0].to.owner,0);
  assert.equal(viaNewDevice.cinema.events[0].to.owner,1);
  assert.equal(viaWeb.cinema?.until,viaNewDevice.cinema.until);
  assert.equal(viaNewDevice.players[1].timeRemaining,60000);
  assert.equal(viaNewDevice.players[0].timeRemaining,80000);
  assert(!('entered' in viaNewDevice.cinema));
  assert(!('entered' in viaWeb.cinema!));
  await until(3060);
  assert(!cinemaLocked(g));
  const released=first.command(g,seat,{revision:live.revision,ids:[1013]});
  assert.equal('action' in released && released.action,'SET_CONFRONTATION_STRATEGY');
  console.log('PASS actual 3000ms lock, takeover with',remaining,'ms left. End lag',Date.now()-start-3000,'ms');
});
