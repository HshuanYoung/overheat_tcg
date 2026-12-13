// Staging-only account coexistence check. Never use production credentials.
import { randomBytes } from 'node:crypto';
import { once, on } from 'node:events';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const [fixture] = JSON.parse(readFileSync('build/p4-cloud-test/accounts.json','utf8'));
assert(/^p4t_[0-9a-f]{12}_1$/.test(fixture.username) && /^p4t_[0-9a-f]{24}_1$/.test(fixture.id));
const pack = readFileSync('build/p4-cloud/full/pack_version.hpp','utf8').match(/[0-9a-f]{64}/)[0];
const credentials = {username:fixture.username,password:fixture.password};
const sessions = new Set();
const sockets = new Set();
const inbox = new Map();
async function api(path, body, bearer, expected = 200) {
  const result = await fetch('https://hsyoung.icu/api/'+path, {
    method: body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{'content-type':'application/json',...(bearer ? {authorization:'Bearer '+bearer} : {})},
    body:body ? JSON.stringify(body) : undefined
  });
  assert.equal(result.status,expected,path);
  if (expected === 200) return result.json();
}
async function packet(socket, type) {
  let timer;
  const next = await Promise.race([inbox.get(socket).next(),new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('Timeout waiting for '+type)),12000);
  })]).finally(()=>clearTimeout(timer));
  const [event] = next.value;
  const data = JSON.parse(event.data);
  assert.equal(data.op,type);
  return data;
}
async function connect(auth,device,replay=false) {
  const socket = new WebSocket('wss://hsyoung.icu/battle/');
  sockets.add(socket);
  inbox.set(socket,on(socket,'message'));
  await once(socket,'open',{signal:AbortSignal.timeout(8000)});
  socket.send(JSON.stringify({op:'login',token:auth.token,pack,device}));
  if (replay) {
    assert.equal((await packet(socket,'error')).code,'AUTH');
    return;
  }
  const welcome = await packet(socket,'welcome');
  assert(welcome.user===fixture.id && welcome.pack===pack);
  await packet(socket,'lobby');
  return socket;
}
async function login() {
  const device = randomBytes(32).toString('hex');
  const auth = await api('client/login',{...credentials,device});
  sessions.add(auth.session);
  const ws = await connect(auth,device);
  return {device,auth,ws};
}
async function signOut(user) {
  await api('client/logout',{},user.auth.session);
  sessions.delete(user.auth.session);
}
try {
  const web = await api('login',credentials);
  await api('user/profile',null,web.token);
  const first = await login();
  await api('user/profile',null,web.token);
  await connect(first.auth,first.device,true);
  const anotherWeb = await api('login',credentials);
  first.ws.send(JSON.stringify({op:'list'}));
  await packet(first.ws,'list');
  console.log('PASS Web profile and WSS survive login on the other channel, consumed ticket rejected');
  const kicked = packet(first.ws,'kicked');
  const second = await login();
  await kicked;
  sessions.delete(first.auth.session);
  await api('client/ticket',{device:first.device},first.auth.session,401);
  await api('user/profile',null,anotherWeb.token);
  console.log('PASS second game client replaces only the old game connection and revokes its refresh token');
  second.ws.close();
  await signOut(second);
  await api('client/ticket',{device:second.device},second.auth.session,401);
  await api('user/profile',null,anotherWeb.token);
  console.log('PASS game logout invalidates refresh and leaves Web profile accessible');
} finally {
  for (const sock of sockets) { await inbox.get(sock).return(); sock.close(); }
  for (const session of sessions) await api('client/logout',{},session).catch(()=>{});
}
