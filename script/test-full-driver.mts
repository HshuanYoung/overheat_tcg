// node --import tsx script/test-full-driver.mts [--all] [--lua path/to/overheat_full]
// No sockets, database, files or preferred opening in normal matches.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mock } from 'node:test';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { dispatch } from '../native/full/driver';
import { getCardAdjustmentGroupId } from '../src/lib/cardAdjustments';
await initServerCardLibrary();

async function ok(request: any) {
  const v = await dispatch(request);
  assert.equal(v.error, '', request.op + ' ' + (v.phaseKey || '') + ' ' + (v.query || '') + ' ' + (v.error || ''));
  return v;
}
async function act(v: any, ids: number[] = v.suggested) {
  const r = await ok({ op: 'act', revision: v.revision, ids });
  assert.ok(r.revision > v.revision);
  return r;
}
async function roundTrip(v: any) {
  const { save } = await ok({ op: 'save' });
  const restored = await ok({ op: 'resume', save: JSON.parse(JSON.stringify(save)) });
  assert.deepEqual(restored, v);
  return restored;
}
const { cards } = await ok({ op: 'catalog' });
assert.equal(cards.length, 657);
const refs: string[] = cards.map((c: any) => c.uniqueId);
assert.equal(new Set(refs).size, 657);
assert.equal(new Set(cards.map((c: any) => c.ref)).size, 644);
for (const c of cards) {
  const src = SERVER_CARD_LIBRARY[c.uniqueId];
  assert.deepEqual([c.ref, c.rarity, c.name, c.type, c.cost, c.power, c.damage, c.godMark, c.pack],
    [src.id, src.rarity, src.fullName, src.type, src.acValue, src.power || 0, src.damage || 0, !!src.godMark, src.cardPackage || '']);
}
const base = (await import('./p2-starter-deck.mts')).starterDeck.map(c => c.uniqueId);
const plain = (await import('./p3-plain.mts')).starterDeck.map(c => c.uniqueId);
const support = (await import('./p3-support.mts')).starterDeck.map(c => c.uniqueId);
const resonance = (await import('./p3-resonance.mts')).starterDeck.map(c => c.uniqueId);
function exerciseDeck(ref: string) {
  const group = getCardAdjustmentGroupId(SERVER_CARD_LIBRARY[ref]);
  const rest = [...base, ...plain, ...support];
  const deck = [ref];
  for (const id of rest) {
    const c = SERVER_CARD_LIBRARY[id];
    if (getCardAdjustmentGroupId(c) === group || deck.filter(existing => SERVER_CARD_LIBRARY[existing].id === c.id).length >= 4) continue;
    deck.push(id);
    if (deck.length === 50) break;
  }
  assert.equal(deck.length, 50);
  return deck;
}
const exercise = process.argv.includes('--all') ? refs : [refs[0], refs[refs.length - 1],
  ...refs.filter(ref => ref.endsWith(':adjusted') || ref.endsWith(':OHR'))];
for (const ref of exercise) {
  const v = await ok({ op: 'start', first: true, practice: ref, deck: exerciseDeck(ref), opponent: base });
  assert.equal(v.step, 'mulligan');
  assert.equal(v.players[0].hand[0].uniqueId, ref);
  assert.equal(v.players[0].deck_count, 46);
  assert.deepEqual(v.players[1].hand, []);
  const main = await act(v, []);
  assert.equal(main.step, 'main');
  assert.equal(main.players[0].hand[0].uniqueId, ref);
}
console.log('PASS catalog, legal exercise deck and hand through first main phase', exercise.length);

const order = await ok({ op: 'start', deck: support, opponent: base });
assert.equal(order.step, 'order');
assert.deepEqual(order.players[0].hand, []);
const mulligan = await act(order, [1002]);
assert.equal(mulligan.step, 'mulligan');
assert.equal(mulligan.active, 1);
const firstId = mulligan.options[0].id;
for (const invalid of [
  { op: 'act', revision: order.revision, ids: [] },
  { op: 'act', revision: mulligan.revision, ids: [firstId, firstId] },
  { op: 'act', revision: mulligan.revision, ids: [8888] },
  { op: 'start', deck: support.slice(1) },
  { op: 'start', deck: Array(50).fill(base[0]) },
  { op: 'start', deck: [...base.slice(1), 'unknown'] },
  { op: 'resume', save: { version: -1 } },
]) {
  assert.ok((await dispatch(invalid)).error);
  assert.deepEqual(await ok({ op: 'view' }), mulligan);
}
await roundTrip(mulligan);
const ended = await act(mulligan, [9999]);
assert.ok(ended.done && ended.winner === 1 && ended.reason === 'SURRENDER');
await roundTrip(ended);

const manual = await ok({ op: 'start', deck: support, first: true, auto: false });
const hand = manual.players[0].hand.map((c: any) => c.id);
const opponent = await act(manual, hand);
assert.equal(opponent.actor, 1);
assert.deepEqual(opponent.players[0].hand, []);
const main = await act(opponent, []);
assert.equal(main.actor, 0);
assert.equal(main.players[0].hand_count, 4);
assert.ok(main.players[0].hand.every((card: any) => !hand.includes(card.id)));

const steps: Record<string, number> = {};
const saves = new Set<string>();
const tables = [[base, plain], [plain, base], [support, resonance], [resonance, support], [support, support], [resonance, resonance]];
let decisions = 0;
for (let game = 0; game < tables.length; game++) {
  const [deck, bot] = tables[game];
  let v = await ok({ op: 'start', first: game % 2 === 0, deck, opponent: bot });
  for (let i = 0; !v.done && i < 500; i++) {
    assert.equal(v.actor, 0);
    assert.deepEqual(v.players[1].hand, []);
    for (const side of v.players) {
      const count = side.hand_count + side.deck_count + side.front.length + side.back_count +
        side.grave_count + side.exile.length + side.units.length + side.items.length;
      assert.ok(count <= 50 && count + v.chain.length >= 50, 'Physical card accounting at ' + v.step);
    }
    assert.equal(new Set(v.options.map((c: any) => c.id)).size, v.options.length);
    if (!saves.has(v.step)) {
      await roundTrip(v);
      saves.add(v.step);
    }
    steps[v.step] = (steps[v.step] || 0) + 1;
    decisions++;
    v = await act(v);
  }
  assert.ok(v.done && (v.winner === 0 || v.winner === 1) && v.reason && v.reason !== 'SURRENDER');
}
console.log('PASS real offline games', tables.length, 'actions', decisions, 'save points and decisions', steps);

// Optional executable mirror. The Web service and the native host both deal
// through their own original algorithms; only the stream of random numbers is shared.
function equalFrame(actual: any, expected: any, path: string) {
  if (actual === expected) return;
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    assert.equal(Array.isArray(actual), Array.isArray(expected), path);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), path);
    for (const key of Object.keys(actual)) equalFrame(actual[key], expected[key], path + '.' + key);
  } else assert.equal(actual, expected, path);
}
async function mirror(executable: string) {
  const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let randomState = 1;
  function random() {
    let n = randomState;
    n ^= n << 13;
    n ^= n >>> 17;
    n ^= n << 5;
    randomState = n >>> 0;
    return randomState / 4294967296;
  }
  const reset = mock.method(Math, 'random', random);
  const host = globalThis as any;
  host.__getRng = () => randomState;
  host.__setRng = (value: number) => { randomState = value; };
  async function lua(request: any) {
    child.stdin.write(JSON.stringify(request) + '\n');
    const line = await lines.next();
    assert.ok(!line.done, 'Native driver returned EOF');
    const reply = JSON.parse(line.value);
    assert.ok(!reply.luaError && !reply.error, reply.luaError || reply.error);
    return reply;
  }
  const starts = [
    { seed: 1, first: true, deck: resonance, opponent: resonance },
    { seed: 2, first: false, deck: support, opponent: support },
    { seed: 42, first: true, deck: base, opponent: plain },
    { seed: 2026, first: false, deck: plain, opponent: base },
    { seed: 645, first: true, deck: support, opponent: resonance },
    { seed: 777, first: false, deck: resonance, opponent: support },
  ];
  const saved = new Set<string>();
  let actions = 0;
  try {
    const catalog = await lua({ op: 'catalog' });
    equalFrame(catalog.cards, cards, 'catalog');
    const registry = await lua({ op: 'inventory' });
    assert.match(registry.version, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(registry.printings).sort(), [...refs].sort());
    let hooks = 0;
    for (const ref of refs) {
      const effects = SERVER_CARD_LIBRARY[ref].effects.map((e: any) => {
        const callbacks = Object.keys(e).filter(k => typeof e[k] === 'function').sort();
        hooks += callbacks.length;
        return { id: e.id, type: e.type, callbacks };
      });
      assert.deepEqual(registry.printings[ref], effects, 'effect registration ' + ref);
    }
    console.log('PASS native callback registration', hooks, registry.version);
    for (let offset = 0; offset < refs.length; offset += 32) {
      const inspect = refs.slice(offset,offset+32);
      const expected = Object.fromEntries(inspect.map(ref => [ref,SERVER_CARD_LIBRARY[ref].effects]));
      assert.deepEqual(await lua({ op:'probe', inspect }), JSON.parse(JSON.stringify(expected)),
        'static effect data starting at ' + inspect[0]);
    }
    console.log('PASS native static effect data', refs.length);
    for (let i = 0; i < exercise.length; i++) {
      const ref = exercise[i];
      randomState = i + 1;
      const start = { op: 'start', first: true, practice: ref, deck: exerciseDeck(ref), opponent: base, seed: randomState };
      const frame = await ok(start);
      equalFrame(await lua(start), frame, ref + ' opening');
      const keep = { op: 'act', revision: frame.revision, ids: [] };
      equalFrame(await lua(keep), await ok(keep), ref + ' first main');
    }
    console.log('PASS Node/Lua opening and first main', exercise.length);
    // Declared modes attach metadata to a target list. Keep both the follow-up
    // discard and the immediate, no-target resolution covered across runtimes.
    for (const ref of ['201000114:PR', '201140152:PR']) {
      randomState = 7;
      const request = { op: 'start', seed: 7, first: true, deck: [ref, ...plain.slice(1)], opponent: plain, practice: ref };
      let v = await ok(request);
      equalFrame(await lua(request), v, ref + ' exercise');
      for (const ids of [[], [1], [10000]]) {
        const action = { op: 'act', ids, revision: v.revision };
        if (ids[0] === 10000) assert.equal(v.query, 'DECLARE_EFFECT_TARGET_MODE');
        v = await ok(action);
        equalFrame(await lua(action), v, ref + ' action ' + ids.join());
      }
      if (ref === '201000114:PR') assert.equal(v.query, 'ACTIVATE_COST_RESOLVE');
      else assert.equal(v.step, 'main');
    }
    console.log('PASS Node/Lua declared story modes');
    for (const start of starts) {
      randomState = start.seed;
      let request: any = { op: 'start', ...start };
      for (let step = 0; step < 500; step++) {
        const expected = await ok(request);
        const actual = await lua(request);
        const tag = 'seed=' + start.seed + ' step=' + step + ' rev=' + expected.revision + ' ' + expected.step;
        equalFrame(actual, expected, tag);
        if (actual.done) {
          console.log('PASS Node/Lua', tag, actual.reason);
          break;
        }
        if (!saved.has(actual.step)) {
          const nativeSave = (await lua({ op: 'save' })).save;
          const tsSave = (await ok({ op: 'save' })).save;
          assert.equal(nativeSave.rng, tsSave.rng, tag + ' random stream');
          equalFrame(await lua({ op: 'resume', save: nativeSave }), actual, tag + ' native resume');
          assert.deepEqual(await ok({ op: 'resume', save: tsSave }), expected, tag + ' Node resume');
          saved.add(actual.step);
        }
        request = { op: 'act', revision: expected.revision, ids: expected.suggested };
        actions++;
        assert.ok(step < 499, tag + ' took too many actions');
      }
    }
    console.log('PASS matching full views and decisions', starts.length, actions, [...saved]);
  } finally {
    reset.mock.restore();
    delete host.__getRng;
    delete host.__setRng;
    child.stdin.end();
  }
}
const luaAt = process.argv.indexOf('--lua');
if (luaAt >= 0) await mirror(process.argv[luaAt + 1]);
