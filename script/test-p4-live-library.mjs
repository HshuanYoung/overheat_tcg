// Read-only cross-check against the staging Web API. Optional --lock <build>
// creates and removes one temporary Web deck and plays a private friend game.
// Only the two generated identities seeded with seed-p4-library.mjs are allowed.
import { execFileSync } from 'node:child_process';
import { on, once } from 'node:events';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

function check(ok, message) {
  if (!ok) throw new Error(message);
}
async function api(path, body, token, status=200, method=body?'POST':'GET') {
  const res = await fetch('https://hsyoung.icu/api/'+path, {
    method,redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined
  });
  check(res.status===status, path+' HTTP '+res.status+' (expected '+status+')');
  if (status===200) return await res.json();
}

async function verifyAccount({id,username,password}, code) {
  const web = await api('login',{username,password});
  const device = randomBytes(32).toString('hex');
  const game = await api('client/login',{username,password,device});
  const route = 'client/library';
  try {
    check(game.user===id && game.session && web.token,'identity mismatch');
    const {decks} = await api('user/decks',null,web.token);
    const {collection} = await api('user/collection',null,web.token);
    const snapshot = await api(route,{device},game.session);
    check(snapshot.user===id && snapshot.username===username && snapshot.displayName,'profile mismatch');
    check(decks.length===1 && snapshot.decks.length===1,'unexpected deck count');
    const [deck] = snapshot.decks;
    check(deck.name===decks[0].name && deck.usable && deck.count===50 &&
      deck.code===code && !deck.missingCount,'incorrect deck, share code or ownership');
    const counted = {};
    for (const entry of decks[0].cards) {
      const key = entry.id.replace(/:adjusted$/,'');
      counted[key] = (counted[key]||0)+1;
    }
    check(isDeepStrictEqual(counted,collection) && isDeepStrictEqual(collection,snapshot.inventory),
      'Web and client inventory differ');
    await api(route,{device,user:id},game.session,400);
    await api(route,{device:randomBytes(32).toString('hex')},game.session,401);
    console.log('PASS Web and client agree on one 50-card deck and',Object.keys(counted).length,'distinct owned printings');
  } finally {
    await api('client/logout',{},game.session);
  }
  await api(route,{device},game.session,401);
  await api('user/profile',null,web.token);
  return {token:web.token,deck:(await api('user/decks',null,web.token)).decks[0],code};
}

async function checkLock(build, original, alternate) {
  const {token,deck,code} = original;
  const pack=readFileSync(join(build,'full/pack_version.hpp'),'utf8').match(/[0-9a-f]{64}/)[0];
  const binary=join(build,process.platform==='win32'?'overheat_full.exe':'overheat_full');
  const name='P4-QA-'+randomBytes(10).toString('hex');
  const sessions=[], sockets=[];
  const deadline=AbortSignal.timeout(90000);
  async function connect({username,password,id}) {
    const device=randomBytes(32).toString('hex');
    const auth=await api('client/login',{username,password,device});
    sessions.push(auth.session);
    const ws=new WebSocket('wss://hsyoung.icu/battle/');
    sockets.push(ws);
    const inbox=on(ws,'message',{signal:deadline,close:['close']});
    await once(ws,'open',{signal:deadline});
    function send(data){ws.send(JSON.stringify(data));}
    async function next(op,filter=()=>true) {
      for (;;) {
        const event=await inbox.next();
        check(!event.done,'connection closed while waiting for '+op);
        const data=JSON.parse(event.value[0].data);
        if(data.op===op && filter(data)) return data;
        check(data.op==='room','unexpected server response while waiting for '+op);
      }
    }
    send({op:'login',pack,token:auth.token,device});
    check((await next('welcome')).user===id,'unexpected seat owner');
    await next('lobby');
    return {send,next,library:()=>api('client/library',{device},auth.session)};
  }
  const created=await api('user/decks',{name,cards:deck.cards},token);
  check(/^[a-z0-9]{1,32}$/.test(created.id) && created.id!==deck.id,'unexpected temporary id');
  const path='user/decks/'+created.id;
  async function verifyCopy() {
    const rows=(await api('user/decks',null,token)).decks;
    check(rows.some(d=>d.id===created.id && d.name===name),'temporary deck no longer belongs to this test');
  }
  try {
    await verifyCopy();
    const a=await connect(users[0]), b=await connect(users[1]);
    const current=async()=> (await a.library()).decks.find(d=>d.name===name)?.code;
    check(await current()===code,'temporary Web deck not visible to its owner');
    a.send({op:'create'});
    const {room}=await a.next('room');
    b.send({op:'join',room});
    check((await b.next('room')).seat===1,'wrong friend seat');
    a.send({op:'ready',code});
    await a.next('room',r=>r.players[0].ready);
    // Change only the new copy after the server has already locked it.
    await api(path,{name,cards:alternate.deck.cards},token,200,'PUT');
    const changed=await current();
    check(changed===alternate.code && changed!==code,'Web edit not reflected by next read');
    a.send({op:'ready',code:changed});
    check((await a.next('error')).code==='LOCKED','second ready replaced a locked deck');
    b.send({op:'ready',code:alternate.code});
    const {start}=await a.next('host_start');
    const exact=(refs,entries)=>isDeepStrictEqual([...refs].sort(),entries.map(c=>c.id).sort());
    check(exact(start.deck,deck.cards) && exact(start.opponent,alternate.deck.cards),
      'ready deck changed during Web edit');
    const commands=[start,...[0,1,2].map(seat=>({op:'project',seat,openHands:false}))];
    const result=execFileSync(binary,[],{input:commands.map(m=>JSON.stringify(m)).join('\n')+'\n',
      encoding:'utf8',windowsHide:true,timeout:15000}).trim().split(/\r?\n/).map(line=>JSON.parse(line));
    check(result.length===4 && result.every(v=>!v.error),'friend host startup failed');
    a.send({op:'publish',room,base:0,views:result.slice(1)});
    await Promise.all([a.next('view'),b.next('view')]);
    b.send({op:'surrender',room});
    const ends=await Promise.all([a.next('end'),b.next('end')]);
    check(ends.every(m=>m.winner===0 && m.reason==='SURRENDER' && !m.rated),'friend outcomes disagree');
  } finally {
    for(const ws of sockets) ws.close();
    const logouts=await Promise.allSettled(sessions.map(s=>api('client/logout',{},s)));
    await verifyCopy();
    await api(path,null,token,200,'DELETE');
    const remaining=(await api('user/decks',null,token)).decks;
    check(remaining.length===1 && isDeepStrictEqual(remaining[0],deck),'original deck changed');
    check(logouts.every(r=>r.status==='fulfilled'),'game logout failed');
  }
  console.log('PASS Web edit after ready left the exact host deck locked, private duel completed and test copy removed');
}

const users = JSON.parse(readFileSync(0,'utf8'));
const batch = /^p4t_([0-9a-f]{24})_1$/.exec(users?.[0]?.id)?.[1];
check(batch && users.length===2 && users.every((p,i)=>p.id==='p4t_'+batch+'_'+(i+1) &&
  p.username==='p4t_'+batch.slice(0,12)+'_'+(i+1) && /^[0-9a-f]{48}$/.test(p.password)),
  'expected generated staging pair');
const original=await verifyAccount(users[0],'GihIjIjYGTovnjmfgpP_JeoLo_uA');
const alternate=await verifyAccount(users[1],'GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw');
console.log('PASS adjusted ownership, device binding, extra fields rejected and game logout leaves Web active');
if(process.argv[2]==='--lock' && process.argv[3]) await checkLock(process.argv[3],original,alternate);
