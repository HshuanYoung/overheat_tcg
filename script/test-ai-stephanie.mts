// node --import tsx script/test-ai-stephanie.mts --lua build/p4/overheat_full.exe
// Only the starting layout is arranged. All subsequent actions, including
// declining the optional selection, go through the normal rules entry point.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mock } from 'node:test';
import { initServerCardLibrary } from '../server/card_loader';
import { dispatch } from '../native/full/driver';
import { chooseLocalAction, localCandidates, localFeatures, LOCAL_POLICY_FEATURES,
  LOCAL_POLICY_WIDTH, LOCAL_POLICY_FORMAT, parseLocalPolicy } from '../server/ai/localPolicy';

await initServerCardLibrary();
const plain = (await import('./p3-plain.mts')).starterDeck.map(c => c.uniqueId);
const source = '105110383:SER', unit = '105110381:C', item = '305000055:R';
const deck = [source, source, unit, item, ...plain.slice(4)];
const at = process.argv.indexOf('--lua');
const child = at < 0 ? null : spawn(process.argv[at + 1], [], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
const lines = child && createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const host = globalThis as any;
let seed = 53;
host.__getRng = () => seed;
host.__setRng = (value: number) => { seed = value; };
const random = mock.method(Math, 'random', () => {
  let x = seed;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  seed = x >>> 0;
  return seed / 4294967296;
});

async function ask(request: any, luaRequest = request) {
  const js = await dispatch(request);
  assert.equal(js.error, '', request.op + ': ' + js.error);
  let lua: any;
  if (child && lines) {
    child.stdin.write(JSON.stringify(luaRequest) + '\n');
    const next = await lines.next();
    assert.ok(!next.done, 'native process exited early');
    lua = JSON.parse(next.value);
    if (request.op !== 'save') assert.deepEqual(lua, JSON.parse(JSON.stringify(js)), request.op);
  }
  return { js, lua };
}

// Force an observable preference for a revealed unit or item. All-zero
// output weights exercise the ordinary suggestion to decline.
function preference(type?: string) {
  const width = LOCAL_POLICY_WIDTH, stride = LOCAL_POLICY_FEATURES.length + 2;
  const weights = Array(width * stride).fill(0);
  if (type) {
    weights[LOCAL_POLICY_FEATURES.indexOf('type_' + type)] = 2;
    weights[stride - 1] = 1;
  }
  return parseLocalPolicy({ format: LOCAL_POLICY_FORMAT, features: [...LOCAL_POLICY_FEATURES],
    width, weights, updates: 1 });
}

function arrange(snapshot: any, seat: number, revealed: string[]) {
  const save = structuredClone(snapshot.save);
  const g = save.game, side = seat ? 'B' : 'A', p = g.players[side];
  Object.assign(g, { currentTurnPlayer: seat, phase: 'MAIN', turnCount: 3 });
  for (const uid of ['A', 'B']) {
    const player = g.players[uid];
    Object.assign(player, { isFirst: uid === side, isTurn: uid === side, mulliganDone: true });
    player.deck.push(...player.hand.splice(0));
    for (const c of player.deck) c.cardlocation = 'DECK';
  }
  function take(ref: string) {
    const i = p.deck.findIndex((c: any) => c.uniqueId === ref);
    assert.ok(i >= 0, ref);
    return p.deck.splice(i, 1)[0];
  }
  p.unitZone[0] = { ...take(source), cardlocation: 'UNIT', playedTurn: 1 };
  const cost = take(plain[7]);
  cost.fullName = 'FACE_DOWN_COST';
  const below = take(plain[12]);
  below.fullName = 'PRIVATE_BELOW_WINDOW';
  p.deck.push(below, ...revealed.slice().reverse().map(take), cost);
  return { op: 'resume', save };
}

let count = 0;
async function trial(base: any, seat: number, revealed: string[], selected?: string) {
  const side = seat ? 'B' : 'A';
  const start = arrange(base.js, seat, revealed);
  const native = base.lua && arrange(base.lua, seat, revealed);
  await ask(start, native);
  const opening = (await ask({ op: 'policy' })).js;
  assert.equal(opening.actor, seat);
  const skill = opening.options.find((c: any) => c.uniqueId === source && c.kind === 'activate');
  assert.ok(skill && skill.skillIndex === 0);
  const activate = { op: 'act', revision: opening.revision, ids: [skill.id] };
  const result = (await ask(activate)).js;
  const view = (await ask({ op: 'policy' })).js;
  assert.equal(view.actor, seat);
  const opponent = (await ask({ op: 'project', seat: 1 - seat })).js;
  assert.doesNotMatch(JSON.stringify(opponent), /PRIVATE_BELOW_WINDOW|FACE_DOWN_COST|gamecardId/);
  assert.deepEqual(opponent.options, []);
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE_BELOW_WINDOW|gamecardId/);
  const targets: string[] = revealed.filter(ref => ref === unit || ref === item).sort();
  assert.equal(view.step, targets.length ? 'query' : 'main');
  if (targets.length) {
    assert.equal(result.query, 'EFFECT_RESOLVE');
    assert.deepEqual([view.min, view.max], [0, 1]);
    assert.deepEqual(view.options.map((c: any) => c.uniqueId), targets);
    assert.ok(view.options.every((c: any) => c.source === 'DECK' && !c.cardId && c.owner === seat));
    const choices = localCandidates(view);
    assert.deepEqual(choices, [[], ...targets.map((_, i) => [10000 + i])]);
    const ids = chooseLocalAction(preference(selected === item ? 'ITEM' : selected ? 'UNIT' : undefined), view);
    assert.deepEqual(ids, selected ? [10000 + targets.indexOf(selected)] : []);
    for (const move of choices.slice(1)) {
      const x = localFeatures(view, move);
      assert.equal(x[LOCAL_POLICY_FEATURES.indexOf('source_DECK')], 1);
    }
    if (process.argv.includes('--emit-queries')) console.log('QUERY ' + JSON.stringify({ view, selected, ids }));
    const answer = { op: 'act', revision: view.revision, ids };
    assert.equal((await ask(answer)).js.step, 'main');
  }
  const outcome = await ask({ op: 'save' });
  for (const [initial, final] of [[start, outcome.js], [native, outcome.lua]]) {
    if (!initial) continue;
    const before = initial.save.game.players[side].deck;
    const initialIds = before.map((c: any) => c.gamecardId);
    const after = final.save.game;
    const p = after.players[side];
    assert.ok(!after.pendingQuery);
    assert.equal(p.exile.length, 1);
    assert.equal(p.exile[0].gamecardId, initialIds.at(-1));
    assert.equal(p.exile[0].displayState, 'FRONT_FACEDOWN');
    const picked = selected && before.slice(-3, -1).find((c: any) => c.uniqueId === selected).gamecardId;
    assert.deepEqual(p.deck.map((c: any) => c.gamecardId), initialIds.slice(0, -1).filter((id: string) => id !== picked));
    assert.deepEqual(p.unitZone.filter(Boolean).map((c: any) => c.uniqueId), selected === unit ? [source, unit] : [source]);
    assert.deepEqual(p.itemZone.filter(Boolean).map((c: any) => c.uniqueId), selected === item ? [item] : []);
    if (selected) assert.ok([...p.unitZone, ...p.itemZone].some(c => c?.gamecardId === picked));
  }
  count++;
  return view;
}

try {
  await ask({ op: 'start', seed, auto: false, order: 'first', deck, opponent: deck });
  const base = await ask({ op: 'save' });
  for (const seat of [0, 1]) {
    // A second god-marked Stephanie has the right name but is never legal.
    await trial(base, seat, [source, plain[16]]);
    await trial(base, seat, [source, item]);
    await trial(base, seat, [source, item], item);
    const forward = await trial(base, seat, [item, unit]);
    const reverse = await trial(base, seat, [unit, item], unit);
    assert.deepEqual(reverse, forward, 'deck order affected the suggestion or menu');
    await trial(base, seat, [item, unit], item);
  }
  console.log('PASS Stephanie', count, 'trials: both seats, 0/1/2 targets, decline, unit/item placement, hidden cost and deck order');
} finally {
  child?.stdin.end();
  random.mock.restore();
  delete host.__getRng;
  delete host.__setRng;
}
