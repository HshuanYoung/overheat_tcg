// node script/benchmark-p4-helpers.mjs --before build/p4-cloud/before-helpers.exe --after build/p4-cloud/overheat_full.exe --share build/p4-cloud/overheat_share.exe --adventurer --out NEW.json
// Offline only. Follow native/online/session_pool.hpp: dispatch, then one projection per seat.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const {values:args}=parseArgs({options:{
  before:{type:'string'}, after:{type:'string'}, share:{type:'string'},
  adventurer:{type:'boolean'}, out:{type:'string'}
}});
if (!args.before || !args.after || !args.share || !args.out?.endsWith('.json') ||
    resolve(args.before)===resolve(args.after)) {
  console.error('Usage: --before OLD_CLI --after NEW_CLI --share SHARE_CLI [--adventurer] --out NEW.json');
  process.exit(2);
}
const codes={steel:'GihIjIjYGTovnjmfgpP_JeoLo_uA',adventurer:'GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw'};
const plans=[
  {seed:7,order:'first',deck:'steel',opponent:'steel'},
  {seed:20261213,order:'second',deck:'steel',opponent:'steel'}
];
if (args.adventurer) plans.push(
  {seed:19,order:'first',deck:'adventurer',opponent:'steel'},
  {seed:443,order:'second',deck:'adventurer',opponent:'adventurer'}
);
const builds=['before','after'];
const now=()=>performance.now();
const round=n=>Math.round(n*1000)/1000;
const digest=data=>createHash('sha256').update(data).digest('hex');
class CheckError extends Error {}
function check(ok,what) {if(!ok) throw new CheckError(what);}
function loadDeck(name) {
  const result=execFileSync(resolve(args.share),[],{input:codes[name]+'\n',encoding:'utf8',
    stdio:['pipe','pipe','ignore'],windowsHide:true,timeout:10000});
  const [ok,valid,...cards]=result.trim().split(/\s+/);
  check(ok==='OK' && valid==='valid' && cards.length===50,'invalid '+name+' deck');
  if(name==='adventurer') check(cards.includes('102050090:SR:adjusted'),'missing adjusted printing');
  return cards;
}

// Keep one process per seat-independent session. Never echo console output,
// parser errors, card names or selections into the benchmark report.
function engine(name) {
  const child=spawn(resolve(args[name]),[],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  child.on('error',()=>child.stdout.destroy());
  child.stdin.on('error',()=>child.stdout.destroy());
  async function call(request) {
    const timer=setTimeout(()=>child.kill(),30000);
    try {
      child.stdin.write(request+'\n');
      const line=await lines.next();
      if(line.done) throw new CheckError(name+' CLI stopped or timed out');
      return JSON.parse(line.value);
    } finally {clearTimeout(timer);}
  }
  return {call,close(){child.stdin.end();if (child.exitCode===null) child.kill();}};
}
const project=[0,1].map(seat=>JSON.stringify({op:'project',seat}));
async function dispatch(client,request) {
  const start=now();
  const raw=await client.call(request);
  const acted=now();
  if(raw.error!=='' || raw.luaError) return {raw};
  const first=await client.call(project[0]);
  const projected=now();
  const second=await client.call(project[1]);
  const end=now();
  return {raw,views:[first,second],ms:{total:end-start,act:acted-start,
    project0:projected-acted,project1:end-projected}};
}
function compare(a,b,game) {
  // Compare decoded JSON, including suggestions and events, without relying
  // on serialization order of object keys.
  check(isDeepStrictEqual(a.raw,b.raw),'different raw results');
  check(a.raw.error==='' && !a.raw.luaError,'both builds rejected command');
  ++game.rawMatches;
  for(const seat of [0,1]){
    const v=a.views[seat];
    check(isDeepStrictEqual(v,b.views[seat]),'different projection '+seat);
    check(v.error==='' && !v.luaError && v.revision===a.raw.revision && v.rawActor===a.raw.actor &&
      v.done===a.raw.done && v.rawWinner===a.raw.winner,'inconsistent projection '+seat);
    check(v.players[1].hand.length===0,'visible opponent hand');
    if(v.rawActor!==seat || v.done) check(!v.options.length && !v.buttons.length &&
      !v.suggested.length && !v.pending,'private controls exposed');
    ++game.projectionMatches;
  }
}
async function checkOrder(clients,expected,game) {
  // Compare private state too. Check points never affect the timed VMs via
  // a resume: load each save on the opposite build in a separate process.
  const snapshots=[];
  for(const name of builds){
    const response=await clients[name].call('{"op":"save"}');
    check(response.error==='' && response.save?.game,'snapshot unavailable');
    const {game,packVersion,rng}=response.save;
    const orders=['A','B'].map(side=>game.players[side].deck.map(card=>card.uniqueId));
    check(packVersion && Number.isInteger(rng) && orders.flat().every(Boolean),'invalid snapshot');
    snapshots.push(response.save);
  }
  check(isDeepStrictEqual(...snapshots),'private snapshot differs');
  for(const [i,name] of builds.entries()) {
    const reader=engine(name);
    try {
      const restored=await dispatch(reader,JSON.stringify({op:'resume',save:snapshots[1-i]}));
      check(isDeepStrictEqual(restored.raw,expected.raw) && isDeepStrictEqual(restored.views,expected.views),
        name+' could not recover identical views from the opposite build');
    } finally {reader.close();}
  }
  game.snapshotPairs=(game.snapshotPairs||0)+1;
  return snapshots[0].packVersion;
}
function distribution(samples) {
  samples.sort((a,b)=>a-b);
  const at=q=>round(samples[Math.ceil(q*samples.length)-1]);
  return {samples:samples.length,totalMs:round(samples.reduce((s,v)=>s+v,0)),
    p50:at(.50),p95:at(.95),p99:at(.99),max:at(1)};
}
function summarize(rows) {
  if(!rows.length) return null;
  const stats={};
  for(const name of builds) {
    stats[name]=Object.fromEntries(['total','act','project0','project1'].map(field=>
      [field,distribution(rows.map(row=>row[name][field]))]));
  }
  const a=stats.before.total,b=stats.after.total;
  stats.reductionPct=Object.fromEntries(['totalMs','p50','p95'].map(key=>
    [key,round(100*(1-b[key]/a[key]))]));
  return stats;
}
const rows=[];
async function replay(plan,decks,game,index) {
  const clients={},trace=createHash('sha256');
  const start={op:'start',auto:false,seed:plan.seed,order:plan.order,
    deck:decks[plan.deck],opponent:decks[plan.opponent]};
  let request=start,previous,step='start';
  const offset=rows.length;
  try {
    for(const name of builds) clients[name]=engine(name);
    for(let i=0;i<=600;i++){
      const line=JSON.stringify(request);
      const pair={};
      for(const name of (i+index)%2?['after','before']:builds) pair[name]=await dispatch(clients[name],line);
      compare(pair.before,pair.after,game);
      const {raw,views}=pair.before;
      if(!i) {
        game.pack=await checkOrder(clients,pair.before,game);
        game.openingOrderChecked=true;
      } else {
        // advance() can resolve additional forced substeps in one human action.
        check(raw.revision>previous.revision,'stale revision');
        const {before,after}=pair;
        rows.push({step,before:before.ms,after:after.ms});
        game.trace.push([previous.revision,previous.turn,step,round(before.ms.total),round(after.ms.total)]);
        trace.update(line+'\n');
        if(!raw.done && i%50===0)
          check(await checkOrder(clients,pair.before,game)===game.pack,'pack changed');
      }
      if(raw.done){
        check([0,1].includes(raw.winner) && /^[A-Z0-9_]{1,64}$/.test(raw.reason) &&
          !['SURRENDER','RULE_ERROR','TIMEOUT'].includes(raw.reason),'unexpected ending');
        check(await checkOrder(clients,pair.before,game)===game.pack,'pack changed');
        game.finalOrderChecked=true;
        Object.assign(game,{result:'natural',winner:raw.winner,reason:raw.reason,turn:raw.turn});
        break;
      }
      check(i<600,'action limit reached');
      previous=views[raw.actor];
      step=previous.step;
      const ids=previous.suggested;
      check(/^[a-z_]{1,32}$/.test(step) && Array.isArray(ids) && ids.every(Number.isInteger) &&
        !ids.includes(9999),'invalid policy output');
      request={op:'act',revision:previous.revision,ids};
    }
  } catch(error) {
    game.failure={revision:previous?.revision??0,step,
      issue:error instanceof CheckError?error.message:'CLI or response failure'};
  } finally {
    for(const client of Object.values(clients)) client.close();
    game.actions=rows.length-offset;
    game.commandSha256=trace.digest('hex');
    game.ms=summarize(rows.slice(offset));
  }
}
const report={
  startedAt:new Date().toISOString(),platform:process.platform,arch:process.arch,node:process.version,
  binaries:Object.fromEntries([...builds,'share'].map(name=>[name,{file:basename(args[name]),sha256:digest(readFileSync(args[name]))}])),
  method:'Fresh CLI pair per game. Use the acting seat’s projected suggestion, including mulligans. '+
    'Alternate which build runs first per action. Wall time from writing act through parsing project 0 and project 1. '+
    'Includes local pipe and JSON overhead. Excludes startup, start, snapshots and comparisons. '+
    'Nearest-rank percentiles, pooled by matched action. Reduction = 100 × (1 − after / before). '+
    'No server queue, network, concurrent rooms, graphics or frame rate measured.',
  traceColumns:['revision','turn','step','beforeMs','afterMs'],games:[]
};
const decks={steel:loadDeck('steel')};
if(args.adventurer) decks.adventurer=loadDeck('adventurer');
report.decks=Object.fromEntries(Object.keys(decks).map(name=>[name,codes[name]]));
const fd=openSync(args.out,'wx',0o600);
try {
  for(const [index,plan] of plans.entries()){
    const game={...plan,result:'incomplete',rawMatches:0,projectionMatches:0,trace:[]};
    report.games.push(game);
    await replay(plan,decks,game,index);
    console.log(plan.seed,game.result,game.actions,game.reason||game.failure);
  }
  report.natural=report.games.filter(g=>g.result==='natural').length;
  report.actions=rows.length;
  report.ms=summarize(rows);
  report.byStepMs=Object.fromEntries([...new Set(rows.map(r=>r.step))].map(step=>
    [step,summarize(rows.filter(row=>row.step===step))]));
  report.passed=report.natural===plans.length;
  writeFileSync(fd,JSON.stringify(report)+'\n');
  console.log({natural:report.natural,actions:report.actions,before:report.ms?.before.total,
    after:report.ms?.after.total,reductionPct:report.ms?.reductionPct});
  if(!report.passed) process.exitCode=1;
} finally {closeSync(fd);}
