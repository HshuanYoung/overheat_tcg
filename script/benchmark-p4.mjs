// Local-only P4 smoke/load run. Node 22+ with built-in WebSocket.
// node script/benchmark-p4.mjs --binary build/p4/overheat_online.exe --count 2
// Repeat with --count 100. Redirect stdout to capture the JSON report.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values } = parseArgs({options:{
  binary:{type:'string',default:'build/p4/overheat_online'+(process.platform==='win32'?'.exe':'')},
  count:{type:'string',default:'100'}
}});
const binary=resolve(values.binary), count=Number(values.count);
assert.ok(Number.isInteger(count) && count%2===0 && count>=2 && count<=100,'--count expects 2,4,...,100');
const binarySha256=createHash('sha256').update(readFileSync(binary)).digest('hex');
const header=readFileSync(join(dirname(binary),'full','pack_version.hpp'),'utf8');
const pack=header.match(/overheat_pack_version\[\]\s*=\s*"([0-9a-f]{64})"/)?.[1];
assert.ok(pack,'Build overheat_online and full/pack_version.hpp in the same directory');
const deck='GihIjIjYGTovnjmfgpP_JeoLo_uA';
const times={}, memory={}, clients=[];
const now=()=>performance.now();
const round=x=>Math.round(x*100)/100;
function record(key,ms) {
  (times[key]??=[]).push(ms);
}
function distribution(samples) {
  samples.sort((a,b)=>a-b);
  const at=p=>round(samples[Math.ceil(p*samples.length)-1]);
  return {samples:samples.length,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1)};
}

// Sample only our child. OS high-water marks include transient peaks between
// the three samples. Windows PowerShell startup is outside measured phases.
function resident(pid) {
  let current,peak;
  if (process.platform==='win32') {
    const cmd=`$p=Get-Process -Id ${pid} -ErrorAction Stop; $p.WorkingSet64; $p.PeakWorkingSet64`;
    [current,peak]=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],
      {encoding:'utf8',windowsHide:true,timeout:10000}).trim().split(/\s+/).map(Number);
  } else if (process.platform==='linux') {
    const info=readFileSync('/proc/'+pid+'/status','utf8');
    current=Number(info.match(/VmRSS:\s+(\d+)/)?.[1])*1024;
    peak=Number(info.match(/VmHWM:\s+(\d+)/)?.[1])*1024;
  } else return null;
  assert.ok(current>0 && peak>=current,'server memory counters unavailable');
  return {rssMiB:round(current/1048576),peakRssMiB:round(peak/1048576)};
}

const tickets=Object.fromEntries(Array.from({length:count},(_,i)=>['guest'+(i+1),randomBytes(32).toString('hex')]));
const directory=mkdtempSync(join(tmpdir(),'overheat-p4-'));
const file=join(directory,'tickets.json');
const failed=Promise.withResolvers();
const fail=message=>failed.reject(new Error(message));
let service, stopping=false, completed=0;

class Player {
  inbox=[];
  wake=null;
  async connect(url,name,token) {
    this.name=name;
    const start=now();
    const ws=this.ws=new WebSocket(url);
    ws.onopen=()=>{
      record('connect',now()-start);
      this.sent=now();
      this.send({op:'login',pack,token,device:randomBytes(16).toString('hex')});
    };
    ws.onmessage=({data})=>{
      const at=now();
      try {
        const msg=JSON.parse(data);
        if (msg.op==='error') return fail('server error '+msg.code);
        if (msg.op==='end' && msg.reason!=='SURRENDER') return fail('premature end '+msg.reason);
        this.inbox.push({...msg,at});
        this.wake?.();
      } catch { fail('invalid server JSON'); }
    };
    ws.onerror=()=>{if (!stopping) fail('WebSocket error');};
    ws.onclose=event=>{if (!stopping) fail('unexpected close '+event.code);};
    const welcome=await this.next('welcome');
    assert.equal(welcome.user,name);
    assert.equal(welcome.pack,pack);
    record('login',welcome.at-this.sent);
    await this.next('lobby');
  }
  send(msg) {this.ws.send(JSON.stringify(msg));}
  async next(op) {
    for (;;) {
      if (!this.inbox.length) await new Promise(done=>{this.wake=done;});
      this.wake=null;
      const msg=this.inbox.shift();
      if (msg.op==='queued') continue;
      if (msg.op==='room') {
        assert.equal(msg.mode,'match');
        assert.ok(msg.seat===0 || msg.seat===1);
        assert.equal(msg.players[msg.seat].user,this.name);
        this.seat=msg.seat;
        this.room=msg.room;
        continue;
      }
      assert.equal(msg.op,op);
      if (this.room) assert.equal(msg.room,this.room);
      return msg;
    }
  }
  async view() {
    const {view,at}=await this.next('view');
    assert.equal(view.players[1].hand.length,0,'opponent hand must stay hidden');
    assert.equal(view.error,'');
    assert.ok(!this.state || view.revision>this.state.revision,'stale projection');
    this.state=view;
    this.at=at;
  }
  async queue() {
    this.queued=now();
    this.send({op:'queue',code:deck});
    await this.view();
    record('queueToView',this.at-this.queued);
  }
}

async function toMain(pair) {
  pair.sort((a,b)=>a.seat-b.seat);
  assert.deepEqual(pair.map(p=>p.seat),[0,1]);
  const swapped=new Set();
  for (let n=0;n<8;n++) {
    const first=pair[0].state, second=pair[1].state;
    assert.equal(first.rawActor,second.rawActor);
    assert.equal(first.revision,second.revision);
    const player=pair[first.rawActor];
    const {step,options,revision}=player.state;
    if (step==='main') {
      assert.equal(swapped.size,2,'both seats must complete mulligan');
      for (const p of pair) {
        assert.equal(p.state.phaseKey,'MAIN');
        record('queueToMain',p.at-p.queued);
      }
      return;
    }
    let ids=[];
    if (step==='mulligan') {
      assert.ok(!swapped.has(player.seat) && options.length>0);
      swapped.add(player.seat);
      ids=[options[0].id]; // actually exchange a card on both seats
    } else assert.equal(step,'erosion');
    const sent=now();
    player.send({op:'act',room:player.room,revision,ids});
    await Promise.all(pair.map(p=>p.view()));
    record(step+'ToBothViews',Math.max(...pair.map(p=>p.at))-sent);
  }
  throw new Error('main phase not reached');
}

async function finish(pair) {
  const sent=now();
  pair[0].send({op:'surrender',room:pair[0].room});
  const results=await Promise.all(pair.map(p=>p.next('end')));
  for (const msg of results) {
    assert.equal(msg.winner,1);
    assert.equal(msg.reason,'SURRENDER');
    assert.equal(msg.rated,false);
  }
  record('surrenderToBothEnds',Math.max(...results.map(m=>m.at))-sent);
  completed++;
}

async function run() {
  writeFileSync(file,JSON.stringify(tickets),{mode:0o600});
  service=spawn(binary,['--bind','127.0.0.1','--port','0'],{
    env:{...process.env,OVERHEAT_TICKETS:file,OVERHEAT_TICKET_DIR:'',OVERHEAT_STATE_DIR:''},
    windowsHide:true,stdio:['ignore','pipe','inherit']
  });
  service.once('error',()=>fail('server launch failed'));
  service.once('exit',()=>{if (!stopping) fail('unexpected server exit');});
  const output=createInterface({input:service.stdout});
  const address=await new Promise(resolve=>output.once('line',resolve));
  assert.match(address,/^LISTENING 127\.0\.0\.1:\d+$/);
  const url='ws://'+address.split(' ')[1]+'/';
  memory.startup=resident(service.pid);
  const start=now();
  clients.push(...Object.keys(tickets).map(()=>new Player()));
  await Promise.all(Object.entries(tickets).map(([name,token],i)=>clients[i].connect(url,name,token)));
  const ready=now();
  // Synchronize first so all identities are connected before the queue burst.
  const rooms=new Map();
  await Promise.all(clients.map(async p=>{
    await p.queue();
    if (!rooms.has(p.room)) rooms.set(p.room,[]);
    const pair=rooms.get(p.room);
    pair.push(p);
    assert.ok(pair.length<=2);
    // Move each pair forward immediately. Waiting for all first views would
    // fold the last room's startup time into every queue-to-main sample.
    if (pair.length===2) await toMain(pair);
  }));
  const pairs=[...rooms.values()];
  assert.equal(pairs.length,count/2);
  const main=now();
  memory.allAtMain=resident(service.pid);
  const ending=now();
  await Promise.all(pairs.map(finish));
  const done=now();
  assert.equal(completed,count/2);
  memory.afterEnd=resident(service.pid);
  return {connectAndLogin:round(ready-start),queueThroughMain:round(main-ready),surrender:round(done-ending)};
}

const timeout=setTimeout(()=>fail('benchmark timed out'),120000);
const errors=[];
let phaseMs;
try {
  phaseMs=await Promise.race([run(),failed.promise]);
} catch (e) {
  errors.push(e.message);
  process.exitCode=1;
} finally {
  stopping=true;
  clearTimeout(timeout);
  for (const client of clients) client.ws?.close();
  service?.kill();
  rmSync(file,{force:true});
  rmdirSync(directory);
}
console.log(JSON.stringify({
  localOnly:true,binarySha256,pack,platform:process.platform,node:process.version,clients:count,
  matches:count/2,completed,errors,phaseMs,serverMemory:memory,
  latencyMs:Object.fromEntries(Object.entries(times).map(([k,v])=>[k,distribution(v)])),
  scope:'One fresh server, local loopback. Synchronized queue, one exchange per seat, first main, synchronized surrender. No TLS or external backend.',
  method:'Nearest-rank percentiles. Client wall times from send to receipt, both views or ends use the slower seat. Random deals. Errors stop the run.'
},null,2));
