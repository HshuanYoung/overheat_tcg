// Run on the isolated Linux staging machine, except for the WAN checks.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import http from 'node:http';
import https from 'node:https';
import assert from 'node:assert/strict';
import * as mariadb from 'mariadb';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { io, type Socket } from 'socket.io-client';
import type { GameState } from '../src/types/game.ts';
import { createFixture, createSteps } from './p0-battle-scenario.mts';
import { startMetrics } from './p0-metrics.mts';
import { createImpairmentProxy } from './p0-network.mts';

const [mode, count, file, server, database, ...workers] = process.argv.slice(2);
const users = Number(count);
const mixed = mode === 'wan-mixed';
const allSeats = mode === 'wan-all';
const wan = mode === 'wan' || mixed || allSeats;
const steady = mode === 'steady' || mixed || allSeats;
const tls = mode === 'baseline' || wan || steady;
assert(['baseline', 'steady', 'disconnect', 'restart', 'netem', 'wan', 'wan-mixed', 'wan-all'].includes(mode));
assert([2, 20, 100].includes(users) && (mode === 'baseline' || (steady ? users === 100 : users === 2)));
const output = wan ? 'build/p0-lab/' + file : file;
assert(/^[\w-]+\.json$/.test(file) && !existsSync(output));
assert(wan || (process.platform === 'linux' && process.getuid?.() !== 0));
const cfg = wan ? JSON.parse(readFileSync('build/p0-lab/db-load.json', 'utf8')) : dotenv.parse(readFileSync('.env'));
assert.equal(cfg.DB_HOST, '127.0.0.1');
if(wan) assert.equal(cfg.DB_PORT, '34393');
else {
  assert.equal(cfg.OVERHEAT_BIND_HOST, '127.0.0.1');
  assert.equal(cfg.PORT, '31871');
}
const suffix = /^p0_load_([a-z0-9]{8,16})$/.exec(cfg.DB_NAME)?.[1];
assert(suffix && cfg.DB_USER === 'load' + suffix);
const pids = { server: +server, db: +database, nginx: workers.map(Number) };
assert(wan || [+server, +database, ...pids.nginx].every(n => Number.isSafeInteger(n) && n > 1));
const db = await mariadb.createConnection({
  ...(wan ? {host:'127.0.0.1',port:34393} : {socketPath: '/run/mysqld/mysqld.sock'}),
  user: cfg.DB_USER, password: cfg.DB_PASSWORD, database: cfg.DB_NAME });
const [target] = await db.query("SELECT DATABASE() AS name, SUBSTRING_INDEX(CURRENT_USER(),'@',1) AS account");
assert.equal(target.name, cfg.DB_NAME);
assert.equal(target.account, cfg.DB_USER);
// Connect through the actual HTTPS virtual host without routing load over the public interface.
const localAgent = new https.Agent({ keepAlive: true, family: 4, lookup: (_host, _opts, cb) => cb(null, '127.0.0.1', 4) });
const proxy = mode === 'disconnect' ? await createImpairmentProxy({targetPort: 31871, delayMs: 60}) : undefined;
const origin = tls ? 'https://hsyoung.icu' : 'http://127.0.0.1:' + (proxy?.port ?? 31871);
const runId = randomBytes(8).toString('hex');
const now = () => performance.now();
const ms = (n: number) => Math.round(n * 100) / 100;
const maxWait = mode === 'netem' ? 90000 : 30000;
const iso = new Date().toISOString();
const fixtures = createFixture();
const gameIds = new Set<string>();
const summaries = (data: number[]) => {
  if (!data.length) return { count: 0 };
  const values = data.slice().sort((a,b) => a - b);
  const percentile = (q: number) => ms(values[Math.ceil(values.length*q)-1]);
  return {count: values.length, p50: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: percentile(1)};
};
const samples: {room:number; step:string; actorMs:number; bothMs:number; elapsedMs:number}[] = [];
const errors: string[] = [];
const logins: number[] = [], joins: number[] = [], reconnects: number[] = [];
const traffic = () => ({rxBytes: 0, txBytes: 0, updates: 0, timers: 0});
const wire: Record<string, ReturnType<typeof traffic>> = {};
let phase = 'startup', abort = false;
let peakOnline = 0, onlineAtStart = 0, onlineAtEnd = 0, drops = 0, intentionalDrops = 0;
let expectedSessions = 0, connected = 0, liveRooms = 0, restored = 0, finals = 0;
let started = 0, playMs = 0, idleMs = 0, activeSkewMs = 0;
let wsReadBytes: number | null = null, compressedSockets = 0;
const histogram = monitorEventLoopDelay({resolution:10});
const bytes = () => wire[phase] ??= traffic();
let onlineCount = 0;
function problem(message:string) {
  if(errors.length < 15) errors.push(message);
  abort = true;
}
function submit(path:string, body:unknown, token?:string): Promise<any> {
  const json = JSON.stringify(body);
  return new Promise((resolve,reject) => {
    const req = (tls ? https : http).request(origin + path, {
      method:'POST', agent: tls && !wan ? localAgent : undefined,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json),
        ...(token ? {Authorization: 'Bearer ' + token} : {}) } }, res => {
      if (!wan && res.socket.remoteAddress !== '127.0.0.1') { res.destroy(); reject(new Error('Unexpected peer')); return; }
      let result = '';
      res.setEncoding('utf8');
      res.on('data', part => {result += part});
      res.on('error',reject);
      res.on('end', () => {
        if(res.statusCode !== 200) return reject(new Error(path + ' HTTP ' + res.statusCode));
        try { resolve(JSON.parse(result)); } catch {reject(new Error(path + ' invalid JSON'));}
      });
    });
    req.setTimeout(maxWait,()=>req.destroy(new Error('HTTP timeout ' + path)));
    req.on('error',reject);
    req.end(json);
  });
}

async function until(ok:()=>boolean | Promise<boolean>, label:string, timeout=maxWait) {
  const t=now();
  while (!await ok()) {
    if(abort || now()-t>timeout) throw new Error('Waiting for ' + label);
    await sleep(35);
  }
}
class Player {
  id: string;
  name: string;
  password = randomBytes(24).toString('hex');
  token = '';
  gameId = '';
  socket!: Socket;
  state?: GameState;
  ready = false;
  planned = false;
  timerPackets = 0;
  rosterCount = 0;
  pending?: {ok:(state:GameState)=>boolean; resolve:(t:number)=>void; reject:(err:Error)=>void};
  constructor(index:number) {
    this.id = 'p0_' + runId + '_' + index;
    this.name = 'guest' + index;
  }
  async login() {
    const t=now();
    const answer=await submit('/api/login',{username:this.name,password:this.password});
    if(!answer.token || String(answer.user.uid)!==this.id) throw new Error('Wrong guest identity');
    this.token=answer.token;
    logins.push(now()-t);
    await this.connect();
  }
  async connect() {
    this.ready=false;
    this.planned=false;
    this.state=undefined;
    const socket = this.socket = io(origin, {forceNew:true,autoConnect:false,reconnection:false,
      transportOptions: tls && !wan ? {websocket:{agent:localAgent}} : {},transports:['websocket'],timeout:maxWait});
    socket.on('connect',()=>socket.emit('authenticate',this.token));
    socket.on('authenticated',()=>{this.ready=true;connected++;});
    socket.on('onlinePlayers',({count,players})=>{
      onlineCount=this.rosterCount=Number(count);
      peakOnline=Math.max(peakOnline,onlineCount);
      if (players.length!==onlineCount || !players.some((p:{uid:string})=>p.uid===this.id)) {
        problem(this.name+' invalid roster');
      }
    });
    socket.on('gameTimerUpdate',()=>{bytes().timers++;this.timerPackets++;});
    for (const event of ['connect_error','unauthorized','error','gameError','forceLogout']) {
      socket.on(event,()=>problem(this.name + ' ' + event));
    }
    socket.on('disconnect',reason=>{
      if(this.ready) connected--;
      this.ready=false;
      if(this.planned) intentionalDrops++;
      else {drops++;problem(this.name + ' unexpected disconnect ' + reason);}
    });
    socket.on('gameStateUpdate',(view:GameState)=>{
      bytes().updates++;
      if(view.gameId!==this.gameId || !view.playerIds.includes(this.id)) return problem('Wrong room or seat');
      const other = view.playerIds.find(id=>id!==this.id)!;
      if(view.players[other]?.hand.some(c=>!!c.id)) return problem('Unexpected private card');
      if(view.pendingQuery && view.pendingQuery.playerUid!==this.id && view.pendingQuery.options.length)
        return problem('Unexpected private choices');
      this.state=view;
      if(this.pending?.ok(view)) this.pending.resolve(now());
    });
    socket.connect();
    const packets = socket.io.engine;
    const n = (v:unknown) => 1 + (typeof v === 'string' ? Buffer.byteLength(v) : Buffer.isBuffer(v) ? v.length : 0);
    packets.on('packet',p=>{bytes().rxBytes+=n(p.data);});
    packets.on('packetCreate',p=>{bytes().txBytes+=n(p.data);});
    await until(()=>this.ready,'auth '+this.name);
    const transport = packets.transport as any;
    if(tls && !wan && transport.ws?._socket?.remoteAddress !== '127.0.0.1') throw new Error('WS peer not loopback');
  }
  next(ok:(s:GameState)=>boolean, label:string):Promise<number> {
    assert(!this.pending);
    return new Promise<number>((res,rej)=>{
      const timer=setTimeout(()=>this.pending?.reject(new Error(this.name+' timeout '+label)),maxWait);
      const finish=()=>{clearTimeout(timer);this.pending=undefined;};
      this.pending={ok,resolve:t=>{finish();res(t)},reject:e=>{finish();rej(e)}};
    });
  }
  async join(gameId:string) {
    this.gameId=gameId;
    const target=this.next(s=>s.status==='ACTIVE','join');
    this.socket.emit('joinGame',{gameId,seat:'player'});
    await target;
  }
  close() {
    this.planned=true;
    this.socket?.disconnect();
  }
}

const clients=Array.from({length:users},(_,i)=>new Player(i+1));
const rooms=Array.from({length:mixed ? 10 : users/2},(_,i)=>({
  index:i, pair:[clients[i*2],clients[i*2+1]],id:'',steps:[] as ReturnType<typeof createSteps>
}));
const players=rooms.flatMap(r=>r.pair);
// Read decrypted stream counters before permessage-deflate inflation.
// Only compare a fixed set of connections without reconnects.
function readStreams() {
  let total=0;
  for (const p of clients) {
    const ws=(p.socket.io.engine.transport as any)?.ws;
    const read=ws?._socket?.bytesRead;
    if(!Number.isSafeInteger(read)) return null;
    total+=read;
  }
  return total;
}
type Room = typeof rooms[number];
async function parallel<T>(items:T[], n:number, fn:(item:T)=>Promise<void>){
  const pending = items.slice();
  const jobs = Array.from({length:Math.min(n,items.length)},async()=>{
    while(pending.length && !abort) {
      const item=pending.shift()!;
      try { await fn(item); } catch(e) {abort=true;throw e;}
    }
  });
  const results=await Promise.allSettled(jobs);
  for(const r of results) if(r.status==='rejected') throw r.reason;
  if(abort) throw new Error('Interrupted after a connection error');
}
async function createRoom(room:Room) {
  const t=now();
  const [a,b]=room.pair;
  const {gameId,roomCode}=await submit('/api/games/sandbox/room',{sandbox:fixtures},a.token);
  assert(/^sandbox_\d{8}$/.test(gameId) && !gameIds.has(gameId));
  gameIds.add(gameId);
  const joined=await submit('/api/games/sandbox/join',{roomCode},b.token);
  assert(joined.gameId===gameId);
  room.id=gameId;
  await Promise.all(room.pair.map(p=>p.join(gameId)));
  room.steps=createSteps(a.state!,b.state!);
  joins.push(now()-t);
}
async function persistCheck(room:Room, index:number) {
  const test=room.steps[index].expect;
  await until(async()=>{
    const [row]=await db.query('SELECT state FROM games WHERE id=?',[room.id]);
    const state = typeof row?.state === 'string' ? JSON.parse(row.state) : row?.state;
    return state && test(state);
  },'committed snapshot');
}
async function reconnect(room:Room, index:number) {
  await persistCheck(room,index);
  const queryId=room.pair[0].state?.pendingQuery?.id;
  room.pair.forEach(p=>{p.planned=true});
  if(proxy) proxy.cut();
  else if(mode==='restart') {
    // External supervisor may restart only the staging service. No credentials or sudo here.
    writeFileSync(file+'.ready'+index,'ready',{flag:'wx'});
  } else room.pair.forEach(p=>p.close());
  await until(()=>connected===0,'both disconnected');
  if(mode==='restart') await until(()=>existsSync(file+'.resume'+index),'staging service restarted');
  else await sleep(1200);
  const t=now();
  await Promise.all(room.pair.map(async p=>{await p.connect();await p.join(room.id)}));
  for(const p of room.pair) assert(room.steps[index].expect(p.state!));
  if(queryId) assert(room.pair[0].state!.pendingQuery?.id===queryId);
  assert(room.pair[0].state!.players[room.pair[0].id].confrontationStrategy==='ON');
  restored++;
  reconnects.push(now()-t);
}
async function play(room:Room) {
  if(tls) await sleep(room.index*(allSeats ? 1600 : mixed ? 1200 : steady ? 550 : 100));
  for(const [i,step] of room.steps.entries()) {
    if(abort) throw new Error('Action sequence interrupted');
    if(i && tls) await sleep(steady ? 12000 : 1200);
    if(abort) throw new Error('Action sequence interrupted');
    const actor=room.pair[step.actor];
    const payload=step.payload(actor.state!);
    const waits=room.pair.map(p=>p.next(step.expect,step.name));
    const t=now();
    actor.socket.emit('gameAction',{gameId:room.id,action:step.action,payload});
    const both=await Promise.all(waits);
    samples.push({room:room.index+1,step:step.name,actorMs:ms(both[step.actor]-t),
      bothMs:ms(Math.max(...both)-t),elapsedMs:ms(t-started)});
    if(!tls && (i===3 || i===9)) await reconnect(room,i);
  }
  await persistCheck(room,room.steps.length-1);
  finals++;
}

const metrics=wan ? undefined : startMetrics(pids);
function mark(name:string) {
  phase=name;metrics?.mark(name);
  console.log(name,Math.round(now()),'ms',connected,'connected',samples.length,'moves');
}
const cleanCount=async()=> {
  const [row]=await db.query('SELECT COUNT(*) n FROM users WHERE id LIKE ?', ['p0\\_'+runId+'\\_%']);
  return Number(row.n);
};
try {
  const [existing]=await db.query("SELECT (SELECT COUNT(*) FROM games) AS g, (SELECT COUNT(*) FROM users WHERE username REGEXP '^guest[0-9]+$') AS u");
  if(Number(existing.g)||Number(existing.u)) throw new Error('Staging fixtures already exist');
  const hashRows=[];
  for(const p of clients) hashRows.push([p.id,p.name,await bcrypt.hash(p.password,10),p.name,Date.now()]);
  await db.batch("INSERT INTO users(id,username,password_hash,display_name,created_at) VALUES (?,?,?,?,?)",hashRows);
  expectedSessions=await cleanCount();
  assert.equal(expectedSessions,users);
  mark('login');
  await parallel(clients,3,p=>p.login());
  await until(()=>clients.every(p=>p.rosterCount===users) && connected===users,'online roster');
  if(allSeats) assert(clients.every(p=>(p.socket.io.engine.transport as any)?.ws?.extensions?.includes('permessage-deflate')),
    'Compression required for WAN 50-room test');
  mark('openRooms');
  await parallel(rooms,wan ? 1 : 4,createRoom);
  liveRooms=Number((await db.query('SELECT COUNT(*) n FROM games WHERE status=0'))[0].n);
  assert.equal(liveRooms,rooms.length);
  mark('idle');
  const idleStart=now();
  if(tls) await sleep(steady ? 30000 : users===100 ? 15000 : 4000);
  await until(()=>players.every(c=>c.timerPackets>0),'all clocks');
  idleMs=ms(now()-idleStart);
  onlineAtStart=onlineCount;
  assert.equal(onlineAtStart,users);
  histogram.enable();
  mark('play');
  const wsStart=tls ? readStreams() : null;
  compressedSockets=clients.filter(p=>(p.socket.io.engine.transport as any)?.ws?.extensions?.includes('permessage-deflate')).length;
  started=now();
  await parallel(rooms,rooms.length,play);
  playMs=ms(now()-started);
  const wsEnd=tls ? readStreams() : null;
  if(wsStart!==null && wsEnd!==null) wsReadBytes=wsEnd-wsStart;
  histogram.disable();
  await sleep(500);
  onlineAtEnd=onlineCount;
  assert.equal(connected,users);
  assert.equal(onlineAtEnd,users);
  assert.equal(finals,rooms.length);
  assert.equal(samples.length,rooms.length*11);
  assert.equal(drops,0);
  activeSkewMs=ms(Math.max(...samples.filter(s=>s.step==='host-on').map(s=>s.elapsedMs)));
} catch (e) {
  const err=e as Error & {code?:string};
  problem(err.code || err.message.slice(0,120));
  console.error('failed',phase,errors);
} finally {
  histogram.disable();
  const stats=metrics?.stop();
  const totals={peakOnline,onlineAtStart,onlineAtEnd,liveRooms,expectedSessions,finals,restored,drops,intentionalDrops};
  phase='cleanup';
  clients.forEach(p=>p.close());
  await proxy?.close();
  localAgent.destroy();
  await sleep(700);
  // Only delete objects whose IDs were issued to this run, never truncate shared tables.
  for(const id of gameIds) await db.query('DELETE FROM games WHERE id=? AND JSON_UNQUOTE(JSON_EXTRACT(state,\'$.mode\'))=\'sandbox\'',[id]);
  for(const c of clients) await db.query('DELETE FROM users WHERE id=? AND username=?',[c.id,c.name]);
  const left=await cleanCount();
  const remainingRooms=Number((await db.query('SELECT COUNT(*) n FROM games'))[0].n);
  if(left || remainingRooms) problem('Fixtures remain in staging');
  await db.end();
  const ordinary = samples.filter(s=>s.step!=='pass-and-resolve');
  const byStep=Object.fromEntries([...new Set(samples.map(s=>s.step))].map(step=>[
    step,summaries(samples.filter(s=>s.step===step).map(s=>s.bothMs))]));
  const result={iso,mode,users,totals,errors,left,remainingRooms,playMs,idleMs,activeSkewMs,
    ordinary:summaries(ordinary.map(s=>s.bothMs)),ordinaryActor:summaries(ordinary.map(s=>s.actorMs)),
    byStep,logins:summaries(logins),joins:summaries(joins),reconnects:summaries(reconnects),
    minTimerPackets:Math.min(...players.map(c=>c.timerPackets)),wire,compressedSockets,wsReadBytes,
    loadLoopP95Ms:ms(histogram.percentile(95)/1e6),stats,samples};
  writeFileSync(output,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify({totals,ordinary:result.ordinary,resolve:byStep['pass-and-resolve'],errors,playMs}));
  if(errors.length) process.exitCode=1;
}
