// Run only in the isolated staging checkout (its .env and local MariaDB socket).
// node script/p4-test-users.mjs create /tmp/p4-pair-<unique>.json
// node script/p4-test-users.mjs revoke /tmp/p4-pair-<unique>.json
// Revoke also accepts a benchmark's recovery file if a hard stop prevented cleanup.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync,
  openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as mariadb from 'mariadb';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

// Only these deliberately constructed messages are safe for reports. MariaDB,
// HTTP parser and JSON exceptions can include sensitive input in their messages.
export class TestError extends Error {}
export function verify(ok, message) {
  if (!ok) throw new TestError(message);
}
export function safeError(error) {
  if (error instanceof TestError) return error.message;
  const code=error?.code;
  return typeof code==='string' && /^(?:ER_[A-Z_]+|E[A-Z]{2,20})$/.test(code) ? code : 'operation failed';
}

export async function openTestDatabase() {
  verify(process.platform==='linux' && process.getuid()>0,'Linux staging user required');
  const cfg=dotenv.parse(readFileSync('.env'));
  const suffix=/^p[04]_load_([a-z0-9]{8,16})$/.exec(cfg.DB_NAME)?.[1];
  verify(suffix && cfg.DB_HOST==='127.0.0.1' && cfg.DB_USER==='load'+suffix && cfg.DB_PASSWORD,
    'refusing non-isolated database configuration');
  const db=await mariadb.createConnection({
    socketPath:'/run/mysqld/mysqld.sock', user:cfg.DB_USER, password:cfg.DB_PASSWORD,
    database:cfg.DB_NAME, connectTimeout:10000, queryTimeout:15000
  });
  try {
    const [row]=await db.query("SELECT DATABASE() AS db, SUBSTRING_INDEX(CURRENT_USER(),'@',1) AS account");
    verify(row.db===cfg.DB_NAME && row.account===cfg.DB_USER,'unexpected database or account');
    const [table]=await db.query("SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users'");
    verify(table?.engine==='InnoDB','transactional users table required');
    const [lock]=await db.query('SELECT GET_LOCK(?,0) AS acquired',[cfg.DB_NAME+':p4-test-users']);
    verify(Number(lock.acquired)===1,'another identity test is active');
    return db; // The session lock is released by db.end().
  } catch (error) {
    await db.end();
    throw error;
  }
}

const hex=n=>randomBytes(n).toString('hex');
const slots=n=>Array(n).fill('?').join(',');
const guestNames=Array.from({length:100},(_,i)=>'guest'+(i+1));
const username=(kind,run,i)=>kind==='g'?'guest'+i:'p4t_'+run.slice(0,12)+'_'+i;
const testId=(kind,run,i)=>'p4'+kind+'_'+run+'_'+i;

function checkList(users) {
  verify(Array.isArray(users) && users.length>=2 && users.length<=100 && users.length%2===0,
    'invalid fixture list');
  const [,kind,run]=/^p4([gt])_([0-9a-f]{24})_1$/.exec(users[0]?.id) || [];
  verify(run && (kind==='g' || users.length===2),'invalid fixture batch');
  for (const [i,p] of users.entries()) {
    verify(p?.id===testId(kind,run,i+1) && p.username===username(kind,run,i+1) &&
      typeof p.password==='string' && /^[0-9a-f]{48}$/.test(p.password),'invalid fixture identity');
  }
}

function fileIdentity(fd) {
  const stat=fstatSync(fd);
  verify(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() &&
    (stat.mode & 0o777)===0o600 && stat.size<65536,'expected an owned, private 0600 file');
  return stat;
}
function sameFile(path,original) {
  const stat=lstatSync(path);
  verify(stat.isFile() && stat.dev===original.dev && stat.ino===original.ino,'credential file was replaced');
}

export async function createUsers(db,path,guests=0) {
  const kind=guests?'g':'t', run=hex(12);
  const users=Array.from({length:guests||2},(_,i)=>({
    id:testId(kind,run,i+1),username:username(kind,run,i+1),password:hex(24)
  }));
  checkList(users);
  if (guests) {
    // Also check all 100 names for a two-player rehearsal. Never reuse old guests.
    const existing=await db.query('SELECT 1 FROM users WHERE LOWER(username) IN ('+slots(100)+') LIMIT 1',guestNames);
    verify(!existing.length,'a guest1..100 identity already exists');
  }
  const hashes=[];
  for (const p of users) hashes.push(await bcrypt.hash(p.password,10));
  const fd=openSync(path,'wx',0o600);
  let original, committing=false;
  try {
    fchmodSync(fd,0o600);
    original=fileIdentity(fd);
    await db.beginTransaction();
    const rows=users.map((p,i)=>[p.id,p.username,hashes[i],p.username,Date.now()]);
    await db.batch('INSERT INTO users(id,username,password_hash,display_name,created_at) VALUES (?,?,?,?,?)',rows);
    // Persist recovery credentials before commit. A failed commit can have an
    // ambiguous outcome, so keep that file until staging can be checked.
    writeFileSync(fd,JSON.stringify(users));
    fsyncSync(fd);
    sameFile(path,original);
    committing=true;
    await db.commit();
    return {users,path,original,hashes};
  } catch (error) {
    await db.rollback();
    if (!committing && original) {sameFile(path,original);unlinkSync(path);}
    throw error;
  } finally {closeSync(fd);}
}

function readPrivateFile(path) {
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const original=fileIdentity(fd);
    const users=JSON.parse(readFileSync(fd,'utf8'));
    checkList(users);
    return {users,path,original};
  } finally {closeSync(fd);}
}

export async function revokeUsers(db,{users,path,original,hashes}) {
  checkList(users);
  sameFile(path,original);
  const ids=users.map(p=>p.id);
  await db.beginTransaction();
  try {
    const rows=await db.query('SELECT id,username,password_hash,role,email FROM users WHERE id IN ('+
      slots(ids.length)+') FOR UPDATE',ids);
    const found=new Map(rows.map(r=>[r.id,r]));
    verify(rows.length===users.length,'incomplete batch, no rows removed');
    // Only this batch's non-privileged accounts. Never delete by name or prefix.
    for (const [i,p] of users.entries()) {
      const row=found.get(p.id);
      verify(row && row.username===p.username && row.email===null && row.role.toLowerCase()==='user',
        'identity was changed, no rows removed');
      verify(hashes ? hashes[i]===row.password_hash : await bcrypt.compare(p.password,row.password_hash),
        'password was changed, no rows removed');
    }
    for (const p of users) {
      const result=await db.query('DELETE FROM users WHERE id=? AND username=? AND password_hash=?',
        [p.id,p.username,found.get(p.id).password_hash]);
      verify(result.affectedRows===1,'identity removal rolled back');
    }
    const left=await db.query('SELECT 1 FROM users WHERE id IN ('+slots(ids.length)+') LIMIT 1',ids);
    verify(left.length===0,'incomplete removal rolled back');
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  }
  sameFile(path,original);
  unlinkSync(path);
  return users.length;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  let db;
  try {
    const [op,path,...extra]=process.argv.slice(2);
    verify(['create','create-guests','revoke'].includes(op) && path?.endsWith('.json') && !extra.length,
      'usage: node script/p4-test-users.mjs create|create-guests|revoke PRIVATE_FILE.json');
    db=await openTestDatabase();
    if (op!=='revoke') {
      const batch = await createUsers(db,path,op==='create-guests'?100:0);
      console.log('Created temporary test users in a private file:',batch.users.length);
    } else {
      console.log('Removed temporary test users:',await revokeUsers(db,readPrivateFile(path)));
    }
  } catch (error) {
    console.error('Identity operation failed:',safeError(error));
    process.exitCode=1;
  } finally {
    if (db) await db.end().catch(()=>{process.exitCode=1;});
  }
}
