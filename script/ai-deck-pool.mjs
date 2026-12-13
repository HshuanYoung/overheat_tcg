// Bundle locally with esbuild script/ai-deck-pool.mjs --bundle --platform=node
//   --target=node20 --format=esm --packages=external --outfile=build/p4/ai-deck-pool.mjs
// Run from /home/ubuntu/overheat-p4/auth with a new, private output path:
//   node ai-deck-pool.mjs --out /absolute/path/decks.json
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import * as mariadb from 'mariadb';
import { clientDeck } from '../server/client_library.ts';

class PoolError extends Error {}

export function stagingOptions(config) {
  // Same isolated DB naming convention as p4-test-users. Never fall back to
  // the server's default connection, environment overrides or a remote host.
  const suffix = /^p[04]_load_([a-z0-9]{8,16})$/.exec(config.DB_NAME)?.[1];
  if (!suffix || config.DB_HOST !== '127.0.0.1' || config.DB_USER !== 'load' + suffix || !config.DB_PASSWORD) {
    throw new PoolError('refusing non-staging database configuration');
  }
  return {
    socketPath: '/run/mysqld/mysqld.sock', database: config.DB_NAME,
    user: config.DB_USER, password: config.DB_PASSWORD, connectTimeout: 10000, queryTimeout: 30000,
  };
}

export async function readDeckPool(db, options) {
  await db.query('START TRANSACTION READ ONLY');
  try {
    const [identity] = await db.query(
      "SELECT DATABASE() = ? AND SUBSTRING_INDEX(CURRENT_USER(),'@',1) = ? AS ok",
      [options.database, options.user]);
    if (Number(identity?.ok) !== 1) throw new PoolError('unexpected staging connection');

    // Match the client library size limit. Do not fetch deck IDs, names,
    // accounts or inventory. Card ownership is independent of battle legality.
    const rows = db.queryStream(
      'SELECT CASE WHEN OCTET_LENGTH(cards) <= 262144 THEN cards END AS cards FROM decks');
    const unique = new Set();
    let scanned = 0, legal = 0;
    for await (const { cards } of rows) {
      scanned++;
      const deck = clientDeck({ id: 'ai', name: '', cards }, 0, {});
      if (!deck.usable) continue;
      legal++;
      // clientDeck resolves legacy IDs to the Web defaults and checks share
      // encoding. Sorting exact refs keeps copy counts, rarities and adjustments.
      unique.add(JSON.stringify(deck.cards.map(entry => entry.id).sort()));
    }
    // Independent of query order, including the order of decks in the pool.
    const decks = [...unique].sort().map(key => JSON.parse(key));
    return { decks, stats: { scanned, invalid: scanned - legal, duplicates: legal - decks.length, unique: decks.length } };
  } finally {
    await db.rollback();
  }
}

export function writeDeckPool(path, decks) {
  if (!decks.length) throw new PoolError('no legal decks found');
  writeFileSync(path, JSON.stringify({ decks }) + '\n', { flag: 'wx', mode: 0o600 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [flag, path, ...extra] = process.argv.slice(2);
    if (flag !== '--out' || !path || !isAbsolute(path) || !path.endsWith('.json') || extra.length) {
      throw new PoolError('usage: node ai-deck-pool.mjs --out /absolute/path/new-file.json');
    }
    if (process.platform !== 'linux' || process.getuid() === 0 || process.cwd() !== '/home/ubuntu/overheat-p4/auth') {
      throw new PoolError('run as the staging user in the P4 auth directory');
    }
    const options = stagingOptions(dotenv.parse(readFileSync('.env')));
    const db = await mariadb.createConnection(options);
    let result;
    try {
      result = await readDeckPool(db, options);
    } finally {
      await db.end();
    }
    writeDeckPool(path, result.decks);
    console.log(JSON.stringify(result.stats));
  } catch (error) {
    // Never log driver errors, raw rows, paths or credentials.
    console.error('Deck export failed:', error instanceof PoolError ? error.message :
      error?.code === 'EEXIST' ? 'output already exists' : 'operation failed');
    process.exitCode = 1;
  }
}
