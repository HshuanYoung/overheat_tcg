// node --import tsx script/test-duel-cinema-native.mts build/p6-protocol/overheat_full.exe
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dispatch } from '../native/full/driver';
import { initServerCardLibrary } from '../server/card_loader';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { createFixture } from './p0-battle-scenario.mts';
import type { CinemaEvent, CinemaState } from '../src/lib/duelCinema';
import type { GameState } from '../src/types/game';

await initServerCardLibrary();
const exe = process.argv[2];
assert.ok(exe, 'Pass the locally compiled overheat_full executable');
const child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let packVersion = '';
let compared = 0;
async function cli(req: any) {
  child.stdin.write(JSON.stringify(req) + '\n');
  const line = await lines.next();
  assert(!line.done, 'Unexpected end of CLI output');
  const result = JSON.parse(line.value);
  assert(!result.luaError, result.luaError);
  return result;
}
async function ask(req: any, reject = false) {
  const js = await dispatch(req);
  const native = await cli(req);
  if (reject) assert(js.error && native.error);
  else {
    assert.equal(js.error, '', 'Node ' + req.op + ' ' + js.error);
    assert.equal(native.error, '', 'Native ' + req.op + ' ' + native.error);
  }
  assert.deepEqual(native, JSON.parse(JSON.stringify(js)), req.op + ' / ' + js.revision);
  assert.equal(js.cinema.now, 0);
  assert.equal(js.cinema.until, 0);
  assert(js.cinema.events.every((e: CinemaEvent) => e.startAt === undefined));
  assert.doesNotMatch(JSON.stringify(js.cinema), /lastSeq|entered|gamecardId|runtimeFingerprint|uniqueId/);
  compared++;
  return js;
}

function setup(hand: string[], history?: CinemaState) {
  const sandbox = createFixture();
  sandbox.players.player.hand = hand.map(cardRef => ({ cardRef }));
  sandbox.players.player.unitZone = [null, { cardRef: '101130233' }, null, null, { cardRef: '101130233' }, null];
  const game = createSandboxGameState({ sandbox, gameId: 'fixture', playerUid: 'A', opponentUid: 'B',
    playerName: '我方', opponentName: '对手' });
  if (history) game.cinema = history;
  for (const p of Object.values(game.players)) p.confrontationStrategy = 'ON';
  return game;
}
function resume(game: GameState, auto = false) {
  return ask({ op: 'resume', save: JSON.parse(JSON.stringify({
    packVersion, game, auto, rng: 2, version: 1, practice: '', ids: {}, nextId: 0, events: [],
    revision: 1, payment: null, menu: '', attempts: {}, turn: game.turnCount
  })) });
}
const act = (v: any, ids: number[]) => ask({ op: 'act', revision: v.revision, ids });
async function counterAfterResume() {
  const main = await resume(setup(['101100096:OHR']));
  const play = main.options.find((c: any) => c.kind === 'play' && c.rarity === 'OHR');
  const payment = await act(main,[play.id]);
  const opening = await act(payment,[]);
  const saved = (await cli({op:'save'})).save;
  saved.game.cinema.events = [];
  const waiting = await ask({op:'resume',save:saved});
  assert.deepEqual(waiting.cinema.waiting,opening.cinema.waiting);
  const other = waiting.options.find((c:any)=>c.ref==='201000132' && c.kind==='play');
  const mode = await act(waiting,[other.id]);
  const targets = await act(mode,[mode.options.find((c:any)=>c.name.includes('对手')).id]);
  const pay = await act(targets,targets.options.slice(0,2).map((c:any)=>c.id));
  assert.equal(pay.step,'payment');
  for (const v of [mode,targets,pay]) {
    assert.deepEqual(v.cinema.waiting,opening.cinema.waiting);
    assert.deepEqual(v.cinema.events,[]);
  }
  const joined = await act(pay,[]);
  assert(!joined.cinema.waiting);
  assert.equal(joined.cinema.events.filter((e:CinemaEvent)=>e.from.zone==='waiting' && e.to.zone==='play').length,1);
  const resolved = joined.step==='counter' ? await act(joined,[1007]) : joined;
  assert.deepEqual(resolved.resolutions.map((r:any)=>r.order),[2,1]);
  assert.deepEqual(resolved.cinema.events.filter((e:CinemaEvent)=>e.kind==='enter').map((e:CinemaEvent)=>[e.from.zone,e.to.zone,e.first,e.ms]),
    [['play','unit',undefined,800]]);
}
async function playOhr(game: GameState) {
  const main = await resume(game);
  const play = main.options.find((c: any) => c.kind === 'play' && c.rarity === 'OHR');
  assert(play);
  const selection = await act(main, [play.id]);
  assert.equal(selection.step, 'payment');
  assert.deepEqual(selection.cinema.events, []);
  const cancelled = await act(selection, [1006]);
  assert.deepEqual(cancelled.cinema.events, []);
  const payment = await act(cancelled, [play.id]);
  const paid = await act(payment, []);
  const events = [...paid.cinema.events];
  assert.deepEqual(events.slice(0, 3).map(e => [e.kind, e.ms]), [['pay', 500], ['pay', 500], ['play', 3000]]);
  assert.equal(events[2].holdMs, 2400);
  assert.equal(events[2].card.rarity, 'OHR');
  assert.equal(events[2].card.ref, '101100096');
  const b = await ask({ op: 'project', seat: 1 });
  assert.equal(b.cinema.events[0].from.owner, 1);
  assert.equal(b.cinema.events[0].to.owner, 1);
  const observer = await ask({ op: 'project', seat: 2 });
  assert.equal(observer.cinema.events[0].from.owner, 0);
  await ask({ op: 'act', revision: payment.revision, ids: [] }, true);
  assert.deepEqual((await ask({ op: 'view' })).cinema.events, events);
  if (paid.step === 'counter') {
    assert(!events.some(e => e.kind === 'enter'));
    assert.deepEqual(paid.cinema.waiting, {owner:0,zone:'waiting',index:0});
    assert.deepEqual(b.cinema.waiting, {owner:1,zone:'waiting',index:0});
    assert.deepEqual(observer.cinema.waiting, paid.cinema.waiting);
    const handoff = (await cli({op:'save'})).save;
    handoff.game.cinema.events = [];
    const resumed = await ask({op:'resume',save:handoff});
    assert.deepEqual(resumed.cinema.waiting,paid.cinema.waiting);
    assert.deepEqual(resumed.cinema.events,[]);
    assert.equal(resumed.actor,paid.actor);
    const resolved = await act(resumed, [1007]);
    assert.equal(resolved.cinema.waiting, undefined);
    events.push(...resolved.cinema.events);
  }
  const entered = events.filter(e => e.kind === 'enter');
  assert.equal(entered.length, 1);
  assert.equal(events[2].to.zone, paid.step === 'counter' ? 'waiting' : 'center');
  assert.deepEqual(entered[0].from, events[2].to);
  assert.equal(entered[0].to.zone, 'unit');
  assert.equal(entered[0].to.index, 0);
  const aSave = (await dispatch({ op: 'save' })).save;
  const bSave = (await cli({ op: 'save' })).save;
  assert.deepEqual(bSave.game.cinema, aSave.game.cinema);
  assert.deepEqual((await ask({ op: 'resume', save: bSave })).cinema.events, bSave.game.cinema.events);
  return { events, history: bSave.game.cinema as CinemaState };
}
try {
  await cli({ op: 'start', seed: 2, order: 'first', auto: false });
  packVersion = (await cli({ op: 'save' })).save.packVersion;
  assert(packVersion);
  const game = setup(['101100096:OHR']);
  const first = await playOhr(game), replay = await playOhr(game);
  assert.deepEqual(first, replay);

  const repeat = await playOhr(setup(['101100096:OHR'], first.history));
  for (const result of [first, repeat]) {
    assert.deepEqual(result.events.filter(e => e.kind === 'play' || e.kind === 'enter')
      .map(e => [e.kind,e.ms,e.holdMs,e.first]), [['play',3000,2400,undefined],['enter',800,undefined,undefined]]);
  }
  assert.equal(repeat.events[0].seq, first.events.at(-1).seq + 1);
  console.log('PASS OHR cancellation, retry, reversal, takeover, replay, resummon and per-command retention');

  const noResponse = setup(['101100096:OHR']);
  noResponse.players.B.hand = [];
  noResponse.players.B.unitZone.fill(null);
  const automatic = await playOhr(noResponse);
  assert.equal(automatic.events[2].to.zone,'center');
  assert(!automatic.events.some(e=>e.from.zone==='play' || e.to.zone==='play'));
  assert.equal(first.events[2].to.zone,'waiting');
  console.log('PASS P8 automatic center to unit, published waiting slot on both seats, expired-queue resume to unit');
  await counterAfterResume();
  console.log('PASS P8 restored rail stays through mode, targets and payment; a response moves once, resolves 2,1');

  const game2 = setup(Array(7).fill('103000080'));
  game2.phase = 'DISCARD';
  const discard = await resume(game2);
  const next = await act(discard, [discard.options[0].id]);
  assert.deepEqual(next.cinema.events.map((e: CinemaEvent) => [e.kind, e.to.zone]), [['move', 'grave'], ['draw', 'hand']]);
  assert(!next.cinema.events[1].card);
  assert.equal(next.cinema.events[1].to.owner, 1);
  assert.equal((await ask({ op: 'project', seat: 1 })).cinema.events[1].to.owner, 0);
  console.log('PASS discard, automatic turn transition, private draw and both seating directions');

  const game3 = setup([]);
  game3.phase = 'BATTLE_DECLARATION';
  const attack = await resume(game3);
  const attackers = attack.options.filter((c: any) => c.kind === 'attack').map((c: any) => c.id).reverse();
  let action = await act(attack, attackers);
  assert.deepEqual(action.cinema.events.map((e: CinemaEvent) => [e.kind, e.from.index]), [['attack', 4], ['attack', 1]]);
  if (action.step === 'counter') action = await act(action, [1007]);
  assert.equal(action.step, 'defense');
  const defense = await act(action, [action.options[0].id]);
  assert.deepEqual(defense.cinema.events.slice(0, 1).map((e: CinemaEvent) => [e.kind, e.from.index, e.to.index]),
    [['defend', 0, 4]]);
  console.log('PASS nonadjacent alliance order and interception on primary attacker');
  console.log('PASS', compared, 'complete Node/native responses, pack', packVersion);
} finally {
  child.stdin.end();
}
