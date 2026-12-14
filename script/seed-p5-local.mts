// The P5 integration suite uses dedicated, disposable users on a local DB.
import * as maria from 'mariadb';
import bcrypt from 'bcryptjs';
import { strict as assert } from 'node:assert';
import { decodeDeckShareCode } from '../src/lib/deckShareCode';
import { clientCards } from '../server/client_card_index';
import { backfillOhrReleases } from '../server/ohr';
import { clientDeck } from '../server/client_library';

const { P5_DB_PASSWORD: password, CROSSPLAY_PASSWORD: login } = process.env;
assert(password && login, 'Set P5_DB_PASSWORD and CROSSPLAY_PASSWORD for the disposable database');
const db = maria.createPool({ host: '127.0.0.1', port: 33469, database: 'p5_test', user: 'root', password });
try {
  const [row] = await db.query('SELECT DATABASE() AS db, @@port AS port');
  assert.equal(row.db, 'p5_test');
  assert.equal(Number(row.port), 33469);
  const refs = decodeDeckShareCode('GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw', clientCards.map(c => c[0]));
  const marks = new Set(clientCards.filter(c => c[2]).map(c => c[0]));
  const mixed = refs.filter(id => !id.startsWith('102050090')).sort((a,b) =>
    Number(marks.has(a)) - Number(marks.has(b))).slice(0,47).concat(Array(3).fill('102050090:OHR'));
  const hash = await bcrypt.hash(login, 10);
  for (const user of ['p5alice','p5bob','p5test','p5guest']) {
    const time = Date.now();
    await db.query('INSERT IGNORE INTO users(id,username,display_name,password_hash,created_at) VALUES(?,?,?,?,?)',
      [user,user,user,hash,time]);
    const [account] = await db.query('SELECT username, password_hash FROM users WHERE id=?', [user]);
    assert(account?.username === user && await bcrypt.compare(login,account.password_hash), 'Fixture account conflict');
    for (const suffix of ['deck','ohr']) {
      if (suffix === 'ohr' && !['p5alice','p5guest'].includes(user)) continue;
      const id = user + suffix;
      const name = suffix === 'deck' ? '冒险家公会' : '赛利亚测试';
      const cards = (suffix === 'deck' ? refs : mixed).map(id => ({ id }));
      assert(clientDeck({ id,name,cards },0,{}).usable);
      await db.query('INSERT IGNORE INTO decks(id,user_id,name,cards,created_at,updated_at) VALUES(?,?,?,?,?,?)',
        [id,user,name,JSON.stringify(cards),time,time]);
    }
  }
  await backfillOhrReleases(db);
  console.log('P5 local test users ready');
} finally {
  await db.end();
}
