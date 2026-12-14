// node --import tsx script/test-p4-views.mts [--lua build/p4-views/overheat_full.exe]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mock } from 'node:test';
import { initServerCardLibrary } from '../server/card_loader';
import { dispatch } from '../native/full/driver';

await initServerCardLibrary();
const plain = (await import('./p3-plain.mts')).starterDeck.map(c => c.uniqueId);
const lua = process.argv.indexOf('--lua');
if (lua >= 0) assert.ok(process.argv[lua + 1], 'Expected a native executable after --lua');
const child = lua >= 0 ? spawn(process.argv[lua + 1], [], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] }) : null;
const lines = child && createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let seed = 1;
const host = globalThis as any;
host.__getRng = () => seed;
host.__setRng = (n: number) => { seed = n; };
const random = mock.method(Math, 'random', () => {
  let n = seed;
  n ^= n << 13;
  n ^= n >>> 17;
  n ^= n << 5;
  seed = n >>> 0;
  return seed / 4294967296;
});

// Run each side's own save/restore format. Compare all client projections,
// including every displayed face, offered command and localised event.
async function ask(request: any, luaRequest = request) {
  if (request.op === 'start') seed = request.seed;
  const js = await dispatch(request);
  let native: any;
  if (child && lines) {
    child.stdin.write(JSON.stringify(luaRequest) + '\n');
    const line = await lines.next();
    assert.ok(!line.done, 'native CLI exited early');
    native = JSON.parse(line.value);
    assert.ok(!native.luaError, native.luaError);
    if (request.op !== 'save') assert.deepEqual(native, JSON.parse(JSON.stringify(js)), request.op + ' / ' + js.revision);
  }
  assert.equal(js.error, '', request.op + ' ' + js.error);
  return { js, native };
}
const run = async (request: any) => (await ask(request)).js;
const save = () => ask({ op: 'save' });
const read = (seat: number, openHands: any = false) => run({ op: 'project', seat, openHands });
const act = (v: any, ids = v.suggested) => run({ op: 'act', revision: v.revision, ids });
const zones = ['units', 'items', 'front', 'back', 'grave', 'exile', 'play', 'hand'];
const steps = new Set<string>();
let frames = 0;
function verify(v: any, raw: any, seat: number, both: boolean) {
  const local = (id: number) => seat === 1 && id !== -1 ? 1 - id : id;
  const controls = raw.actor === seat && !raw.done;
  assert.deepEqual([v.revision, v.done, v.reason, v.turn, v.rawActor, v.rawWinner, v.actor, v.active, v.winner],
    [raw.revision, raw.done, raw.reason, raw.turn, raw.actor, raw.winner, local(raw.actor), local(raw.active), local(raw.winner)]);
  assert.equal(v.practice, '');
  assert.doesNotMatch(JSON.stringify(v), /gamecardId|pendingQuery|sourceCardId|playerUid|mulliganReveal|PRIVATE_|"deck":|"erosionBack":/);
  for (const side of [0, 1]) {
    const p = v.players[side];
    const ref = raw.players[local(side)];
    assert.equal(p.hand.length, (seat === 2 ? both : side === 0) && raw.step !== 'order' ? p.hand_count : 0);
    for (const key of ['hand_count', 'back_count', 'grave_count', 'deck_count']) assert.equal(p[key], ref[key]);
    for (const zone of zones) {
      for (const card of p[zone]) {
        assert.equal(card.owner, side, zone);
        if (!controls) assert.equal(card.usable, false);
      }
      if (zone !== 'hand') assert.equal(p[zone].length, ref[zone].length, zone);
    }
  }
  assert.deepEqual(v.attackers, raw.attackers);
  assert.equal(v.defender, raw.defender);
  for (const card of v.chain) {
    const original = raw.chain.find((c: any) => c.id === card.id);
    assert.equal(card.owner, local(original.owner));
  }
  if (controls) {
    assert.equal(v.step, raw.step);
    assert.deepEqual(v.buttons, raw.buttons);
    assert.deepEqual(v.options.map((c: any) => [c.id, c.owner]), raw.options.map((c: any) => [c.id, local(c.owner)]));
    if (v.pending) assert.equal(v.pending.owner, local(raw.pending.owner));
    assert.deepEqual(v.players[0].hand.map((c: any) => c.id), raw.players[seat].hand.map((c: any) => c.id));
  } else {
    assert.deepEqual([v.step, v.min, v.max, v.prompt, v.action, v.query, v.pending, v.buttons, v.options, v.suggested],
      [v.done ? 'done' : 'waiting', 0, 0, '', '', '', null, [], [], []]);
  }
  frames++;
}
async function checkTable(raw: any) {
  const first = !steps.has(raw.step);
  const before = first ? await save() : null;
  const a = await read(0, true);
  const b = await read(1, true);
  const closed = await read(2);
  const open = await read(2, true);
  verify(a, raw, 0, false);
  verify(b, raw, 1, false);
  verify(closed, raw, 2, false);
  verify(open, raw, 2, true);
  const policy = await run({ op: 'policy' });
  assert.deepEqual([policy.actor, policy.active, policy.winner], [raw.actor, raw.active, raw.winner]);
  assert.equal(policy.players[1 - policy.actor].hand.length, 0);
  assert.deepEqual(policy.events, []);
  assert.doesNotMatch(JSON.stringify(policy), /PRIVATE_|gamecardId|pendingQuery|sourceCardId|playerUid/);
  // Main-phase policy suggestions are independent of offline autoplay's
  // history of numeric commands. Both callers filter exact skills later.
  if (raw.step !== 'main') assert.deepEqual(policy.suggested, [a, b][raw.actor].suggested);
  for (const c of policy.options) {
    if (c.kind === 'activate' && c.cardId) assert.ok(Number.isInteger(c.skillIndex));
  }
  for (const side of [0, 1]) for (const zone of zones) {
    for (const card of policy.players[side][zone]) assert.equal(card.owner, side);
  }
  for (const side of [0, 1]) {
    const names = (p: any) => p.hand.map((c: any) => c.uniqueId);
    assert.deepEqual(names([a, b][side].players[0]), names(open.players[side]));
  }
  if (first) {
    assert.deepEqual(await read(2, 'true'), closed);
    assert.deepEqual(await read(1), b);
    assert.deepEqual(await save(), before, 'project changed the session or RNG at ' + raw.step);
    steps.add(raw.step);
  }
  return [a, b][raw.actor];
}

try {
  for (const order of ['first', 'second']) {
    let v = await run({ op: 'start', seed: 7, order, auto: false });
    const start = await checkTable(v);
    assert.equal(start.events[0], order === 'first' ? '我方先手。' : '对手先手。');
    assert.equal((await read(1)).events[0], order === 'first' ? '对手先手。' : '我方先手。');
    assert.equal((await read(2)).events[0], order === 'first' ? '甲方先手。' : '乙方先手。');
    v = await act(start, [start.options[0].id]);
    const second = await checkTable(v);
    assert.equal((await read(0)).mulliganHand.length, start.options.length);
    assert.deepEqual(second.mulliganHand, []);
    assert.deepEqual((await read(2, true)).mulliganHand, []);
    assert.equal(second.rawActor, 1);
    v = await act(second, []);
    assert.deepEqual((await read(1)).mulliganHand.map((c: any) => c.cardId), second.options.map((c: any) => c.cardId));
    assert.equal(v.active, order === 'first' ? 0 : 1);
    const ending = await act(await checkTable(v), [9999]);
    await checkTable(ending);
    assert.equal(ending.reason, 'SURRENDER');
    assert.equal((await read(1)).winner, v.actor);
    assert.equal((await read(1)).events.at(-1), v.actor ? '我方认输。' : '对手认输。');
  }

  // Drive a complete manual duel solely with the acting seat's projected commands.
  let duel = await run({ op: 'start', seed: 1, auto: false, order: 'second' });
  for (let i = 0; i < 450 && !duel.done; i++) duel = await act(await checkTable(duel));
  await checkTable(duel);
  assert.ok(duel.done && duel.reason !== 'SURRENDER');
  assert.ok(steps.has('payment') && steps.has('attack') && steps.has('defense'));

  const ref = '201000114:PR';
  let q = await run({ op: 'start', seed: 7, auto: false, order: 'first', practice: ref,
    deck: [ref, ...plain.slice(1)], opponent: plain });
  for (const ids of [[], [], [1]]) q = await act(await checkTable(q), ids);
  assert.equal(q.query, 'DECLARE_EFFECT_TARGET_MODE');
  const mode = await checkTable(q);
  for (const seat of [1, 2]) {
    const waiting = await read(seat);
    assert.ok(!JSON.stringify(waiting).includes(ref));
    assert.ok(!JSON.stringify(waiting).includes(mode.prompt));
  }
  q = await act(mode, [10000]);
  assert.equal(q.query, 'ACTIVATE_COST_RESOLVE');
  await checkTable(q);

  // A public back is actionable. Hidden exile and hand faces, engine IDs,
  // query labels and private history must still be stripped.
  const saved = await save();
  function fixture(data: any) {
    const s = data.save;
    const g = s.game;
    s.events.push('PRIVATE_LOG');
    s.practice = 'PRIVATE_PRACTICE';
    const p = g.players.B;
    const card = p.deck.pop();
    Object.assign(card, { cardlocation: 'EROSION_BACK', gamecardId: 'PRIVATE_BACK_ID', displayState: 'BACK_UPRIGHT' });
    p.erosionBack[0] = card;
    const exile = p.deck.pop();
    Object.assign(exile, { cardlocation: 'EXILE', displayState: 'FRONT_FACEDOWN', gamecardId: 'PRIVATE_EXILE_ID' });
    p.exile.push(exile);
    g.counterStack = [{ ownerUid: 'B', type: 'EFFECT', card }, { ownerUid: 'B', type: 'EFFECT', card: p.hand[0] }];
    g.pendingQuery = { id: 'PRIVATE_QUERY_ID', playerUid: 'A', type: 'SELECT_CARD', title: '请选择', description: '选择背面卡',
      minSelections: 1, maxSelections: 1, callbackKey: 'TEST', options: [card, exile, p.hand[0]].map(c =>
        ({ card: c, isMine: false, id: c.gamecardId, label: 'PRIVATE_LABEL', detail: 'PRIVATE_DETAIL' })) };
    return { op: 'resume', save: s };
  }
  const state = await ask(fixture(saved.js), saved.native && fixture(saved.native));
  const hidden = await checkTable(state.js);
  assert.equal(hidden.options.length, 3);
  for (const c of hidden.options.slice(1)) assert.deepEqual([c.type, c.cardId, c.ref, c.uniqueId], ['CHOICE', 0, '', '']);
  const exposedBack = hidden.options[0];
  assert(exposedBack.ref && exposedBack.faceDown && exposedBack.cardId > 0);
  assert.equal(exposedBack.cardId, hidden.players[1].back[0].id);
  for (const seat of [0, 1, 2]) {
    const p = (await read(seat)).players[seat === 1 ? 0 : 1];
    assert.equal(p.back[0].ref, exposedBack.ref);
    assert.equal(p.back[0].faceDown, true);
  }
  assert.equal((await run({ op: 'policy' })).players[1].back[0].ref, exposedBack.ref);
  assert.equal(hidden.players[1].exile[0].ref, '');
  for (const seat of [0, 1, 2]) assert.deepEqual((await read(seat, true)).chain, []);
  const frozen = await save();
  for (const seat of [null, undefined, '1', 3, -1, false]) {
    const request = { op: 'project', seat, openHands: true };
    const result = await dispatch(request);
    assert.ok(result.error);
    assert.deepEqual(Object.keys(result), ['error']);
    if (child && lines) {
      child.stdin.write(JSON.stringify(request) + '\n');
      assert.deepEqual(JSON.parse((await lines.next()).value), result);
    }
  }
  assert.deepEqual(await save(), frozen);

  // A physical hand source may support several links. Reconnecting while a
  // popped link asks a question must still expose only the same fourth card.
  // After the last link disappears the slot is private again, even on reload.
  function handLink(data: any, count: number) {
    const s = structuredClone(data.save);
    const g = s.game;
    const card = g.players.B.hand[3];
    const link = { type: 'EFFECT', card, ownerUid: 'B', timestamp: 1, handSourceId: card.gamecardId,
      linkNumber: 1, confrontationChainId: 'stable' };
    g.counterStack = count > 0 ? [link] : [];
    if (count === 2) {
      g.pendingStackResolution = { item: { ...link, linkNumber: 2 },
        outcome: { id: 1, order: 2, ownerUid: 'B', result: 'resolved' } };
    }
    return { op: 'resume', save: s };
  }
  for (const count of [2, 1, 0]) {
    const { js } = await ask(handLink(frozen.js, count), frozen.native && handLink(frozen.native, count));
    const mine = await checkTable(js);
    const exposed = mine.players[1].revealedHand;
    assert.equal(exposed.length, count ? 1 : 0);
    assert.equal(mine.chain.length, count);
    if (count) {
      assert.equal(exposed[0].slot, 3);
      assert.deepEqual(exposed[0].chainOrders, count === 2 ? [1, 2] : [1]);
      assert(mine.chain.every((c: any) => c.sourceZone === 'hand' && c.cardId === exposed[0].cardId));
    } else {
      assert.equal(mine.pending, null);
      assert.deepEqual((await read(1)).players[0].hand[3].chainOrders, []);
    }
  }

  // Optional triggers repeat the source name in the question and answers.
  // An unlabelled query may use its internal selection key as a fallback.
  function privateChoice(data: any, trigger: boolean) {
    const s = structuredClone(data.save);
    const q = s.game.pendingQuery;
    const id = s.game.players.B.exile[0].gamecardId;
    if (trigger) Object.assign(q, { type: 'ASK_TRIGGER', options: [], title: 'PRIVATE_TITLE',
      description: 'PRIVATE_DESCRIPTION', context: { sourceCardId: id }, callbackKey: 'TRIGGER_CHOICE' });
    else q.options = [{ id }];
    return { op: 'resume', save: s };
  }
  for (const trigger of [true, false]) {
    const state = await ask(privateChoice(frozen.js, trigger), frozen.native && privateChoice(frozen.native, trigger));
    const option = await checkTable(state.js);
    assert.equal(option.options.length, trigger ? 2 : 1);
    if (trigger) assert.ok(option.options.every((o: any) => o.desc === option.prompt));
  }

  // Search results must not encode the source deck's order in their labels,
  // positions or the numbers the client sends back.
  async function search(reverse: boolean) {
    function setup(data: any) {
      const s = structuredClone(data.save);
      const deck = s.game.players.A.deck;
      if (reverse) deck.reverse();
      s.game.pendingQuery.options = deck.map((card: any, i: number) => ({
        card, source: 'DECK', isMine: true, id: card.gamecardId, label: 'PRIVATE_SLOT_' + i, detail: 'PRIVATE_DETAIL'
      }));
      return { op: 'resume', save: s };
    }
    const { js } = await ask(setup(frozen.js), frozen.native && setup(frozen.native));
    return checkTable(js);
  }
  const normal = await search(false);
  const searched = await run({ op: 'policy' });
  assert.ok(normal.options.length > 20 && normal.options.every((c: any) => c.ref && c.cardId === 0));
  assert.deepEqual(await search(true), normal);
  assert.deepEqual(await run({ op: 'policy' }), searched);

  // 净化 (BT03-W14) lets each seat choose its own face-down erosion. Arrange
  // the prerequisites only, then use the normal play and effect callbacks.
  const purify = '201000138:U';
  let main = await run({ op: 'start', seed: 7, auto: false, order: 'first', practice: purify,
    deck: [purify, ...plain.slice(1)], opponent: plain });
  for (let i = 0; i < 2; i++) main = await act(main, []);
  const game = await save();
  function setupPurify(data: any) {
    const s = data.save;
    const g = s.game;
    g.turnCount = s.turn = 5;
    const p = g.players.A;
    for (let i = 0; i < 2; i++) {
      const white = p.deck.findIndex((c: any) => c.type === 'UNIT' && c.color === 'WHITE');
      assert.notEqual(white, -1);
      p.unitZone[i] = { ...p.deck.splice(white, 1)[0], cardlocation: 'UNIT', playedTurn: 1 };
    }
    for (let i = 0; i < 10; i++) p.exile.push({ ...p.deck.pop(), cardlocation: 'EXILE' });
    for (const player of [p, g.players.B]) {
      for (let i = 0; i < 2; i++) player.erosionBack[i] = { ...player.deck.pop(), cardlocation: 'EROSION_BACK', displayState: 'BACK_UPRIGHT' };
    }
    return { op: 'resume', save: s };
  }
  const { js: prepared } = await ask(setupPurify(game.js), game.native && setupPurify(game.native));
  const play = await checkTable(prepared);
  const story = play.options.find((o: any) => o.uniqueId === purify);
  assert.ok(story, play.prompt);
  const choosePlayer = await checkTable(await act(play, [story.id]));
  assert.equal(choosePlayer.query, 'EFFECT_RESOLVE');
  let chooseBack = await act(choosePlayer, [choosePlayer.options[1].id]);
  for (const side of [0, 1]) {
    const turn = await checkTable(chooseBack);
    assert.equal(turn.rawActor, side);
    assert.equal(turn.options.length, 2);
    for (const o of turn.options) {
      const live = turn.players[0].back.find((c: any) => c.slot === o.slot);
      assert(o.faceDown && o.cardId > 0 && o.ref && o.uniqueId);
      assert.deepEqual([o.cardId, o.ref, o.uniqueId], [live.id, live.ref, live.uniqueId]);
    }
    const selected = turn.options[1].cardId;
    chooseBack = await act(turn, [turn.options[1].id]);
    assert.equal(chooseBack.players[side].back_count, 1);
    assert.notEqual(chooseBack.players[side].back[0].id, selected);
    assert.equal(chooseBack.players[side].exile.length, side === 0 ? 11 : 1);
  }
  await checkTable(chooseBack);
  console.log('PASS P4 projections', child ? 'Node and native' : 'Node', frames, [...steps].join(', '));
} finally {
  child?.stdin.end();
  random.mock.restore();
  delete host.__getRng;
  delete host.__setRng;
}
