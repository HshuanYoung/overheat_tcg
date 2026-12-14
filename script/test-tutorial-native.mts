// node --import tsx script/test-tutorial-native.mts build/tutorial/native-cli/overheat_full.exe
// Build the overheat_full target from native/ with the same rules as the client.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dispatch } from '../native/full/driver';
import { initServerCardLibrary } from '../server/card_loader';

const saves = JSON.parse(readFileSync('client/godot/tutorial_presets.json', 'utf8'));
assert.deepEqual(Object.keys(saves), ['1', '2', '3', '4', '5', '6', '7']);
await initServerCardLibrary();
const cli = spawn(process.argv[2] || 'build/tutorial/native-cli/overheat_full.exe', [], {
  windowsHide: true, stdio: ['pipe', 'pipe', 'inherit']
});
await once(cli, 'spawn');
const lines = createInterface({ input: cli.stdout })[Symbol.asyncIterator]();
let checks = 0;
async function ask(request: object, step: string) {
  cli.stdin.write(JSON.stringify(request) + '\n');
  const line = await lines.next();
  assert(!line.done, 'Native session stopped');
  const value = JSON.parse(line.value);
  assert(!value.luaError, value.luaError);
  assert.equal(value.error, '', value.error);
  assert.equal(value.step, step);
  assert.equal(value.actor, 0);
  const reference = await dispatch(request);
  assert.deepEqual(value, JSON.parse(JSON.stringify(reference)), 'Native and reference views differ at ' + step);
  checks++;
  return value;
}
function load(id: number) {
  assert.equal(saves[id].auto, true);
  return ask({ op: 'resume', save: saves[id] }, id === 6 ? 'erosion' : 'main');
}
function act(view: any, step: string, kind?: string, ref?: string) {
  const ids: number[] = [];
  if (kind) {
    const matches = [...view.options, ...view.buttons].filter(o => o.kind === kind && (!ref || o.ref === ref));
    assert.equal(matches.length, 1, 'Expected one ' + kind + ' ' + (ref || '') + ' in ' + view.step);
    ids.push(matches[0].id);
  }
  return ask({ op: 'act', revision: view.revision, ids }, step);
}
function find(cards: any[], ref: string) {
  const result = cards.find(c => c.ref === ref);
  assert(result, 'Missing card ' + ref);
  return result;
}
function attack(view: any, ref: string, step = 'main') {
  return act(view, 'attack', 'battle').then(attacking => act(attacking, step, 'attack', ref));
}

try {
  const survivor = find((await load(1)).players[0].hand, '103100132');
  assert.deepEqual([survivor.type, survivor.colorReq, survivor.cost, survivor.power, survivor.damage],
    ['UNIT', { GREEN: 1 }, 2, 2000, 2]);
  assert.match(survivor.desc, /不会被效果破坏/);

  const payment = await act(await load(2), 'payment', 'play', '103090076');
  assert.equal(payment.payment.remaining, 2);
  const paid = (await act(payment, 'main', 'tap', '103090329')).players[0];
  assert(find(paid.units, '103090329').exhausted);
  assert(find(paid.units, '103090076'));
  assert.deepEqual([paid.hand_count, paid.deck_count, paid.front.length], [0, 3, 1]);
  // Raw legal alternatives must remain possible outside the tutorial UI.
  const direct = await act(await load(2), 'payment', 'play', '103090076');
  const untapped = (await act(direct, 'main')).players[0];
  assert(!find(untapped.units, '103090329').exhausted);
  assert.deepEqual([untapped.deck_count, untapped.front.length], [2, 2]);

  const query = await act(await load(3), 'query', 'activate', '102060191');
  assert.equal(query.callbackKey, 'DECLARE_EFFECT_TARGETS');
  assert(find(query.options, '102060191')); // The guide must exclude self-targeting.
  const cast = await act(query, 'main', 'query', '103090076');
  assert.equal(cast.chain.length, 0);
  assert(find(cast.players[0].units, '102060191').exhausted);
  const buffed = find(cast.players[0].units, '103090076');
  assert.deepEqual([buffed.power, buffed.damage], [3000, 2]);

  const free = await attack(await load(4), '102050240', 'counter');
  assert.equal(free.phaseKey, 'BATTLE_FREE');
  assert(find(free.options, '202000054'));
  assert.deepEqual(free.attackers, [find(free.players[0].units, '102050240').id]);
  const hit = await act(free, 'main', 'pass');
  assert.equal(hit.players[1].front.length, 1);
  const defending = await act(hit, 'defense', 'end');
  assert.deepEqual(defending.attackers, [find(defending.players[1].units, '105110348').id]);
  const block = await act(defending, 'counter', 'defend', '102050356');
  assert.equal(block.defender, find(block.players[0].units, '102050356').id);
  const after = await act(block, 'main', 'pass');
  assert.equal(after.players[1].units.length, 0);
  assert(find(after.players[1].grave, '105110348'));
  assert(find(after.players[0].units, '102050356'));

  const fifth = await load(5);
  assert.equal(fifth.players[1].goddess, false);
  const first = await attack(fifth, '101130233');
  const second = await attack(first, '102050240');
  for (const [view, deck, grave] of [[first, 3, 0], [second, 1, 2]]) {
    const p = view.players[1];
    assert.deepEqual([view.done, p.goddess, p.back_count, p.front.length, p.deck_count, p.grave_count],
      [false, true, 9, 1, deck, grave]);
  }

  const sixth = await load(6);
  const all = (await act(sixth, 'main')).players[0];
  assert.deepEqual([all.front.length, all.hand_count, all.grave_count, all.back_count, all.deck_count], [0, 0, 2, 0, 4]);
  const retry = await load(6);
  assert.deepEqual(retry, sixth, 'Second round must replay the identical board');
  const kept = (await act(retry, 'main', 'recover', '103090076')).players[0];
  assert.deepEqual([kept.front.length, kept.hand_count, kept.grave_count, kept.back_count, kept.deck_count], [0, 1, 1, 1, 3]);
  assert.equal(kept.hand[0].ref, '103090076');
  assert.equal(kept.grave[0].ref, '103090329');

  const final = await load(7);
  assert.equal(final.players[1].deck_count, 1);
  assert.equal(find(final.players[0].units, '103090076').damage, 2);
  const won = await attack(final, '103090076', 'done');
  assert.deepEqual([won.done, won.winner, won.reason], [true, 0, 'DECK_OUT_BATTLE_DAMAGE']);
  assert.deepEqual(await load(7), final, 'Replay must start from a fresh chapter');
  console.log('PASS 7 chapters, both erosion routes, normal payment alternative and chapter replay,',
    checks, 'native/reference views, pack', saves[1].packVersion);
} finally {
  cli.stdin.end();
}
