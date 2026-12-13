// cmake -S native -B build/p4 -DOVERHEAT_ONLINE=ON -DOVERHEAT_CPU_BENCH=ON
// cmake --build build/p4 --target overheat_cpu_bench
// node script/benchmark-p4-cpu.mjs --bin build/p4/overheat_cpu_bench --out NEW.json
// Optional --reference-bin OLD_EXE, --reverse. No users, sockets or live data.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';

const {values:args}=parseArgs({options:{
  bin:{type:'string'}, 'reference-bin':{type:'string'}, reverse:{type:'boolean'}, out:{type:'string'}
}});
if(!args.bin || !args.out?.endsWith('.json') || existsSync(args.out)){
  console.error('Usage: --bin BENCH_EXE [--reference-bin OLD_EXE] [--reverse] --out NEW.json');
  process.exit(2);
}
const sha=()=>createHash('sha256');
const round=v=>Math.round(1000*v)/1000;
const sum=(list,f)=>list.reduce((n,v)=>n+f(v),0);
const measures=['cpuMs','wallMs','processCycles'];
function stats(rows) {
  const out={count:sum(rows,row=>row.count)};
  for(const name of measures) out[name]=round(sum(rows,row=>row[name]));
  return out;
}
function summarize(games,name) {
  const rows=games.map(game=>game[name]);
  const result={};
  for(const stage of ['commit','seat0','seat1']) result[stage]=stats(rows.map(row=>row[stage]));
  result.steps=result.commit.count;
  for(const m of measures) result[m]=round(result.commit[m]+result.seat0[m]+result.seat1[m]);
  if(result.steps && result.cpuMs){
    result.cpuMsPerStep=round(result.cpuMs/result.steps);
    result.stepsPerCpuSecond=round(1000*result.steps/result.cpuMs);
  }
  return result;
}

// Hash data from the fixed synthetic fixtures in a separate process, outside
// the instrumented sections. Only timings and digests go to the report.
const streams={C:'command',A:'seat0',B:'seat1',S:'privateSave'};
async function run(mode) {
  const path=resolve(mode==='reference' && args['reference-bin'] || args.bin);
  const binary={file:basename(path),sha256:sha().update(readFileSync(path)).digest('hex')};
  const child=spawn(path,['--mode',mode],{windowsHide:true,stdio:['ignore','pipe','inherit']});
  const exit=new Promise(resolve=>{
    child.once('error',()=>resolve(-1));
    child.once('close',code=>resolve(code));
  });
  const timeout=setTimeout(()=>child.kill(),900000);
  try {
    const hashes={},rows=[];
    for(const id in streams) hashes[id]=sha();
    let result;
    for await(const line of createInterface({input:child.stdout,crlfDelay:Infinity})){
      const id=line[0];
      assert(!result,'unexpected data after summary');
      if(id==='R') {
        result=JSON.parse(line.slice(1));
        continue;
      }
      assert(Object.hasOwn(streams,id),'unknown record');
      hashes[id].update(line+'\n');
      rows.push({id,hash:sha().update(line).digest('hex')});
    }
    assert.equal(await exit,0,mode+' process failed');
    assert(result?.mode===mode && result.peakBytes>0 && result.games.length===4,'incomplete benchmark');
    const totals={init:stats(result.games.map(g=>g.init))};
    for(const stage of ['opening','mulligan','play']) totals[stage]=summarize(result.games,stage);
    const steps=totals.opening.steps+totals.mulligan.steps+totals.play.steps;
    const digests={};
    for(const [id,label] of Object.entries(streams)){
      assert.equal(rows.filter(row=>row.id===id).length,id==='S'?result.games.length:steps);
      digests[label]=hashes[id].digest('hex');
    }
    assert.equal(totals.mulligan.steps,2*result.games.length);
    console.log(mode,{games:result.games.length,steps,play:totals.play.steps,
      playCpuMs:totals.play.cpuMs,peakMiB:round(result.peakBytes/1048576)});
    return {rows,report:{...result,binary,digests,totals}};
  } finally {
    clearTimeout(timeout);
    if(child.exitCode===null) child.kill();
  }
}
const order=args.reverse?['server','reference']:['reference','server'];
const runs={};
const startedAt=new Date().toISOString();
for(const mode of order) runs[mode]=await run(mode);
const {reference,server}=runs;
assert.equal(reference.report.pack,server.report.pack,'different pack versions');
assert.equal(reference.rows.length,server.rows.length,'different trace lengths');
for(const [i,row] of reference.rows.entries()){
  const candidate=server.rows[i];
  assert(row.id===candidate.id && row.hash===candidate.hash,'mismatch at record '+(i+1)+' ('+streams[row.id]+')');
}
const before=reference.report.totals.play,after=server.report.totals.play;
const reduction=(a,b)=>a?round(100*(1-b/a)):null;
const summary={
  startedAt,order,platform:process.platform,arch:process.arch,
  method:'Fresh single-threaded process per mode, production VM per match. Fixed seeds, each seat exchanges its first card. '+
    'Acting seat suggestions from first main to natural end. Opening excludes both mulligans. '+
    'Only commits and decoded seat views timed. Excludes record hashing, saves, transport, disk, queue and policy. '+
    'Peak resident bytes cover the entire process, including verification. '+
    (process.platform==='win32'?'GetProcessTimes has coarse resolution, use aggregate CPU and QueryProcessCycleTime.':
      'CLOCK_PROCESS_CPUTIME_ID. Process cycles unavailable and reported as zero.'),
  matched:{commands:reference.rows.filter(r=>r.id==='C').length,views:reference.rows.filter(r=>r.id==='A'||r.id==='B').length,
    finalSaves:reference.report.games.length},
  playReductionPct:{cpu:reduction(before.cpuMs,after.cpuMs),wall:reduction(before.wallMs,after.wallMs),
    cycles:reduction(before.processCycles,after.processCycles)},
  reference:reference.report,server:server.report
};
writeFileSync(args.out,JSON.stringify(summary,null,2)+'\n',{flag:'wx',mode:0o600});
console.log('PASS',summary.matched,'play reduction %',summary.playReductionPct);
