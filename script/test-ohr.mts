// node --import tsx script/test-ohr.mts
// No server, account or MariaDB connection. Run the production transactions
// against a fresh in-memory database using SQLite's spelling for upserts.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { Pool, PoolConnection } from 'mariadb';
import { initServerCardLibrary, SERVER_CARD_LIBRARY as library } from '../server/card_loader';
import { getLiveCardVariations, legacyRarity } from '../server/card_inventory';
import { seedStarterResources } from '../server/registration';
import { backfillOhrReleases, onlineDeck } from '../server/ohr';
import { drawPacks, storePools, validatePurchase, purchasePacks } from '../server/store';
import { clientDeck, clientInventory } from '../server/client_library';
import { OHR_RELEASES, substituteUnownedOhr } from '../src/lib/ohr';
import { unpackStoreReceipt, recoverStoreOrder } from '../src/lib/storePacks';
import { getCardOwnershipKey } from '../src/lib/cardAdjustments';
import { getDeckCardIds, applyDeckEntrySkin } from '../src/lib/deckEntries';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { sandboxCardRef } from '../src/lib/sandboxCardRef';
import { getCardFace, getCardSkinUrl } from '../src/data/cardSkins';
import { duelCues } from '../src/hooks/useDuelAudio';
import { decodeDeckShareCode, encodeDeckShareCode } from '../src/lib/deckShareCode';

await initServerCardLibrary();
const pools = storePools(getLiveCardVariations());
const keys = OHR_RELEASES.map(r => r.cardId + ':OHR');
assert.deepEqual(OHR_RELEASES.map(({cardId, fileName}) => [cardId, fileName]), [
  ['101100096', '柯莉尔.png'], ['101140098', '丝梅特.png'], ['102050090', '赛利亚.png'],
  ['103000082', '萨拉拉.png'], ['104010124', '风花.png'], ['105110115', '真理.png'],
]);
for (const { cardId } of OHR_RELEASES) assert.equal(legacyRarity(getLiveCardVariations(), cardId), 'SR');
assert.equal(legacyRarity(getLiveCardVariations(), '102050085'), undefined);
assert.equal(legacyRarity(getLiveCardVariations(), 'unknown'), undefined);
const adjusted = '102050090:OHR:adjusted';
for (const key of [...keys, adjusted]) {
  const sr = library[key.replace(':OHR', ':SR')];
  assert.equal(library[key].id, sr.id);
  assert.equal(library[key].rarity, 'OHR');
  assert.equal(library[key].fullName, sr.fullName);
  assert.deepEqual([library[key].acValue, library[key].power, library[key].damage], [sr.acValue, sr.power, sr.damage]);
  assert.deepEqual(library[key].effects.map(e => e.id), sr.effects.map(e => e.id));
  assert.equal(getCardOwnershipKey(library[key]), key.replace(':adjusted', ''));
  assert.equal(library[sr.id].rarity, 'SR');
  const ordinary = applyDeckEntrySkin(sr, { id: sr.uniqueId, skinEnabled: true });
  assert.equal(getCardSkinUrl(ordinary), undefined);
  assert.equal(getCardFace(ordinary), '/pics/' + sr.id + '.jpg');
  assert.equal(getCardFace({ ...library[key], skinEnabled: false, imageUrl: 'stale' }),
    '/pics/ohr/' + OHR_RELEASES.find(r => r.cardId === sr.id)!.fileName);
}
const refs = getLiveCardVariations().map(c => c.uniqueId);
const starter = decodeDeckShareCode('GihIjIjYAl8uKH2gEywlFmGYAA', refs);
const mixed = [adjusted, '102050090:SR:adjusted', adjusted, '102050090:SR:adjusted', ...starter.slice(4)];
const fromPost = getDeckCardIds(JSON.parse(JSON.stringify(mixed.map(id => ({ id, skinEnabled: true })))));
assert.deepEqual(fromPost, mixed);
assert.deepEqual(decodeDeckShareCode(encodeDeckShareCode(fromPost, refs), refs), [...mixed].sort());
assert.ok(clientDeck({ id: 'square', name: 'copy', cards: fromPost }, 0, {}).usable);
assert.equal(clientDeck({ id: 'square', name: 'copy', cards: [...fromPost.slice(0, 49), adjusted] }, 0, {}).usable, false);
assert.equal(clientDeck({ id: 'square', name: 'copy', cards: ['102050090:OHR', ...fromPost.slice(1)] }, 0, {}).usable, false);
assert.equal(sandboxCardRef({ id: '102050090', rarity: 'ohr', adjustmentVersion: 'adjusted' }), adjusted);
assert.equal(sandboxCardRef({ cardRef: '102050090:ohr:adjusted' }), adjusted);
assert.equal(sandboxCardRef({ id: '102050090', skinEnabled: true }), '102050090');
const setup = { displayName: 'local', hand: Array(7).fill({ cardRef: adjusted }), deck: [], exile: [], grave: [],
  itemZone: [], erosionFront: [], erosionBack: [], unitZone: [keys[0], '101100096:SR', adjusted].map(cardRef => ({ cardRef })) };
const sandbox = createSandboxGameState({ gameId: 'local', playerUid: 'player', playerName: 'local',
  opponentUid: 'BOT_PLAYER', opponentName: 'other', sandbox: { version: 1, turnCount: 1, currentTurn: 'player',
    phase: 'MAIN', players: { player: JSON.parse(JSON.stringify(setup)), opponent: { ...setup, unitZone: [] } } } });
assert.equal(sandbox.players.player.hand.filter(c => c.uniqueId === adjusted).length, 7);
const illustrated = sandbox.players.player.unitZone.filter(c=>c && getCardSkinUrl(c));
assert.deepEqual(illustrated.map(c=>c!.uniqueId),[keys[0],adjusted]);
for(const c of illustrated) {
  const card={ref:c!.id,rarity:c!.rarity,name:c!.fullName};
  const center={zone:'center' as const,owner:0,index:0};
  assert.deepEqual(duelCues({kind:'play',seq:1,from:{...center,zone:'hand'},to:center,ms:3000,card}),[['play',0]]);
  for(const first of [true,false]) {
    assert.deepEqual(duelCues({kind:'enter',seq:2,from:center,to:{...center,zone:'unit'},ms:800,first,card}),[['land',640]]);
  }
}
assert.deepEqual(pools.bonus.map(c => c.uniqueId).sort(), keys);
assert.deepEqual(substituteUnownedOhr(keys, {}), keys.map(key => key.replace(':OHR', ':SR')));
assert.deepEqual(substituteUnownedOhr([keys[0], adjusted, adjusted, '105110115:SR'], { '102050090:OHR': 1 }),
  ['101100096:SR', adjusted, '102050090:SR:adjusted', '105110115:SR']);
const list = clientDeck({ id: '1', name: 'OHR', cards: [adjusted, adjusted, '102050090:SR:adjusted'] }, 0,
  clientInventory([{ card_id: '102050090', rarity: 'OHR', quantity: 1 }]));
assert.equal(list.missingCount, 2);
assert.equal(list.ohrReplacementCount, 1);

const order = validatePurchase({ packType: 'basic', count: 10, requestId: 'order-12345' });
assert.deepEqual(recoverStoreOrder(JSON.stringify(order)), order);
assert.equal(recoverStoreOrder('{}'), null);
for (const count of [0, -1, '10', 1.5, 2, 51, Infinity, NaN, null]) {
  assert.throws(() => validatePurchase({ ...order, count }));
}
assert.throws(() => validatePurchase({ ...order, packType: 'free' }));
assert.throws(() => validatePurchase({ ...order, requestId: '' }));
const pity = { totalPacks: 49, packsSinceSR: 9, packsSinceUR: 49 };
const sample = (bonus: number) => (max: number) => max === 1000 ? bonus : max === 100 ? 99 : 0;
const none = drawPacks(pools, order, pity, {}, sample(1), true);
const full = drawPacks(pools, order, pity, Object.fromEntries(keys.map(key => [key, 3])), sample(0), true);
assert.deepEqual(full.packs.map(p => p.slice(0, 5)), none.packs);
assert.equal(full.packsSinceSR, 9);
assert.equal(full.packsSinceUR, 9);
assert.equal(full.totalPacks, 59);
assert.deepEqual(full.packs.slice(0, keys.length).map(p => p[5].uniqueId).sort(), keys);
assert.ok(full.packs.every(p => p.length === 6 && p[5].rarity === 'OHR'));
assert.deepEqual(drawPacks(pools, order, pity, {}, sample(0), false), none);
const prize = drawPacks(pools, { ...order, packType: 'prize' }, pity, {}, max => {
  assert.notEqual(max, 1000); return 0;
}, true);
assert.ok(prize.packs.every(p => p.length === 1 && p[0].rarity === 'PR'));
assert.deepEqual({ ...prize, packs: undefined }, { ...pity, packs: undefined });
const one = { ...order, count: 1 };
let hits = 0;
for (let i = 0; i < 1000; i++) hits += drawPacks(pools, one, pity, {}, sample(i), true).packs[0].length - 5;
assert.equal(hits, 1);
assert.ok(drawPacks(pools, { ...order, count: 50 }, pity, {}, sample(0), true).packs.length === 50);
const atFour = Object.fromEntries(keys.map(key => [key, 4]));
let position = 0;
const twoHits = drawPacks(pools, order, pity, { ...atFour, '102050090:OHR': 3, '105110115:OHR': 3 },
  size => size === 1000 ? ([3, 8].includes(++position) ? 0 : 1) : sample(1)(size), true);
assert.equal(position, 10);
assert.equal(twoHits.packs.flat().length, 52);
assert.deepEqual(twoHits.packs.map(p => p.length), [5,5,6,5,5,5,5,6,5,5]);
assert.deepEqual(twoHits.packs.flatMap(pack => pack.slice(5).map(p => p.uniqueId)), ['102050090:OHR', '105110115:OHR']);
assert.equal(drawPacks(pools, one, pity, atFour, sample(0), true).packs[0].length, 6);
assert.equal(drawPacks(pools, one, { ...pity, totalPacks: 999 }, atFour, sample(1), true).packs[0].length, 5);

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, coins INTEGER, card_crystals INTEGER);
  CREATE TABLE ohr_grants(user_id TEXT,card_id TEXT, PRIMARY KEY(user_id,card_id));
  CREATE TABLE user_cards(user_id TEXT,card_id TEXT,rarity TEXT,quantity INTEGER, PRIMARY KEY(user_id,card_id,rarity));
  CREATE TABLE pack_history(user_id TEXT PRIMARY KEY,total_packs INTEGER,packs_since_sr INTEGER,packs_since_ur INTEGER);
  CREATE TABLE store_receipts(user_id TEXT,request_id TEXT,pack_type TEXT,pack_count INTEGER,response TEXT, PRIMARY KEY(user_id,request_id));
  INSERT INTO users VALUES ('old',100,4), ('new',10,3);
  INSERT INTO user_cards VALUES ('old','102050090','OHR',2), ('old','101100096','SR',7);
  INSERT INTO ohr_grants VALUES ('old','102050090');`);
const query = async (sql: string, params: (string|number)[]) => {
  const converted = sql.replace(/ FOR UPDATE/g, '').replace('ON DUPLICATE KEY UPDATE', 'ON CONFLICT DO UPDATE SET')
    .replace(/VALUES\((\w+)\)/g, 'excluded.$1');
  return db.prepare(converted).all(...params);
};
const conn = { query, beginTransaction: () => db.exec('BEGIN'), commit: () => db.exec('COMMIT'),
  rollback: () => db.exec('ROLLBACK'), release() {} } as unknown as PoolConnection;
const pool = { query, getConnection: () => conn } as unknown as Pool;
const quantity = (id: string, user = 'old', rarity = 'OHR') =>
  db.prepare('SELECT quantity FROM user_cards WHERE user_id=? AND card_id=? AND rarity=?').get(user, id, rarity)?.quantity;
const state = () => ['users', 'ohr_grants', 'user_cards', 'pack_history', 'store_receipts']
  .map(table => db.prepare('SELECT * FROM ' + table).all());
process.env.OHR_DROPS_ENABLED = '1';
process.env.OHR_GIFTS_ENABLED = '0';
await backfillOhrReleases(pool);
assert.equal(quantity('101100096'), undefined);
process.env.OHR_GIFTS_ENABLED = '1';
db.exec(`INSERT INTO user_cards VALUES ('old','105110115','OHR',1);
  CREATE TRIGGER reject_gift BEFORE INSERT ON ohr_grants WHEN NEW.card_id='105110115'
  BEGIN SELECT RAISE(ABORT,'gift rollback'); END;`);
const beforeGifts = state();
await assert.rejects(backfillOhrReleases(pool), /gift rollback/);
assert.deepEqual(state(), beforeGifts);
db.exec('DROP TRIGGER reject_gift');
for (let i = 0; i < 2; i++) {
  await conn.beginTransaction();
  await seedStarterResources(conn, 'new');
  await conn.commit();
  await backfillOhrReleases(pool);
}
for (const { cardId } of OHR_RELEASES) {
  assert.equal(quantity(cardId, 'new'), 1);
  assert.equal(quantity(cardId, 'new', 'SR'), 4);
  assert.equal(quantity(cardId), ['102050090', '105110115'].includes(cardId) ? 2 : 1);
}
assert.equal(quantity('101100096', 'old', 'SR'), 7);
const pairs = keys.flatMap(key => [library[key], library[key]]);
const afterStockCheck = await onlineDeck(pool, 'new', pairs);
assert.deepEqual(afterStockCheck.map(c => c.uniqueId), keys.flatMap(key => [key, key.replace(':OHR', ':SR')]));
assert.ok(pairs.every(c => c.rarity === 'OHR'));
const saved = Array(4).fill(library[adjusted]);
const playable = await onlineDeck(pool, 'old', saved);
assert.deepEqual(playable.map(c => c.rarity), ['OHR', 'OHR', 'SR', 'SR']);
assert.ok(saved.every(c => c.uniqueId === adjusted));
assert.equal(playable[3].uniqueId, '102050090:SR:adjusted');
db.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON store_receipts BEGIN SELECT RAISE(ABORT,'rollback'); END;`);
const before = state();
await assert.rejects(purchasePacks(pool, 'old', order, pools, sample(0)), /rollback/);
assert.deepEqual(state(), before);
db.exec('DROP TRIGGER reject_receipt');
let roll = 0;
const result = await purchasePacks(pool, 'old', order, pools,
  limit => limit === 1000 ? ([0, 5].includes(roll++) ? 0 : 1) : sample(1)(limit));
assert.equal(result.cards.length, 52);
assert.equal(result.newCoins, 0);
assert.equal(result.packs[9][4].rarity, 'SR');
assert.deepEqual(unpackStoreReceipt(result, order), unpackStoreReceipt({ cards: result.cards }, order));
assert.deepEqual(result.packs.map(p => p.length), [6, 5, 5, 5, 5, 6, 5, 5, 5, 5]);
const after = state();
assert.deepEqual(await purchasePacks(pool, 'old', order, pools, () => assert.fail('reroll')), result);
await assert.rejects(purchasePacks(pool, 'old', one, pools), /编号/);
await assert.rejects(purchasePacks(pool, 'old', { ...one, requestId: 'different-id' }, pools), /金币/);
assert.deepEqual(state(), after);
assert.equal((await purchasePacks(pool, 'new', one, pools, sample(1))).newCoins, 0);
// Add a test-only future release to this process, leaving the shipped manifest unchanged.
const releases = OHR_RELEASES as unknown as Array<{ cardId: string; fileName: string; baseRarity: string }>;
const prior = keys.map(key => quantity(key.split(':')[0]));
releases.push({ cardId: '999900001', fileName: 'fixture.png', baseRarity: 'SR' });
try {
  db.exec("INSERT INTO user_cards VALUES ('old','999900001','OHR',2); INSERT INTO users VALUES ('after',500,0)");
  await conn.beginTransaction();
  await seedStarterResources(conn, 'after');
  await conn.commit();
  await backfillOhrReleases(pool);
  await backfillOhrReleases(pool);
  assert.equal(quantity('999900001'), 3);
  assert.equal(quantity('999900001', 'new'), 1);
  for (const r of releases) assert.equal(quantity(r.cardId, 'after'), 1);
  assert.deepEqual(keys.map(key => quantity(key.split(':')[0])), prior);
  process.env.OHR_GIFTS_ENABLED = '0';
  process.env.OHR_DROPS_ENABLED = '0';
  const stopped = state();
  await backfillOhrReleases(pool);
  assert.equal(drawPacks(pools, one, pity, {}, sample(0)).packs[0].length, 5);
  assert.deepEqual(state(), stopped);
} finally {
  releases.pop();
}
db.close();
console.log('PASS OHR releases, mixed printing limits, independent drops, pity, grouped packs, transaction rollback and replay');
