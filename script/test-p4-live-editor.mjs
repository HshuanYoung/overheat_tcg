// Isolated staging pair only. Pipe the JSON array from the DPAPI helper via stdin.
// node script/test-p4-live-editor.mjs
// node script/test-p4-live-editor.mjs --cleanup-godot p4godot_<16 lowercase hex digits>
// The second mode reads back and removes exactly one Godot copy via Web only.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';

const hex=n=>randomBytes(n).toString('hex');
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const clientId=/^c_[0-9a-f]{32}$/;
const key=/^[0-9a-f]{64}$/;
// SHA-256 of JSON.stringify(refs.map(id=>({id}))), in overheat_share decode
// order, exactly as script/seed-p4-library.mjs inserted these two fixtures.
const seeds=[
  ['钢铁阵线','GihIjIjYGTovnjmfgpP_JeoLo_uA','bb253b246a6cd88951eeb2419c6b6e78e9927f989e544aabe2d1fd81cea9e0eb'],
  ['冒险者公会','GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw','e579782ef20ce6c99e3e8235cc12702a9de7c4184803df4291a9acabf681d6d3']
];
class Failure extends Error {}
function check(ok,why) {if(!ok) throw new Failure(why);}
function safe(error) {return error instanceof Failure?error.message:'transport or JSON failure';}

async function api(path,token,body,status=200,method=body?'POST':'GET') {
  const response=await fetch('https://hsyoung.icu/api/'+path,{
    method,redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined
  });
  const label=method+' '+path.replace(/user\/decks\/.+$/,'user/decks/:id');
  const alternatives=Array.isArray(status);
  check(alternatives?status.includes(response.status):response.status===status,
    label+' HTTP '+response.status+' expected '+status);
  const data=await response.json();
  if(response.status!==200) check(data?.error,label+' missing error');
  return alternatives?{status:response.status,data}:data;
}
const webRows=async p=>(await api('user/decks',p.web)).decks;
const stock=async p=>(await api('user/collection',p.web)).collection;
const matching=(deck,expected)=>deck?.name===expected.name && same(deck.cards,expected.cards);
function owned(cards) {
  const result={};
  for(const {id} of cards) {
    const k=id.replace(/:adjusted$/,'');
    result[k]=(result[k]||0)+1;
  }
  return result;
}
async function webAccount({id,username,password},index,extra=false) {
  const {user,token}=await api('login',null,{username,password});
  check(user?.uid===id && user.username===username && token,'Web identity mismatch');
  const p={id,username,web:token,device:hex(32),copies:new Map()};
  const rows=await webRows(p);
  const [name,code,hash]=seeds[index];
  const seed=rows.find(row=>row.name===name);
  check(rows.length===(extra?2:1) && /^[a-f0-9]{16}$/.test(seed?.id) && key.test(seed.revision) &&
    digest(seed.cards)===hash,
    'unexpected staging deck set or seed');
  p.seed=seed;
  p.code=code;
  p.inventory=await stock(p);
  check(same(p.inventory,owned(seed.cards)),'unexpected initial inventory');
  return p;
}
async function finalWeb(p) {
  check(same(await webRows(p),[p.seed]),'original Web deck changed or copies remain');
  check(same(await stock(p),p.inventory),'Web inventory changed');
  await api('user/profile',p.web);
}

async function library(p) {
  const data=await api('client/library',p.session,{device:p.device});
  const seed=data.decks.find(d=>d.id===p.seed.id);
  check(data.user===p.id && data.username===p.username && same(data.inventory,p.inventory),
    'client identity or inventory changed');
  check(seed && matching(seed,p.seed) && seed.editable && key.test(seed.revision) &&
    seed.usable && seed.code===p.code && seed.count===50 && seed.missingCount===0,'client seed mismatch');
  check(data.decks.length===1+p.copies.size && data.decks.every(d=>d===seed || p.copies.has(d.id)),
    'unexpected client deck list');
  return data.decks;
}
async function logout(p) {
  if(!p.session) return;
  const session=p.session;
  check((await api('client/logout',session,{})).ok,'logout failed');
  p.session=null;
  await api('client/library',session,{device:p.device},401);
  return session;
}

// Pre-register the exact ID and allowed payloads BEFORE sending a create,
// so even a lost response cannot make us fall back to deleting by name.
function plan(p,name,cards) {
  const requestId=hex(16);
  const id='c_'+digest([p.id,requestId]).slice(0,32);
  check(!p.copies.has(id) && id!==p.seed.id,'unexpected ID collision');
  p.copies.set(id,[{name,cards}]);
  return {id,create:{name,cards,requestId}};
}
function permit(p,id,next) {
  check(clientId.test(id) && id!==p.seed.id && p.copies.has(id),'not a test copy');
  p.copies.get(id).push(next);
}
function exactCopy(p,rows,id) {
  const deck=rows.find(d=>d.id===id);
  check(clientId.test(id) && id!==p.seed.id && deck && p.copies.get(id)?.some(d=>matching(deck,d)) &&
    rows.filter(d=>d.name===deck.name).length===1 && rows.some(d=>same(d,p.seed)),
    'refusing unrecognized, ambiguous or changed copy');
  return deck;
}
async function remove(p,id) {
  const rows=await webRows(p);
  if(!rows.some(d=>d.id===id)) return false;
  const {revision}=exactCopy(p,rows,id);
  check(key.test(revision),'missing Web revision during cleanup');
  check((await api('user/decks/'+id,p.web,{revision},200,'DELETE')).success,'Web deletion failed');
  p.copies.delete(id);
  return true;
}
async function godot(user,marker) {
  const p=await webAccount(user,0,true);
  const rows=await webRows(p);
  const copy=rows.find(d=>d.name===marker);
  check(rows.length===2 && clientId.test(copy?.id) && copy.id!==p.seed.id &&
    same(copy.cards,p.seed.cards) && copy.createdAt>=p.seed.createdAt,'Godot readback mismatch');
  p.copies.set(copy.id,[{name:marker,cards:p.seed.cards}]);
  check(await remove(p,copy.id),'Godot copy disappeared');
  await finalWeb(p);
  console.log('PASS Godot exact Web readback: ordered 50-card copy removed; source and inventory unchanged');
}

const save=(p,body,status=200,session=p.session)=>
  api('client/deck/save',session,{device:p.device,requestId:hex(16),...body},status);
async function readback(p,id,expected,missing=0) {
  const web=exactCopy(p,await webRows(p),id);
  const deck=(await library(p)).find(d=>d.id===id);
  check(matching(web,expected) && matching(deck,expected) && deck.editable &&
    key.test(deck.revision) && web.revision===deck.revision &&
    deck.count===expected.cards.length,'Web or client readback mismatch');
  check(deck.count===50 ? deck.usable && deck.code && deck.missingCount===missing :
    !deck.usable && !deck.code,'incorrect legality or missing count');
  return deck;
}
async function apply(p,id,payload,expected,missing=0) {
  permit(p,id,expected);
  const response=await save(p,payload);
  const deck=await readback(p,id,expected,missing);
  check(response.user===p.id && response.deck?.id===id && response.deck.revision===deck.revision &&
    matching(response.deck,expected) && deck.revision!==payload.revision,'inconsistent save receipt');
  return deck;
}
async function exercises(other,p) {
  const tag='p4edit_'+hex(8)+'_';
  const cards=structuredClone(p.seed.cards);
  check(cards.slice(0,2).every(c=>c.id==='102050090:SR:adjusted'),'adjusted fixture missing');
  cards[0].skinEnabled=true;
  const a=plan(p,tag+'new',cards);
  const first=await apply(p,a.id,a.create,a.create);
  const retry=await save(p,a.create);
  check(retry.deck?.id===a.id && retry.deck.revision===first.revision && first.code===p.code,
    'create retry duplicated or changed copy');
  const renamed={name:tag+'rename',cards};
  const second=await apply(p,a.id,{id:a.id,revision:first.revision,name:renamed.name},renamed);
  const changed={name:renamed.name,cards:[...cards.slice(0,49),{id:'105110381:C'}]};
  const third=await apply(p,a.id,{id:a.id,revision:second.revision,...changed},changed,1);
  check(third.code!==first.code,'changed card did not change share code');
  const path='user/decks/'+a.id;
  await api(path,p.web,{...renamed,revision:second.revision},409,'PUT');
  await api(path,p.web,{revision:second.revision},409,'DELETE');
  await api(path,other.web,{...changed,revision:third.revision},404,'PUT');
  await api(path,other.web,{revision:third.revision},404,'DELETE');
  check((await readback(p,a.id,changed,1)).revision===third.revision,'stale Web operation changed copy');
  console.log('PASS stale Web edits and deletes rejected, both accounts isolated after client save');
  const mixed=structuredClone(changed);
  mixed.cards[1].id='102050090:SR';
  await save(p,{id:a.id,revision:third.revision,...mixed},400);
  check((await readback(p,a.id,changed,1)).revision===third.revision,'mixed versions changed the copy');
  console.log('PASS create/retry, rename, edit, skin and adjusted IDs, missing stock, mixed-version rejection');

  const b=plan(p,tag+'copy',third.cards);
  const saved=await apply(p,b.id,b.create,b.create,1);
  check(saved.code===third.code && saved.id!==a.id,'save-as changed the source');
  const draft={name:b.create.name,cards:saved.cards.slice(0,49)};
  const stale=await apply(p,b.id,{id:b.id,revision:saved.revision,...draft},draft);
  const changedOnWeb={name:tag+'web',cards:[...draft.cards].reverse()};
  permit(p,b.id,changedOnWeb);
  const updated=await api('user/decks/'+b.id,p.web,{...changedOnWeb,revision:stale.revision},200,'PUT');
  check(updated.success,'Web edit failed');
  await save(p,{id:b.id,revision:stale.revision,...draft},409);
  const fresh=await readback(p,b.id,changedOnWeb);
  check(fresh.revision===updated.revision && fresh.revision!==stale.revision,'Web revision mismatch');
  const write={id:b.id,revision:fresh.revision,...draft};
  await save(other,write,404);
  await save(p,{...write,device:hex(32)},401);
  await library(other);
  check((await readback(p,b.id,changedOnWeb)).revision===fresh.revision,'unauthorized write succeeded');
  check((await readback(p,a.id,changed,1)).revision===third.revision,'save-as modified the first copy');
  console.log('PASS save-as, editable 49-card draft, Web-first conflict preserved, account and device isolation');

  // Two authenticated HTTP services, two independent database connections,
  // one base revision. Neither arrival order is assumed.
  const webEdit={name:tag+'web-race',cards:changedOnWeb.cards};
  const appEdit={name:tag+'app-race',cards:draft.cards};
  for(const allowed of [webEdit,appEdit]) permit(p,b.id,allowed);
  const [webResult,appResult]=await Promise.all([
    api('user/decks/'+b.id,p.web,{...webEdit,revision:fresh.revision},[200,409],'PUT'),
    save(p,{id:b.id,...appEdit,revision:fresh.revision},[200,409])
  ]);
  check(webResult.status!==appResult.status,'concurrent edits did not select exactly one writer');
  const winner=webResult.status===200?webEdit:appEdit;
  const receipt=webResult.status===200?webResult.data:appResult.data.deck;
  const actual=await readback(p,b.id,winner);
  check(receipt?.revision===actual.revision && actual.revision!==fresh.revision,
    'concurrent edit receipt does not match committed contents');
  console.log('PASS simultaneous Web and game saves accepted one write, rejected the other with HTTP 409');

  const revoked=await logout(p);
  await save(p,write,401,revoked);
  check(matching(exactCopy(p,await webRows(p),b.id),winner),'revoked session wrote to the copy');
}
async function run(users) {
  const accounts=[];
  try {
    for(const [i,user] of users.entries()){
      const p=await webAccount(user,i);
      accounts.push(p);
      const auth=await api('client/login',null,{username:user.username,password:user.password,device:p.device});
      check(auth.user===p.id && key.test(auth.session),'game identity mismatch');
      p.session=auth.session;
      await library(p);
    }
    await exercises(...accounts);
  } finally {
    const errors=[];
    for(const p of accounts){
      for(const id of [...p.copies.keys()]){
        try {await remove(p,id);} catch(error) {errors.push(safe(error));}
      }
      try {await logout(p);} catch(error) {errors.push(safe(error));}
      try {await finalWeb(p);} catch(error) {errors.push(safe(error));}
    }
    check(!errors.length,'cleanup or final verification: '+errors.join(', '));
  }
  console.log('PASS revoked game session rejected, both Web sessions valid, copies removed, inventories and seeds unchanged');
}

try {
  const args=process.argv.slice(2);
  check(!args.length || (args.length===2 && args[0]==='--cleanup-godot' && /^p4godot_[a-f0-9]{16}$/.test(args[1])),
    'expected no arguments or --cleanup-godot p4godot_<16 lowercase hex digits>');
  check(process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0','TLS verification required');
  const users=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  const batch=/^p4t_([0-9a-f]{24})_1$/.exec(users?.[0]?.id)?.[1];
  check(Array.isArray(users) && users.length===2 && batch && users.every((p,i)=>
    p.id==='p4t_'+batch+'_'+(i+1) && p.username==='p4t_'+batch.slice(0,12)+'_'+(i+1) &&
    typeof p.password==='string' && /^[a-f0-9]{48}$/.test(p.password)),'expected isolated staging pair');
  if(args.length) await godot(users[0],args[1]);
  else await run(users);
} catch(error) {
  console.error('Editor verification failed:',safe(error));
  process.exitCode=1;
}
