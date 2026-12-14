// node --import tsx script/test-p0-database.mts
// Requires the dedicated empty P0 schema behind the local tunnel. Never run initialization or seed scripts.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as mariadb from 'mariadb';
import type { Card, GameState } from '../src/types/game';

const root = fileURLToPath(new URL('../', import.meta.url));
const configFile = new URL('../build/p0-lab/db-check.json', import.meta.url);
const tables = [
  'users', 'games', 'ai_match_samples', 'decks', 'deck_square_posts', 'deck_square_likes',
  'user_cards', 'pack_history', 'ohr_grants', 'store_receipts', 'email_verification_codes', 'password_reset_codes',
  'bug_cup_registrations', 'bug_cup_matches'
];
const allowed = new Set([...tables, 'user_cards_before_migration', 'user_cards_migrated', 'p0_fixture']);
type Db = mariadb.Connection | mariadb.Pool;

class TestFailure extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new TestFailure(message);
}

function settings() {
  check(existsSync(configFile) && lstatSync(configFile).isFile(), 'Missing isolated P0 configuration');
  const c = JSON.parse(readFileSync(configFile, 'utf8').replace(/^\uFEFF/, ''));
  const suffix = /^p0_check_([a-z0-9]{8,16})$/.exec(c.DB_NAME)?.[1];
  check(c.DB_HOST === '127.0.0.1' && String(c.DB_PORT) === '34393' &&
    suffix && c.DB_USER === 'check' + suffix && typeof c.DB_PASSWORD === 'string' && c.DB_PASSWORD.length,
    'Refusing non-test target');
  return {
    host: '127.0.0.1', port: 34393, user: String(c.DB_USER), password: String(c.DB_PASSWORD),
    database: String(c.DB_NAME), connectTimeout: 6000
  };
}

async function verifyTarget(db: Db, config: ReturnType<typeof settings>, nonce?: string) {
  const [row] = await db.query("SELECT DATABASE() = ? AS db_ok, SUBSTRING_INDEX(CURRENT_USER(), '@', 1) = ? AS user_ok",
    [config.database, config.user]);
  check(row.db_ok && row.user_ok, 'Unexpected database or grant identity');
  if (nonce) {
    const owners = await db.query('SELECT 1 FROM p0_fixture WHERE nonce = ?', [nonce]);
    check(owners.length === 1, 'Test ownership check failed');
  }
}

async function tableNames(db: Db): Promise<string[]> {
  const rows = await db.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
  return rows.map((r: { name: string }) => r.name);
}

// Each stage starts a new Node process and a new application pool. No connection settings on the command line.
async function fixture(conn: mariadb.Connection, config: ReturnType<typeof settings>, stages: string[]) {
  check((await tableNames(conn)).length === 0, 'Refusing nonempty test schema');
  const nonce = randomBytes(16).toString('hex');
  await conn.query('CREATE TABLE p0_fixture (nonce CHAR(32) PRIMARY KEY)');
  await conn.query('INSERT INTO p0_fixture VALUES (?)', [nonce]);
  try {
    for (const stage of stages) {
      const result = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), stage], {
        cwd: root, windowsHide: true, timeout: 120_000, encoding: 'utf8',
        env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP,
          TMP: process.env.TMP, P0_FIXTURE: nonce, DOTENV_CONFIG_QUIET: 'true' }
      });
      // Do not forward driver diagnostics. Only our own short test messages may be displayed.
      const detail = result.stderr?.split(/\r?\n/).find(line => line.startsWith('P0 failure: '));
      check(result.status === 0, stage + ' failed' + (detail ? ' — ' + detail : ''));
      console.log('PASS ' + stage);
    }
  } finally {
    await verifyTarget(conn, config, nonce);
    const names = await tableNames(conn);
    check(names.every(name => allowed.has(name)), 'Unexpected table present, refusing cleanup');
    await conn.query('DROP TABLE ' + names.join(', '));
    check((await tableNames(conn)).length === 0, 'Test schema cleanup incomplete');
  }
}

async function run() {
  const config = settings();
  const conn = await mariadb.createConnection(config);
  try {
    await verifyTarget(conn, config);
    await fixture(conn, config, ['fresh', 'migrate-and-save', 'resume-cost', 'resume-counter']);
    await fixture(conn, config, ['unknown-card']);
    await fixture(conn, config, ['ambiguous-card']);
    await fixture(conn, config, ['adjusted-id']);
    console.log('PASS isolated schema returned to empty');
  } finally {
    await conn.end();
  }
}

async function schema(db: Db) {
  const names = await tableNames(db);
  check(tables.every(t => names.includes(t)) && !names.includes('user_cards_migrated'), 'Incomplete startup schema');
  const columns = await db.query('SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()');
  const keys = new Set(columns.map((row: { t: string; c: string }) => row.t + '.' + row.c));
  for (const key of ['users.email', 'users.session_version', 'games.created_at', 'games.updated_at',
    'deck_square_posts.tags', 'deck_square_posts.description', 'user_cards.quantity']) {
    check(keys.has(key), 'Missing column ' + key);
  }
  const indexes = await db.query("SELECT TABLE_NAME AS t, INDEX_NAME AS i, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols " +
    "FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND NON_UNIQUE = 0 GROUP BY TABLE_NAME, INDEX_NAME");
  check(indexes.some((r: any) => r.t === 'users' && r.i === 'uq_users_email' && r.cols === 'email'), 'Missing email uniqueness');
  check(indexes.some((r: any) => r.t === 'user_cards' && r.i === 'PRIMARY' && r.cols === 'user_id,card_id,rarity'), 'Inventory key mismatch');
}

async function legacyCards(db: Db, rawId: string) {
  await db.query('CREATE TABLE user_cards (id INT AUTO_INCREMENT PRIMARY KEY, user_id VARCHAR(50) NOT NULL, card_id VARCHAR(50) NOT NULL)');
  await db.query("INSERT INTO user_cards(user_id,card_id) VALUES ('a','103000334:ur'),('a','103000334:UR'),('a',?),('b','103000334:UR')", [rawId]);
}

async function downgradeEmptyTables(db: Db) {
  // These tables were just created by dbInit inside this fixture.
  await db.query('ALTER TABLE users DROP INDEX uq_users_email, DROP COLUMN email, DROP COLUMN session_version');
  await db.query('ALTER TABLE deck_square_posts DROP COLUMN tags, DROP COLUMN description');
  await db.query('ALTER TABLE games DROP COLUMN created_at, DROP COLUMN updated_at');
  await db.query("INSERT INTO games(id,state,status) VALUES ('legacy', '{\"turnCount\":7}', 0)");
  await db.query('DROP TABLE user_cards');
  await legacyCards(db, '103090329');
  await db.query("INSERT INTO user_cards(user_id,card_id) VALUES ('b','102050090')");
}

async function inventory(db: Db) {
  const cards = await db.query('SELECT user_id,card_id,rarity,quantity FROM user_cards ORDER BY user_id,card_id,rarity');
  const ids = cards.map((r: any) => [r.user_id, r.card_id, r.rarity, r.quantity].join(':'));
  check(ids.join(',') === 'a:103000334:UR:2,a:103090329:C:1,b:102050090:SR:1,b:103000334:UR:1', 'Inventory identity or quantity changed');
  const backup = await db.query('SELECT card_id FROM user_cards_before_migration ORDER BY id');
  check(backup.map((r: any) => r.card_id).join(',') === '103000334:ur,103000334:UR,103090329,103000334:UR,102050090', 'Missing original inventory');
  const [legacy] = await db.query("SELECT JSON_VALUE(state,'$.turnCount') AS turn_count FROM games WHERE id='legacy'");
  check(Number(legacy?.turn_count) === 7, 'Existing game lost during migration');
}

async function rejectedMigration(db: Db, dbInit: () => Promise<void>, id: string) {
  await legacyCards(db, id);
  const before = await db.query('SELECT * FROM user_cards ORDER BY id');
  let failed = false;
  try {
    await dbInit();
  } catch (error) {
    failed = error instanceof Error && /unique rarity/.test(error.message);
  }
  check(failed, 'Unresolvable rarity did not stop startup');
  const after = await db.query('SELECT * FROM user_cards ORDER BY id');
  check(JSON.stringify(before) === JSON.stringify(after), 'Failed migration changed original rows');
  const names = await tableNames(db);
  check(!names.includes('user_cards_migrated') && !names.includes('user_cards_before_migration'), 'Failed migration swapped inventory tables');
}

const matchId = 'p0_restored';
async function roundTrip(db: Db, stage: string) {
  const { initServerCardLibrary, SERVER_CARD_LIBRARY } = await import('../server/card_loader');
  const { ServerGameService: engine } = await import('../server/ServerGameService');
  await initServerCardLibrary();
  function card(id: string, gamecardId: string, cardlocation: Card['cardlocation']): Card {
    const source = SERVER_CARD_LIBRARY[id];
    check(source, 'Missing test card ' + id);
    return { ...source, gamecardId, cardlocation, effects: source.effects.map(effect => ({ ...effect })) };
  }
  async function answer(state: GameState, key: string, selection: string) {
    const q = state.pendingQuery;
    check(q?.callbackKey === key, 'Expected query ' + key);
    await engine.handleQueryChoice(state, q.playerUid, q.id, [selection]);
  }
  if (stage === 'migrate-and-save') {
    const state = await engine.createMatchGameState('a', [], 'b', []);
    Object.assign(state, { gameId: matchId, phase: 'MAIN', turnCount: 4, skipResolutionDelay: true });
    delete state.rps;
    for (const player of Object.values(state.players)) {
      player.mulliganDone = true;
      player.confrontationStrategy = 'ON';
      player.deck = Array.from({ length: 8 }, (_, i) => card('103090076', player.uid + i, 'DECK'));
    }
    const p = state.players.a;
    p.isTurn = true;
    p.hand = [card('203000096', 'ambush', 'HAND'), card('103000334', 'cost', 'HAND')];
    p.grave = [card('103090329', 'eagle', 'GRAVE'), card('103000334', 'target', 'GRAVE')];
    await engine.playCard(state, 'a', 'ambush', {});
    await answer(state, 'DECLARE_EFFECT_TARGETS', 'target');
    check(state.pendingQuery?.callbackKey === 'ACTIVATE_COST_RESOLVE', 'Cost was not pending before restart');
    const now = Date.now();
    await db.query('INSERT INTO games(id,state,status,created_at,updated_at) VALUES (?,?,0,?,?)',
      [matchId, JSON.stringify(state), now, now]);
    return;
  }

  const [stored] = await db.query('SELECT state,status,created_at,updated_at FROM games WHERE id=?', [matchId]);
  check(stored?.status === 0 && stored.updated_at >= stored.created_at, 'Missing active game or timestamps');
  const state: GameState = typeof stored.state === 'string' ? JSON.parse(stored.state) : stored.state;
  engine.hydrateGameState(state);
  const p = state.players.a;
  check(state.gameId === matchId && state.turnCount === 4 && state.players.b.confrontationStrategy === 'ON', 'Restart changed match state');
  if (stage === 'resume-cost') {
    check(state.pendingQuery?.context?.declaredTargets?.[0]?.gamecardId === 'target', 'Declared target missing after restart');
    await answer(state, 'ACTIVATE_COST_RESOLVE', 'cost');
    await answer(state, 'PLAY_CARD_PAYMENT', '{}');
    check(state.phase === 'COUNTERING' && state.priorityPlayerId === 'b', 'Counter window missing');
    const update = await db.query('UPDATE games SET state=?, updated_at=? WHERE id=? AND status=0',
      [JSON.stringify(state), Date.now(), matchId]);
    check(update.affectedRows === 1, 'Game update did not persist');
    return;
  }
  await engine.applyConfrontationStrategy(state);
  check(state.phase === 'COUNTERING' && state.priorityPlayerId === 'b' && state.counterStack.length === 1, 'Restored ON did not wait');
  await engine.passConfrontation(state, 'b');
  const ids = (cards: (Card | null)[]) => cards.filter(Boolean).map(c => c!.gamecardId).join(',');
  check(String(state.phase) === 'MAIN' && !state.pendingQuery && !state.counterStack.length, 'Chain did not resolve');
  check(ids(p.unitZone) === 'target' && ids(p.grave) === 'eagle,cost,ambush', 'Wrong copy revived or discarded');
  check(p.deck.length === 4 && ids(p.erosionFront) === 'a7,a6,a5,a4', 'Cost lost or paid twice');
}

async function child(stage: string, nonce: string) {
  check(/^[0-9a-f]{32}$/.test(nonce), 'Missing fixture marker');
  const config = settings();
  Object.assign(process.env, {
    DB_HOST: config.host, DB_PORT: String(config.port), DB_USER: config.user,
    DB_PASSWORD: config.password, DB_PASS: '', DB_NAME: config.database, DB_CONNECTION_LIMIT: '1'
  });
  // db.ts calls dotenv.config with process.cwd(). Keep project .env out of the import.
  process.chdir(fileURLToPath(new URL('.', import.meta.url)));
  check(!existsSync('.env'), 'Unexpected dotenv file in test working directory');
  const { pool, dbInit } = await import('../server/db');
  process.chdir(root);
  try {
    await verifyTarget(pool, config, nonce);
    if (stage === 'unknown-card' || stage === 'ambiguous-card' || stage === 'adjusted-id') {
      const id = stage === 'adjusted-id' ? '103000334:UR:adjusted' : stage === 'unknown-card' ? 'p0_unknown_card' : '102050085';
      await rejectedMigration(pool, dbInit, id);
      return;
    }
    check(['fresh', 'migrate-and-save', 'resume-cost', 'resume-counter'].includes(stage), 'Invalid test stage');
    await dbInit();
    await schema(pool);
    if (stage === 'fresh') {
      await downgradeEmptyTables(pool);
      return;
    }
    await inventory(pool);
    await roundTrip(pool, stage);
  } finally {
    await pool.end();
  }
}

try {
  if (process.argv[2]) await child(process.argv[2], process.env.P0_FIXTURE || '');
  else await run();
} catch (error: any) {
  const code = /^[A-Z0-9_]+$/.test(error?.code) ? error.code : 'unexpected error';
  console.error('P0 failure: ' + (error instanceof TestFailure ? error.message : code));
  process.exitCode = 1;
}
