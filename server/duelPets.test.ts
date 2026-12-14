// node --import tsx --test server/duelPets.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClientBattle } from './clientBattle';
import { duelPetId, isDuelPetId, snapshotDuelPets } from './duelPets';
import { gameViewForViewer } from './gameView';
import { ServerGameService } from './ServerGameService';

const accounts = [
  { id: 'guest', display_name: '乙', favorite_pet_id: 'kelier' },
  { id: 'host', display_name: '甲', favorite_pet_id: 'sarara' }
];

test('accept only known pet IDs and default unrecognized saved values to 真理', () => {
  for (const id of ['truth', 'sarara', 'kelier']) {
    assert(isDuelPetId(id));
    assert.equal(duelPetId(id), id);
  }
  for (const id of [undefined, null, 1, '', 'other', ['truth'], {}]) {
    assert.equal(isDuelPetId(id), false);
    assert.equal(duelPetId(id), 'truth');
  }
});

test('match cosmetics follow each account across reversed seats and reconnects', async () => {
  const state = await ServerGameService.createMatchGameState('host', [], 'guest', []);
  const view = (uid: string) => new ClientBattle().view(JSON.parse(JSON.stringify(state)), uid)!;
  assert.deepEqual(view('guest').players.map(p => p.petId), ['truth', 'truth']);
  await snapshotDuelPets({ query: async () => accounts }, state);
  await snapshotDuelPets({ query: async () => assert.fail('already captured') }, state);
  assert.equal(state.players.host.displayName, 'Player 1');
  const web = gameViewForViewer(state, 'host')!;
  assert.equal(web.participantNames, undefined);
  assert.equal(web.players.host.petId, undefined);
  assert.equal(web.players.guest.petId, undefined);
  const host = view('host').players;
  assert.deepEqual(host.map(p => [p.uid, p.displayName, p.petId]),
    [['host', '甲', 'sarara'], ['guest', '乙', 'kelier']]);
  assert.deepEqual(view('guest').players.map(p => p.petId), ['kelier', 'sarara']);
});

test('a waiting sandbox skips its placeholder, then snapshots the actual guest and host', async () => {
  const state = await ServerGameService.createMatchGameState('SANDBOX_GUEST', [], 'host', []);
  state.mode = 'sandbox';
  await snapshotDuelPets({ query: async () => assert.fail('still waiting') }, state);
  state.playerIds[0] = 'guest';
  state.players.guest = { ...state.players.SANDBOX_GUEST, uid: 'guest', displayName: '客席' };
  delete state.players.SANDBOX_GUEST;
  await snapshotDuelPets({ query: async () => accounts }, state);
  assert.equal(state.players.guest.displayName, '客席');
  assert.equal(state.players.guest.petId, 'kelier');
  assert.equal(state.players.host.petId, 'sarara');
});

test('friend games wait for both decks and guests without a saved preference get 真理', async () => {
  const state = await ServerGameService.createMatchGameState('host', [], 'guest', []);
  state.mode = 'friend';
  const guest = state.players.guest;
  delete state.players.guest;
  await snapshotDuelPets({ query: async () => assert.fail('missing guest deck') }, state);
  state.players.guest = guest;
  await snapshotDuelPets({ query: async () => accounts.filter(row => row.id === 'host') }, state);
  assert.equal(state.players.host.petId, 'sarara');
  assert.equal(guest.petId, 'truth');
});

test('practice only loads the human profile and the bot always shows 真理', async () => {
  const state = await ServerGameService.createPracticeGameState([], 'host', '甲');
  await snapshotDuelPets({ query: async (_sql, ids) => {
    assert.deepEqual(ids, ['host']);
    return accounts;
  } }, state);
  const view = new ClientBattle().view(state, 'host')!;
  assert.deepEqual(view.players.map(p => p.petId), ['sarara', 'truth']);
});
