// Run only in the dedicated P0 deployment after load testing has completed.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import dotenv from 'dotenv';
import * as mariadb from 'mariadb';
import bcrypt from 'bcryptjs';
import { io } from 'socket.io-client';
import { createFixture } from './p0-battle-scenario.mts';
import type { GameState } from '../src/types/game.ts';

assert.equal(process.cwd(), '/home/ubuntu/overheat-p0');
assert(process.getuid?.() !== 0);
const cfg = dotenv.parse(readFileSync('.env'));
const suffix = /^p0_load_([a-z0-9]{8,16})$/.exec(cfg.DB_NAME)?.[1];
assert(suffix && cfg.DB_USER === 'load' + suffix);
assert(cfg.DB_HOST === '127.0.0.1' && cfg.OVERHEAT_BIND_HOST === '127.0.0.1' && cfg.PORT === '31871');
const origin = 'http://127.0.0.1:31871';
const db = await mariadb.createConnection({socketPath:'/run/mysqld/mysqld.sock',
  user: cfg.DB_USER, password: cfg.DB_PASSWORD, database: cfg.DB_NAME});
const run = randomBytes(8).toString('hex');
const games = new Set<string>();
const people = [1,2].map(i=>({
  id: 'p0_' + run + '_' + i, name: 'guest' + i, token:'', deckId:'', found:'', roster:0,
  socket: io(origin,{autoConnect:false,forceNew:true,reconnection:false,transports:['websocket']}),
  state: undefined as GameState|undefined
}));
const [a,b]=people;
type Seat=typeof a;
let fatal='';
async function until(test:()=>boolean|Promise<boolean>,label:string) {
  const end=Date.now()+15000;
  while (!await test()) {
    if(fatal || Date.now()>end) throw Error(fatal || 'Timeout: '+label);
    await sleep(50);
  }
}
async function api(p:Seat, route:string, data?:unknown) {
  const response=await fetch(origin+'/api/'+route,{
    method:data===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',...(p.token ? {Authorization:'Bearer '+p.token}:{})},
    body:JSON.stringify(data)
  });
  if(!response.ok) throw Error('HTTP '+response.status+' '+route);
  return await response.json() as any;
}
async function login(p:Seat) {
  const password=randomBytes(25).toString('hex');
  await db.query('INSERT INTO users(id,username,password_hash,display_name,created_at) VALUES(?,?,?,?,?)',
    [p.id,p.name,await bcrypt.hash(password,10),p.name,Date.now()]);
  const reply=await api(p,'login',{username:p.name,password});
  assert(reply.token && reply.user.uid===p.id);
  p.token=reply.token;
  const s=p.socket;
  s.on('connect',()=>s.emit('authenticate',p.token));
  s.on('authenticated',()=>s.emit('requestOnlinePlayers'));
  s.on('onlinePlayers',r=>{p.roster=r.count;});
  s.on('matchFound',m=>{p.found=m.gameId;});
  s.on('gameStateUpdate',(state:GameState)=>{p.state=state;});
  for(const event of ['error','connect_error','disconnect','forceLogout','unauthorized'])
    s.on(event,()=>{fatal=p.name+' '+event;});
  s.connect();
  await until(()=>p.roster>0,'authenticate');
  const side=createFixture().players.player;
  const cards=[...side.deck,...side.hand,...side.grave].map(c=>c.cardRef);
  assert.equal(cards.length,50);
  p.deckId=(await api(p,'user/decks',{name:'P0',cards})).id;
  assert(p.deckId);
}

async function open(mode:'friend'|'match') {
  if(mode==='friend') {
    const room=await api(a,'games/friend',{isPublic:false});
    assert(/^friend_\d{8}$/.test(room.gameId) && !room.isPublic);
    games.add(room.gameId);
    const join=await api(b,'games/friend/join',{roomCode:room.roomCode});
    assert(join.gameId===room.gameId && join.mySeat==='player2');
    const route='games/friend/'+room.gameId;
    for(const p of people) await api(p,route+'/deck',{deckId:p.deckId});
    await api(a,route+'/ready',{ready:true});
    assert.equal((await api(b,route+'/ready',{ready:true})).status,'STARTING');
    return room.gameId as string;
  }
  const route='games/matchmaking';
  const first=await api(a,route,{deckId:a.deckId,turnTimerLimit:300});
  assert(!first.matched && first.position===1);
  const next=await api(b,route,{deckId:b.deckId,turnTimerLimit:300});
  assert(next.matched && /^match_[0-9a-z]+$/.test(next.gameId));
  games.add(next.gameId);
  assert.equal((await api(a,route+'/status')).gameId,next.gameId);
  await until(()=>people.every(p=>p.found===next.gameId),'matchFound');
  return next.gameId as string;
}
async function saved(gameId:string):Promise<GameState|undefined> {
  const [row]=await db.query('SELECT state FROM games WHERE id=?',[gameId]);
  return typeof row?.state==='string' ? JSON.parse(row.state) : row?.state;
}
const logPath=(p:Seat,id:string)=>p.name+'/matchlog/'+id+'.log';
async function play(mode:'friend'|'match') {
  const gameId=await open(mode);
  const both=(fn:(s:GameState)=>boolean)=>people.every(p=>p.state?.gameId===gameId && fn(p.state));
  const send=(p:Seat,action:string,payload:unknown)=>p.socket.emit('gameAction',{gameId,action,payload});
  for(const p of people) p.socket.emit('joinGame',{gameId,seat:'player',deckId:p.deckId});
  await until(()=>both(s=>s.phase==='RPS' && people.every(p=>!!s.players[p.id])),'RPS');
  send(a,'RPS_CHOICE',{choice:'ROCK'});
  send(b,'RPS_CHOICE',{choice:'SCISSORS'});
  await until(()=>both(s=>s.phase==='FIRST_PLAYER_CHOICE'),'RPS result');
  send(a,'CHOOSE_FIRST_PLAYER',{firstPlayerUid:a.id});
  await until(()=>both(s=>s.phase==='MULLIGAN'),'mulligan');
  await until(async()=> (await saved(gameId))?.phase==='MULLIGAN','saved opening');
  const opening=(await saved(gameId))!.players[a.id];
  assert(opening.hand.length===4 && opening.deck.length===46);
  const keep=opening.hand.slice(2).map(c=>c.gamecardId);
  const expected=opening.deck.slice(0,2).map(c=>c.gamecardId);
  send(a,'MULLIGAN',opening.hand.slice(0,2).map(c=>c.gamecardId));
  await until(async()=>!!(await saved(gameId))?.players[a.id].mulliganDone,'swap saved');
  const after=(await saved(gameId))!.players[a.id];
  assert.deepEqual(after.hand.map(c=>c.gamecardId),[...keep,...expected]);
  send(b,'MULLIGAN',[]);
  await until(()=>both(s=>s.turnCount>=1 && s.phase!=='MULLIGAN'),'start turn');
  send(a,'SURRENDER',{});
  await until(()=>both(s=>s.gameStatus===2 && s.winReason==='SURRENDER' && s.winnerId===b.id),'surrender');
  await until(async()=>!(await saved(gameId)),'game archived');
  const logs=people.map(p=>readFileSync(logPath(p,gameId),'utf8'));
  assert(logs[0]===logs[1] && logs[0].includes('Match: '+gameId+'\nWinner: '+b.id+'\nReason: SURRENDER') && logs[0].includes('投降'));
  console.log('PASS',mode,'RPS, choose first, 2 replacements from head, turn start, surrender, row removed, two equal logs',
    Buffer.byteLength(logs[0]),'bytes',createHash('sha256').update(logs[0]).digest('hex'));
}
const empty=async()=>Number((await db.query('SELECT (SELECT COUNT(*) FROM users)+(SELECT COUNT(*) FROM games)+(SELECT COUNT(*) FROM decks) AS n'))[0].n)===0;
try {
  const [target]=await db.query("SELECT DATABASE() AS db, SUBSTRING_INDEX(CURRENT_USER(),'@',1) AS account");
  assert(target.db===cfg.DB_NAME && target.account===cfg.DB_USER);
  assert(await empty() && people.every(p=>!existsSync(p.name)));
  try {
    for (const p of people) await login(p);
    await until(()=>people.every(p=>p.roster===2),'two online');
    await play('friend');
    await play('match');
    assert(!fatal);
  } finally {
    for(const p of people) {
      if(p.token) await api(p,'games/matchmaking/cancel',{}).catch(()=>{});
      p.socket.disconnect();
    }
    await sleep(700);
    for(const id of games) {
      const state=await saved(id);
      if(state && state.playerIds.includes(a.id) && state.playerIds.every(uid=>!uid || people.some(p=>p.id===uid))) {
        await db.query('DELETE FROM games WHERE id=?',[id]);
      }
    }
    for(const p of people) {
      await db.query('DELETE FROM decks WHERE user_id=?',[p.id]);
      await db.query('DELETE FROM users WHERE id=? AND username=?',[p.id,p.name]);
      for(const id of games) {
        const file=logPath(p,id);
        if(existsSync(file) && readFileSync(file,'utf8').includes('Match: '+id+'\n')) unlinkSync(file);
      }
      if(existsSync(p.name+'/matchlog')) rmdirSync(p.name+'/matchlog');
      if(existsSync(p.name)) rmdirSync(p.name);
    }
    assert(await empty());
    console.log('PASS test accounts, decks, matches and temporary log directories cleared');
  }
} finally {await db.end();}
