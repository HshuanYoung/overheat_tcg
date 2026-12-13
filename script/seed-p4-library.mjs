// Run from the isolated staging auth directory. Pass two generated acceptance IDs
// as a JSON array on stdin. The script neither reads nor creates passwords.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { openTestDatabase, safeError, verify } from './p4-test-users.mjs';

const examples = [
  ['钢铁阵线', 'GihIjIjYGTovnjmfgpP_JeoLo_uA'],
  ['冒险者公会', 'GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw']
];
function deck(executable, name, code) {
  const text = execFileSync(executable, [], {input:code+'\n',encoding:'utf8',maxBuffer:8192}).trim();
  const [status,issue,...refs] = text.split(' ');
  verify(status==='OK' && issue==='valid' && refs.length===50, 'share code validation failed');
  const quantities = new Map();
  for (const ref of refs) {
    verify(/^\d{9}:[A-Z]{1,10}(:adjusted)?$/.test(ref), 'unexpected catalog format');
    const ownership = ref.replace(/:adjusted$/,'');
    quantities.set(ownership, (quantities.get(ownership)||0)+1);
  }
  return {name,cards:JSON.stringify(refs.map(id=>({id}))),quantities};
}

let db;
try {
  const [binary,...extra] = process.argv.slice(2);
  verify(binary && isAbsolute(binary) && !extra.length,'expected absolute path to overheat_share');
  const ids = JSON.parse(readFileSync(0,'utf8'));
  const run = /^p4t_([0-9a-f]{24})_1$/.exec(ids?.[0])?.[1];
  verify(Array.isArray(ids) && ids.length===2 && run && ids[1]==='p4t_'+run+'_2',
    'expected the two IDs of a single staging batch');
  const decks = examples.map(([name,code])=>deck(binary,name,code));
  db = await openTestDatabase();
  const tables = await db.query("SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('decks','user_cards')");
  verify(tables.length===2 && tables.every(t=>t.engine==='InnoDB'), 'transactional deck tables required');
  await db.beginTransaction();
  try {
    for (const [i,id] of ids.entries()) {
      const [row] = await db.query('SELECT username,email,role FROM users WHERE id=? FOR UPDATE',[id]);
      verify(row?.username==='p4t_'+run.slice(0,12)+'_'+(i+1) &&
        row.email===null && row.role.toLowerCase()==='user','unexpected acceptance user');
      for (const table of ['decks','user_cards']) {
        const existing = await db.query('SELECT 1 FROM '+table+' WHERE user_id=? LIMIT 1 FOR UPDATE',[id]);
        verify(!existing.length,'user already has a library, rolled back');
      }
      const {name,cards,quantities} = decks[i];
      const now = Date.now();
      await db.query('INSERT INTO decks(id,user_id,name,cards,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        [randomBytes(8).toString('hex'),id,name,cards,now,now]);
      await db.batch('INSERT INTO user_cards(user_id,card_id,rarity,quantity) VALUES (?,?,?,?)',
        Array.from(quantities,([key,count])=>[id,...key.split(':'),count]));
    }
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  }
  console.log('PASS two isolated decks with 50 owned cards each. Distinct faces:',
    decks.map(d=>d.quantities.size).join(', '));
} catch (error) {
  console.error('Acceptance library setup failed:',safeError(error));
  process.exitCode=1;
} finally {
  if (db) await db.end();
}
