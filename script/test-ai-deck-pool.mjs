// node --import tsx script/test-ai-deck-pool.mjs (Node 24, in-memory SQLite)
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { clientCards } from '../server/client_card_index.ts';
import { decodeDeckShareCode, encodeDeckShareCode } from '../src/lib/deckShareCode.ts';
import { readDeckPool, stagingOptions, writeDeckPool } from './ai-deck-pool.mjs';

const config = {
  DB_NAME: 'p0_load_decktest', DB_USER: 'loaddecktest', DB_HOST: '127.0.0.1', DB_PASSWORD: 'fixture',
};
const options = stagingOptions(config);
assert.equal(options.socketPath, '/run/mysqld/mysqld.sock');
assert.equal(stagingOptions({ ...config, DB_NAME: 'p4_load_decktest' }).user, config.DB_USER);
for (const override of [{ DB_NAME: 'overheat' }, { DB_HOST: 'remote' }, { DB_USER: 'root' }, { DB_PASSWORD: '' }]) {
  assert.throws(() => stagingOptions({ ...config, ...override }), /refusing non-staging/);
}

const catalog = clientCards.map(([ref]) => ref);
const filler = clientCards.filter(([ref, , mark]) => !mark && ref.startsWith('101')).slice(0, 12)
  .flatMap(([ref]) => Array(4).fill(ref));
const original = '102050090:SR', adjusted = original + ':adjusted';
const normal = '102050085:U', promo = '102050085:PR';
const sample = [original, normal, ...filler];
const distinct = [sample, [adjusted, normal, ...filler], [original, promo, ...filler],
  [normal, normal, ...filler], [normal, promo, ...filler]];
const duplicate = sample.toReversed().map(id => ({ id, skinEnabled: true, note: 'ignore' }));
const marked = clientCards.filter(([, , mark]) => mark).slice(0, 11).map(([ref]) => ref);
const invalid = [
  null, {}, sample.slice(1), [...sample, normal], [null, normal, ...filler],
  ['999999999:U', normal, ...filler], [original, adjusted, ...filler],
  [filler[0], normal, ...filler], [...marked, ...filler.slice(0, 39)],
  [{ id: original, note: 'x'.repeat(262144) }, normal, ...filler],
];

const sql = new DatabaseSync(':memory:');
let identityOK = false, reads = 0;
// Emulate only MariaDB's transaction and connection metadata. The actual
// export query must work with just the cards column in a read-only DB.
const db = {
  query(statement, params) {
    if (statement === 'START TRANSACTION READ ONLY') return sql.exec('BEGIN');
    assert.equal(statement, "SELECT DATABASE() = ? AND SUBSTRING_INDEX(CURRENT_USER(),'@',1) = ? AS ok");
    assert.deepEqual(params, [config.DB_NAME, config.DB_USER]);
    return [{ ok: Number(identityOK) }];
  },
  queryStream(statement) {
    reads++;
    return sql.prepare(statement).iterate();
  },
  rollback() { sql.exec('ROLLBACK'); },
};
let result;
try {
  sql.exec('CREATE TABLE decks(cards TEXT)');
  const insert = sql.prepare('INSERT INTO decks VALUES (?)');
  for (const cards of [...invalid, ...distinct, duplicate,
    ['102050090', '102050085', ...filler], [{ id: original, uniqueId: adjusted }, normal, ...filler]]) {
    insert.run(JSON.stringify(cards));
  }
  insert.run('{broken json');
  sql.exec('PRAGMA query_only=ON');
  await assert.rejects(readDeckPool(db, options), /unexpected staging connection/);
  assert.equal(reads, 0);
  identityOK = true;
  result = await readDeckPool(db, options);
  assert.deepEqual(result.stats, { scanned: 19, invalid: 11, duplicates: 3, unique: 5 });
  const sorted = distinct.map(cards => cards.toSorted()).sort();
  assert.deepEqual(result.decks, sorted);
  for (const deck of result.decks) {
    assert.deepEqual(decodeDeckShareCode(encodeDeckShareCode(deck, catalog), catalog).sort(), deck);
  }
  sql.exec('PRAGMA reverse_unordered_selects=ON');
  assert.deepEqual(await readDeckPool(db, options), result);
  assert.equal(sql.isTransaction, false);
} finally {
  sql.close();
}

const dir = mkdtempSync(join(tmpdir(), 'ai-pool-'));
const file = join(dir, 'pool.json');
try {
  assert.throws(() => writeDeckPool(file, []), /no legal decks/);
  assert.equal(existsSync(file), false);
  writeDeckPool(file, result.decks);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.throws(() => writeDeckPool(file, [sample]), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { decks: result.decks });
} finally {
  if (existsSync(file)) unlinkSync(file);
  rmdirSync(dir);
}
console.log('PASS staging isolation, read-only projection, Web legality, exact deck deduplication and private output');
