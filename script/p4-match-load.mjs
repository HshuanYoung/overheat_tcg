// Shared client-only benchmark. No database, process inspection or fixture files here.
// The WAN endpoint and guest identity format are fixed. No redirects, TLS bypass
// or retries with a consumed ticket.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import http from 'node:http';
import https from 'node:https';

export const packVersion='a07abee66e4e8d290152127f248a8deeee287faf9e7a351a9157ee42d823f35e';
const validKey=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value);
const host='hsyoung.icu';
const deck='GihIjIjYGTovnjmfgpP_JeoLo_uA';
const concurrency=4;
const now=()=>performance.now();
const round=n=>Math.round(n*100)/100;
// ws comes with Socket.IO and supports SNI on an explicit loopback address.
const require=createRequire(import.meta.url);
function socketClass() {
  try { return require('ws'); }
  catch { return createRequire(require.resolve('engine.io-client'))('ws'); }
}
const WebSocket=socketClass();
class TestError extends Error {}
function verify(condition,message) {
  if (!condition) throw new TestError(message);
}
export function clientError(error) {
  if (error instanceof TestError) return error.message;
  const code=error?.code;
  return typeof code==='string' && /^E[A-Z_]{2,32}$/.test(code)?code:'client operation failed';
}

export function checkGuests(users,count) {
  verify(Array.isArray(users) && users.length===count && count>=2 && count<=100 &&
    count%2===0,'unexpected guest count');
  const run=/^p4g_([a-f0-9]{24})_1$/.exec(users[0]?.id)?.[1];
  const seen=new Set();
  for (const [i,p] of users.entries()) {
    verify(run && p?.id==='p4g_'+run+'_'+(i+1) && p.username==='guest'+(i+1) &&
      typeof p.password==='string' && /^[a-f0-9]{48}$/.test(p.password) && !seen.has(p.password),
      'invalid staging guest batch');
    seen.add(p.password);
  }
}

function summarize(samples) {
  samples.sort((a,b)=>a-b);
  const at=p=>round(samples[Math.ceil(p*samples.length)-1]);
  return {samples:samples.length,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1)};
}
export function matchReport(mode,count,pack=packVersion) {
  const wan=mode==='wan';
  return {
    startedAt:new Date().toISOString(),node:process.version,mode,pack,clients:count,matches:count/2,
    totals:{authenticated:0,connected:0,started:0,atMain:0,finished:0,loggedOut:0,...(wan?{}:{created:0,removed:0})},
    errors:[],phaseMs:{},latencyMs:{},loginConcurrency:concurrency,
    scope:(wan?'Public HTTPS/WSS to staging.':'Loopback, existing staging service.')+
      ' Admission in batches of four, synchronized queue, one card exchanged per seat, synchronized surrender.',
    method:'Nearest-rank latency from client send to receipt. Both-view and both-end samples use the slower seat.'+
      (wan?'':' Window peak is sampled RSS. HWM and process peak include earlier process lifetime.')
  };
}

export async function playMatches(users,report,{sample,signal}={}) {
  const {mode,pack,clients:count,totals,errors,phaseMs:phases}=report;
  const wan=mode==='wan', tls=mode!=='local';
  verify(['local','nginx','wan'].includes(mode) && validKey(pack),'invalid mode or pack');
  if (wan) verify([2,100].includes(count) && pack===packVersion,'invalid WAN test profile');
  checkGuests(users,count);
  const memberIds=new Set(users.map(p=>p.id));
  const address=wan?host:'127.0.0.1';
  const url=tls?'wss://'+address+'/battle/':'ws://127.0.0.1:19774/';
  const networkTimeout=wan?45000:30000;
  const timings={}, players=[];
  let phase='login',timer,deadline,failure,stopping=false;
  const agent=tls?new https.Agent({keepAlive:true,servername:host,rejectUnauthorized:true}):
    new http.Agent({keepAlive:true});

  function expectedPeer(socket) {
    return (wan || socket.remoteAddress==='127.0.0.1') &&
      (!tls || (socket.encrypted && socket.authorized));
  }
  function record(key,value) {
    (timings[key]??=[]).push(value);
  }

  function post(op,body,session) {
    const json=JSON.stringify(body);
    return new Promise((resolve,reject)=>{
      const request=(tls?https:http).request({
        hostname:address, port:tls?443:31874, path:'/api/client/'+op, method:'POST',agent,
        ...(tls?{servername:host,rejectUnauthorized:true}:{}),
        headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(json),
          ...(tls?{Host:host}:{}),...(session?{Authorization:'Bearer '+session}:{})},
        signal:AbortSignal.timeout(networkTimeout)
      },response=>{
        if (!expectedPeer(response.socket)) {
          response.destroy(); reject(new TestError('unexpected HTTP peer')); return;
        }
        let text='';
        response.setEncoding('utf8');
        response.on('error',reject);
        response.on('data',part=>{
          text+=part;
          if (text.length>8192) response.destroy(new TestError('oversized auth response'));
        });
        response.on('end',()=>{
          if (response.statusCode!==200) return reject(new TestError(op+' HTTP '+response.statusCode));
          try { resolve(JSON.parse(text)); }
          catch { reject(new TestError('invalid auth JSON')); }
        });
      });
      request.on('error',reject);
      request.end(json);
    });
  }

  function abort(error) {
    failure??=error;
    for (const p of players) p.wake?.();
  }
  function check() {
    if (failure) throw failure;
  }
  async function pool(fn,cleanup=false) {
    const pending=players.slice();
    await Promise.all(Array.from({length:Math.min(players.length,concurrency)},async()=>{
      while (pending.length && (cleanup || !failure)) {
        try { await fn(pending.shift()); }
        catch (error) {
          if (cleanup) errors.push('logout: '+clientError(error));
          else abort(error);
        }
      }
    }));
    if (!cleanup) check();
  }

  class Player {
    device=randomBytes(32).toString('hex');
    inbox=[];
    constructor(user) {this.user=user;}
    async login() {
      const {username,password,id}=this.user;
      const start=now();
      const auth=await post('login',{username,password,device:this.device});
      record('httpLogin',now()-start);
      verify(auth.user===id && validKey(auth.session),'wrong auth identity');
      this.session=auth.session;
      ++totals.authenticated;
      verify(validKey(auth.token),'invalid login ticket');
      check();
      const opening=now();
      const ws=this.ws=new WebSocket(url,{
        agent,followRedirects:false,perMessageDeflate:false,maxPayload:2*1024*1024,handshakeTimeout:networkTimeout,
        ...(tls?{servername:host,headers:{Host:host},rejectUnauthorized:true}:{})
      });
      ws.on('error',error=>{if (!stopping) abort(error);});
      ws.on('close',code=>{if (!stopping) abort(new TestError('unexpected socket close '+code));});
      ws.on('message',(data,binary)=>{
        if (stopping) return;
        const at=now();
        try {
          verify(!binary && this.inbox.length<32,'invalid frame or inbox overflow');
          const msg=JSON.parse(data.toString());
          if (msg.op==='error') {
            const code=/^[A-Z_]{1,32}$/.test(msg.code)?msg.code:'REJECTED';
            throw new TestError('server error '+code);
          }
          verify(msg.op!=='end' || msg.reason==='SURRENDER','premature match end');
          if (msg.op==='room') {
            const other=msg.players?.[1-msg.seat]?.user;
            verify(this.queued!==undefined && msg.mode==='match' && /^[0-9]{6}$/.test(msg.room) &&
              [0,1].includes(msg.seat) && msg.players.length===2 && msg.players[msg.seat].user===id &&
              other!==id && memberIds.has(other),'unexpected player or room');
            verify(!this.room || (this.seat===msg.seat && this.room===msg.room && this.other===other),
              'room membership changed');
            this.seat=msg.seat;
            this.room=msg.room;
            this.other=other;
            return;
          }
          this.inbox.push({...msg,at});
          this.wake?.();
        } catch(error) {abort(error);}
      });
      ws.once('open',()=>{
        try {
          verify(expectedPeer(ws._socket),'unexpected WebSocket peer');
          this.sent=now();
          record('connect',this.sent-opening);
          this.send({op:'login',pack,token:auth.token,device:this.device});
        } catch(error) {abort(error);}
      });
      const welcome=await this.next('welcome');
      verify(welcome.user===id && welcome.pack===pack,'wrong WebSocket identity or pack');
      record('login',welcome.at-this.sent);
      await this.next('lobby');
      ++totals.connected;
    }
    send(body) {
      check();
      this.ws.send(JSON.stringify(body));
    }
    async next(op) {
      for (;;) {
        check();
        if (!this.inbox.length) await new Promise(done=>{this.wake=done;});
        this.wake=null;
        check();
        const msg=this.inbox.shift();
        if (msg.op==='queued') continue;
        if (this.room) verify(msg.room===this.room,'wrong room');
        verify(msg.op===op,'unexpected message while waiting for '+op);
        return msg;
      }
    }
    async view() {
      const {view,at}=await this.next('view');
      verify(this.room && view.players[1].hand.length===0 && !view.error &&
        (!this.state || view.revision>this.state.revision),'invalid or stale projection');
      this.state=view;
      this.at=at;
    }
  }

  async function toMain(pair) {
    pair.sort((a,b)=>a.seat-b.seat);
    verify(pair[0].seat===0 && pair[1].seat===1 && pair[0].other===pair[1].user.id &&
      pair[1].other===pair[0].user.id,'seats are not a reciprocal test pair');
    ++totals.started;
    const exchanged=new Set();
    for (let i=0;i<8;i++) {
      const a=pair[0].state,b=pair[1].state;
      verify(a.revision===b.revision && a.rawActor===b.rawActor && [0,1].includes(a.rawActor),'projection mismatch');
      const active=pair[a.rawActor];
      const {step,revision,options}=active.state;
      if (step==='main') {
        verify(exchanged.size===2 && pair.every(p=>p.state.phaseKey==='MAIN' && p.state.turn===1),
          'first main or mulligan missing');
        for (const p of pair) record('queueToMain',p.at-p.queued);
        ++totals.atMain;
        return;
      }
      let ids=[];
      if (step==='mulligan') {
        verify(!exchanged.has(active.seat) && options.length>0,'invalid mulligan');
        exchanged.add(active.seat);
        ids=[options[0].id];
      } else verify(step==='erosion','unexpected opening step');
      const sent=now();
      active.send({op:'act',room:active.room,revision,ids});
      await Promise.all(pair.map(p=>p.view()));
      record(step+'ToBothViews',Math.max(...pair.map(p=>p.at))-sent);
    }
    throw new TestError('first main not reached');
  }

  async function finish(pair) {
    const sent=now();
    pair[0].send({op:'surrender',room:pair[0].room});
    const results=await Promise.all(pair.map(p=>p.next('end')));
    for (const m of results) verify(m.winner===1 && m.reason==='SURRENDER' && m.rated===false,'unexpected match outcome');
    record('surrenderToBothEnds',Math.max(...results.map(m=>m.at))-sent);
    ++totals.finished;
  }

  async function run() {
    phase='login';
    sample?.('beforeLogin');
    if (sample) timer=setInterval(()=>{try {sample();} catch(error) {abort(error);}},report.intervalMs);
    deadline=setTimeout(()=>abort(new TestError('run deadline exceeded')),wan?360000:180000);
    const start=now();
    await pool(p=>p.login());
    const ready=now();
    phases.connectAndLogin=round(ready-start);
    verify(totals.connected===count,'incomplete login batch');
    sample?.('connected');
    phase='match';
    const rooms=new Map();
    const queued=now();
    // Release all clients together. Each room can progress as soon as both
    // views arrive, independently of any slower room's first projection.
    await Promise.all(players.map(async p=>{
      p.queued=now();
      p.send({op:'queue',code:deck});
      await p.view();
      record('queueToView',p.at-p.queued);
      if (!rooms.has(p.room)) rooms.set(p.room,[]);
      const pair=rooms.get(p.room);
      pair.push(p);
      verify(pair.length<=2,'duplicate room');
      if (pair.length===2) await toMain(pair);
    }));
    phases.queueThroughMain=round(now()-queued);
    verify(rooms.size===count/2 && totals.atMain===count/2,'missing matches');
    sample?.('allAtMain');
    phase='surrender';
    const ending=now();
    await Promise.all([...rooms.values()].map(finish));
    phases.surrender=round(now()-ending);
    check();
    verify(totals.finished===count/2,'missing results');
    sample?.('afterEnd');
  }

  function interrupt() {abort(new TestError('interrupted'));}
  signal?.addEventListener('abort',interrupt);
  try {
    players.push(...users.map(user=>new Player(user)));
    if (signal?.aborted) interrupt();
    check();
    await run();
  } catch (error) {
    abort(error);
    errors.push(phase+': '+clientError(error));
  } finally {
    stopping=true;
    clearInterval(timer);
    clearTimeout(deadline);
    // No retries with a consumed ticket. Close only our sockets and revoke every
    // session returned for these test IDs, even if a later handshake failed.
    await Promise.all(players.map(p=>new Promise(resolve=>{
      const ws=p.ws;
      if (!ws || ws.readyState===WebSocket.CLOSED) return resolve();
      const limit=setTimeout(()=>{ws.terminate();resolve();},wan?4000:1500);
      ws.once('close',()=>{clearTimeout(limit);resolve();});
      ws.close();
    })));
    await pool(async p=>{
      if (!p.session) return;
      verify((await post('logout',{},p.session)).ok===true,'session revocation failed');
      ++totals.loggedOut;
    },true);
    agent.destroy();
    signal?.removeEventListener('abort',interrupt);
    report.latencyMs=Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,summarize(v)]));
  }
}
