// Node 22+. Real loopback transport, fresh identities, no external accounts or database.
// node script/test-p4-online.mjs build/p4 [--timeout] [--compressed]
import { strict as assert } from 'node:assert';
import { inflateSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const dir = process.argv[2] || 'build/p4';
const compressed = process.argv.includes('--compressed');
let binaryViews = 0;
const exe = name => join(dir,'overheat_' + name + (process.platform === 'win32' ? '.exe' : ''));
const header = process.argv.includes('--pack') ? process.argv[process.argv.indexOf('--pack') + 1]
  : join(dir,'full/pack_version.hpp');
const version = readFileSync(header,'utf8').match(/[0-9a-f]{64}/)[0];
const code = 'GihIjIjYGTovnjmfgpP_JeoLo_uA';
const random = () => randomBytes(32).toString('hex');
const accounts = ['owner','alice','bob','viewer','first','second','third'];
const tickets = Object.fromEntries(accounts.map(user => [user,random()]));
const devices = Object.fromEntries(accounts.map(user => [user,random()]));
const scratch = mkdtempSync(join(tmpdir(),'overheat-room-'));
const file = join(scratch,'tickets.json');
writeFileSync(file, JSON.stringify(tickets), {mode:0o600});
const server = spawn(exe('online'),['--port','0'], {env:{...process.env,OVERHEAT_TICKETS:file,
  OVERHEAT_TICKET_DIR:'',OVERHEAT_STATE_DIR:''},windowsHide:true});
server.stderr.pipe(process.stderr);
let url;
const clients = new Set();
const children = new Set([server]);
function peer(socket, acceptsBinary) {
  socket.binaryType = 'arraybuffer';
  let pending;
  const messages = [];
  const client = {
    socket, messages,
    send(data) { socket.send(JSON.stringify(data)); },
    close() { socket.close(); },
    async next(op, filter = () => true, timeout = 8000) {
      const start = Date.now();
      while (true) {
        const idx = messages.findIndex(m => m.op === op && filter(m));
        if (idx !== -1) return messages.splice(idx,1)[0];
        const failure = messages.find(m => m.op === 'error' || (m.op === 'end' && m.reason === 'RULE_ERROR'));
        if (failure) throw Error('waiting for ' + op + ', got ' + (failure.code || failure.reason));
        const left = timeout - (Date.now()-start);
        if (left <= 0 || socket.readyState === WebSocket.CLOSED)
          throw Error('waiting for ' + op + ', received ' + messages.map(x => x.op).slice(-8));
        await new Promise(resolve => {
          const timer = setTimeout(resolve,left);
          pending = () => { clearTimeout(timer); resolve(); };
        });
      }
    }
  };
  socket.onmessage = m => {
    if (typeof m.data === 'string') messages.push(JSON.parse(m.data));
    else {
      assert(acceptsBinary, 'binary frame on legacy connection');
      const frame = Buffer.from(m.data);
      const size = frame.readUInt32LE(0);
      assert(size <= 2*1024*1024 && frame.length < size);
      const raw = inflateSync(frame.subarray(4), {maxOutputLength:size});
      assert.equal(raw.length,size);
      const view = JSON.parse(raw.toString());
      assert.equal(view.op,'view');
      messages.push(view);
      ++binaryViews;
    }
    pending?.();
  };
  socket.onclose = () => { clients.delete(client); pending?.(); };
  clients.add(client);
  return client;
}
async function connect(name, extra = {}, rejection = '') {
  const c = peer(new WebSocket(url),extra.viewEncoding==='zlib-v1');
  await once(c.socket,'open');
  c.send({op:'login',token:tickets[name],device:devices[name],pack:version,...extra});
  if (rejection) {
    assert.equal((await c.next('error')).code,rejection);
    c.close();
    return;
  }
  assert.equal((await c.next('welcome')).user,name);
  return c;
}
async function refused(client, packet, expected) {
  client.send(packet);
  assert.equal((await client.next('error')).code,expected);
}
function engine() {
  const child = spawn(exe('full'),[],{windowsHide:true});
  children.add(child);
  const output = createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  return async command => {
    child.stdin.write(JSON.stringify(command)+'\n');
    const {value} = await output.next();
    const v = JSON.parse(value);
    assert.equal(v.error,'',command.op + ' native error');
    return v;
  };
}
async function hostStart(c, room, size, reveal) {
  const msg = await c.next('host_start');
  assert.equal(msg.room,room);
  assert.equal(msg.start.auto,false);
  assert.equal(msg.start.deck.length,50);
  assert.equal(msg.start.opponent.length,50);
  assert.equal(msg.history.length,size);
  assert.equal(msg.openHands,reveal);
  const dispatch = engine();
  await dispatch(msg.start);
  for (const a of msg.history) await dispatch(a);
  return dispatch;
}
async function projection(dispatch, openHands) {
  const views = [];
  for (const seat of [0,1,2]) views.push(await dispatch({op:'project',seat,openHands}));
  return views;
}
async function commit(c,room,dispatch,openHands,action) {
  if (action) await dispatch(action);
  const views = await projection(dispatch,openHands);
  c.send({op:'publish',room,base:action?.revision ?? 0,views});
  return views;
}
async function getView(c,room,seat,open = false) {
  const packet = await c.next('view',m=>m.room===room);
  const v = packet.view;
  assert(!('deck' in v || 'save' in v || 'seed' in v || 'game' in v));
  for (const [i,p] of v.players.entries()) {
    assert(!('deck' in p || 'erosionBack' in p));
    assert.equal(p.back.length,p.back_count);
    for (const card of p.back) {
      assert.equal(card.owner,i);
      assert(card.faceDown && card.ref && !('gamecardId' in card));
    }
    assert.equal(p.hand.length,(seat === 2 ? open : !i) ? p.hand_count : 0);
  }
  if (v.rawActor !== seat || v.done) {
    assert.equal(v.options.length+v.buttons.length+v.suggested.length,0);
    assert.equal(v.pending ?? null,null);
  } else assert.equal(v.actor,0);
  return v;
}
async function friends() {
  const owner = await connect('owner');
  let a = await connect('alice');
  const b = await connect('bob');
  const observer = await connect('viewer',{viewEncoding:'zlib-v1'});
  owner.send({op:'create',listed:true,watch:true});
  const {room} = await owner.next('room');
  a.send({op:'list'});
  assert((await a.next('list')).rooms.some(r=>r.room===room));
  a.send({op:'join',room});
  assert.equal((await a.next('room')).seat,0);
  b.send({op:'join',room});
  assert.equal((await b.next('room')).seat,1);
  await refused(b,{op:'settings',openHands:true},'OWNER');
  await refused(b,{op:'ready',code:'wrong'},'DECK');
  a.send({op:'ready',code});
  await a.next('room',m=>m.players[0].ready);
  await refused(a,{op:'ready',code},'LOCKED');
  owner.send({op:'settings',openHands:true});
  await a.next('room',m=>m.openHands && !m.players[0].ready);
  a.send({op:'ready',code});
  b.send({op:'ready',code});
  const initial = await owner.next('room',m=>m.state==='starting');
  assert.equal(initial.host,'alice');
  let dispatch = await hostStart(a,room,0,true);
  const firstViews = await projection(dispatch,true);
  const bad = structuredClone(firstViews);
  bad[1].players[1].hand = bad[0].players[0].hand;
  await refused(b,{op:'publish',room,base:0,views:firstViews},'HOST');
  await refused(a,{op:'publish',room,base:0,views:bad},'BAD_REQUEST');
  // Public back faces are projected cards. Never relay the raw engine zone.
  const raw = structuredClone(firstViews);
  raw[2].players[0].erosionBack = [];
  await refused(a,{op:'publish',room,base:0,views:raw},'BAD_REQUEST');
  const leaked = structuredClone(firstViews);
  const player = leaked[2].players[0];
  player.back_count = 1;
  player.back = [{zone:'back',faceDown:true,owner:0,ref:'101000106',gamecardId:'private'}];
  await refused(a,{op:'publish',room,base:0,views:leaked},'BAD_REQUEST');
  a.send({op:'publish',room,base:0,views:firstViews});
  for (const [seat,c] of [a,b,owner].entries()) assert.deepEqual(await getView(c,room,seat,true),firstViews[seat]);
  await refused(owner,{op:'surrender',room},'SPECTATOR');
  await refused(b,{op:'act',room,revision:1,ids:[]},'TURN');
  owner.close();
  observer.send({op:'join',room,watch:true});
  assert.equal((await observer.next('room')).state,'playing');
  await getView(observer,room,2,true);
  a.send({op:'act',room,revision:1,ids:[]});
  const {action} = await a.next('host_act');
  const secondViews = await commit(a,room,dispatch,true,action);
  for (const [seat,c] of [a,b,observer].entries()) await getView(c,room,seat,true);
  assert.equal(secondViews[1].actor,0);
  const revision = secondViews[1].revision;
  b.send({op:'act',room,revision,ids:[]});
  await a.next('host_act');
  a.close(); // wire breaks before commit: pending move must not replay
  const paused = await b.next('room',m=>m.state==='paused');
  assert.equal(paused.remaining,120);
  await refused(b,{op:'act',room,revision,ids:[]},'PAUSED');
  await connect('alice',{device:random()},'ORIGINAL_DEVICE');
  a = await connect('alice');
  dispatch = await hostStart(a,room,1,true);
  assert.deepEqual(await commit(a,room,dispatch,true),secondViews);
  for (const [seat,c] of [a,b,observer].entries()) await getView(c,room,seat,true);
  b.send({op:'act',room,revision,ids:[]});
  await commit(a,room,dispatch,true,(await a.next('host_act')).action);
  const current = await getView(b,room,1);
  assert.equal(current.phaseKey,'MAIN');
  assert(![b,observer,owner].some(c=>c.messages.some(m=>m.op==='host_start'||m.op==='host_act')));
  b.send({op:'surrender',room});
  for (const c of [a,b,observer]) assert.equal((await c.next('end')).winner,0);
  const returnedOwner = await connect('owner');
  const receipt = await returnedOwner.next('end');
  assert.deepEqual([receipt.reason,receipt.seat],['SURRENDER',2]);
  returnedOwner.close();
  observer.close();
  console.log('PASS listed friend room, spectator owner, two hands by consent, locked decks, host replay, one in-flight rollback');
  a.send({op:'create'});
  const closed = await a.next('room',m=>m.room!==room);
  const next = closed.room;
  b.send({op:'join',room:next});
  await b.next('room',m=>m.room===next);
  a.send({op:'ready',code});
  b.send({op:'ready',code});
  const d = await hostStart(a,next,0,false);
  await commit(a,next,d,false);
  const watcher = await connect('viewer');
  watcher.send({op:'join',room:next,watch:true});
  await getView(watcher,next,2);
  await getView(b,next,1);
  a.close();
  await b.next('room',m=>m.room===next && m.state==='paused');
  if (process.argv.includes('--timeout')) {
    const t = Date.now();
    const end = await b.next('end',m=>m.room===next,125000);
    const elapsed = Date.now()-t;
    assert(elapsed >= 119500 && elapsed <= 123000);
    assert.deepEqual([end.reason,end.winner,end.rated],['TIMEOUT',-1,false]);
    const restored = await connect('alice');
    assert.equal((await restored.next('end')).winner,-1);
    restored.close();
    console.log('PASS live host timeout without result, ms',elapsed);
  }
  watcher.close();
  b.close();
  console.log('PASS private friend room, default spectator view hides both hands');
}
async function match() {
  let a = await connect('first',{viewEncoding:'zlib-v1'});
  const b = await connect('second',{viewEncoding:'zlib-v1'});
  const stranger = await connect('third');
  await a.next('lobby');
  await refused(a,{op:'queue',code:'x'},'DECK');
  a.send({op:'queue',code});
  await a.next('queued');
  await refused(a,{op:'queue',code},'QUEUE');
  a.send({op:'cancel'});
  await a.next('lobby');
  a.send({op:'queue',code});
  await a.next('queued');
  b.send({op:'queue',code});
  const {room,host,mode} = await a.next('room',m=>m.state==='playing');
  assert.deepEqual([host,mode],['','match']);
  await refused(stranger,{op:'join',room,watch:true},'UNKNOWN');
  stranger.send({op:'list'});
  assert(!(await stranger.next('list')).rooms.some(m=>m.room===room));
  await refused(b,{op:'publish',room,base:0,views:[]},'HOST');
  await refused(b,{op:'act',room,revision:1,ids:[]},'TURN');
  await refused(a,{op:'act',room,revision:2,ids:[]},'STALE');
  await refused(a,{op:'act',room,revision:1,ids:[111111]},'ILLEGAL');
  const oldView = await getView(a,room,0);
  const original = a;
  a = await connect('first',{device:random()});
  await original.next('kicked');
  assert.deepEqual(await getView(a,room,0),oldView);
  await getView(b,room,1);
  a.send({op:'act',room,revision:1,ids:[]});
  const next = await getView(a,room,0);
  const other = await getView(b,room,1);
  a.close();
  const paused = await b.next('room',m=>m.state==='paused');
  assert.equal(paused.remaining,120);
  await refused(b,{op:'act',room,revision:other.revision,ids:[]},'PAUSED');
  a = await connect('first',{device:random()});
  assert.deepEqual(await getView(a,room,0),next);
  assert.equal(other.step,'mulligan');
  b.send({op:'act',room,revision:other.revision,ids:[]});
  const seats = [a,b];
  let count = 2;
  const states = new Set();
  while (true) {
    const views = await Promise.all(seats.map((c,i)=>getView(c,room,i)));
    const base = views[0];
    assert.equal(base.revision,views[1].revision);
    assert.equal(base.rawActor,views[1].rawActor);
    assert.equal(base.active,1-views[1].active);
    for (const i of [0,1]) {
      assert.equal(views[i].players[0].hand_count,views[1-i].players[1].hand_count);
      assert(!seats[i].messages.some(m=>m.op==='host_start' || m.op==='host_act'));
    }
    if (base.done) {
      for (const c of seats) {
        const end = await c.next('end');
        assert.deepEqual([end.winner,end.reason,end.rated],[base.rawWinner,base.reason,false]);
      }
      console.log('PASS server match, hidden views, takeover and reconnect, turn',base.turn,'actions',count,base.reason);
      break;
    }
    const actor = base.rawActor;
    const v = views[actor];
    states.add(v.step);
    assert(++count < 600);
    seats[actor].send({op:'act',room,revision:base.revision,ids:v.suggested});
    await delay(10);
  }
  assert(states.has('main') && states.has('payment') && states.has('attack'));
  for (const c of [a,b,stranger]) c.close();
}

try {
  const lines = createInterface({input:server.stdout,crlfDelay:Infinity});
  const [line] = await once(lines,'line',{signal: AbortSignal.timeout(10000)});
  assert.match(line,/^LISTENING 127\.0\.0\.1:\d+$/);
  url = 'ws://' + line.slice(10);
  await connect('alice',{token:random()},'AUTH');
  await connect('alice',{pack:random()},'PACK');
  await friends();
  await match();
  if (compressed) {
    assert(binaryViews > 10,'expected compressed views for opted-in players');
    console.log('PASS independent zlib views and legacy takeover',binaryViews);
  }
  console.log('PASS P4 WebSocket on loopback',version);
} finally {
  for (const c of clients) c.close();
  for (const child of children) child.kill();
  unlinkSync(file);
  rmdirSync(scratch);
}
