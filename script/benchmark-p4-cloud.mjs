// Ubuntu staging only, from its .env directory. No public traffic or TLS bypass.
// node script/benchmark-p4-cloud.mjs --mode local --count 2 --pid CPP_PID --out local2.json
// Repeat with --count 100 and/or --mode nginx, with a new output filename.
// Add --turns 12 or --actions 100, optionally --think-ms 120 and --compressed.
// Set OVERHEAT_CLIENT_LOGIN_PER_MINUTE on the staging login service to cover the run.
// After a hard stop: node script/p4-test-users.mjs revoke OUTPUT.json.users.json
import { openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { createUsers, openTestDatabase, revokeUsers, safeError, verify } from './p4-test-users.mjs';
import { playOptions, configurePlay, matchReport, packVersion, playMatches } from './p4-match-load.mjs';

const {values:args}=parseArgs({options:{
  ...playOptions,
  mode:{type:'string',default:'local'}, count:{type:'string',default:'2'},
  pid:{type:'string'}, 'auth-pid':{type:'string'}, 'db-pid':{type:'string'},
  'nginx-pid':{type:'string',multiple:true}, out:{type:'string'},
  pack:{type:'string',default:packVersion}
}});
const {mode,pack,out}=args;
const count=Number(args.count);
const pids={battle:Number(args.pid)};
if (args['auth-pid']) pids.auth=Number(args['auth-pid']);
if (args['db-pid']) pids.db=Number(args['db-pid']);
for (const [i,pid] of (args['nginx-pid']||[]).entries()) pids['nginx'+i]=Number(pid);
const validKey=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value);
const report=matchReport(mode,count,pack);
report.intervalMs=200;
const memory=report.memory={};
const cpu=report.processCpuMs={};
const {totals,errors}=report;
const round=n=>Math.round(n*100)/100;
let db,batch,fd,phase='preflight';

function sample(point) {
  for (const [name,pid] of Object.entries(pids)) {
    const stat=readFileSync('/proc/'+pid+'/stat','utf8');
    const fields=stat.slice(stat.lastIndexOf(') ')+2).split(/\s+/);
    const start=fields[19];
    const text=readFileSync('/proc/'+pid+'/status','utf8');
    const rss=round(Number(text.match(/^VmRSS:\s+(\d+)/m)?.[1])/1024);
    const hwm=round(Number(text.match(/^VmHWM:\s+(\d+)/m)?.[1])/1024);
    verify(start && rss>0 && hwm>=rss,'invalid process memory sample');
    const m=memory[name]??={start,samples:0,windowPeakMiB:0,initialHwmMiB:hwm};
    verify(m.start===start,'measured process changed');
    ++m.samples;
    m.windowPeakMiB=Math.max(m.windowPeakMiB,rss);
    m.processPeakMiB=hwm;
    if (point) {
      m[point+'MiB']=rss;
      // /proc/PID/stat utime + stime covers every thread in this process.
      // Subtract phase boundaries, never the CPU of the load generator.
      const ticks=Number(fields[11])+Number(fields[12]);
      verify(Number.isSafeInteger(ticks) && ticks>=0,'invalid process CPU sample');
      const times=cpu[name]??={};
      times[point]=round(ticks*1000/report.ticksPerSecond);
      if (point==='afterEnd') {
        times.total=round(times.afterEnd-times.beforeLogin);
        times.playThroughEnd=round(times.afterEnd-times.allAtMain);
        if (totals.actions) times.perActionThroughEnd=round(times.playThroughEnd/totals.actions);
      }
    }
  }
}

const control=new AbortController();
process.on('SIGINT',()=>control.abort());
process.on('SIGTERM',()=>control.abort());
try {
  verify(process.platform==='linux' && process.getuid()>0,'run as a non-root Linux staging user');
  verify(['local','nginx'].includes(mode) && validKey(pack) && Number.isInteger(count) &&
    count>=2 && count<=100 && count%2===0 && out?.endsWith('.json') &&
    Object.values(pids).every(pid=>Number.isSafeInteger(pid) && pid>1),
    'usage: --mode local|nginx --count 2..100 --pid CPP_PID --out NEW_FILE.json');
  report.ticksPerSecond=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
  verify(Number.isSafeInteger(report.ticksPerSecond) && report.ticksPerSecond>0,'invalid clock ticks');
  configurePlay(report,args);
  fd=openSync(out,'wx',0o600);
  db=await openTestDatabase();
  sample('preflight');
  phase='provision';
  verify(!control.signal.aborted,'interrupted');
  batch=await createUsers(db,out+'.users.json',count);
  totals.created=batch.users.length;
  phase='gameplay';
  await playMatches(batch.users,report,{sample,signal:control.signal});
} catch (error) {
  errors.push(phase+': '+safeError(error));
} finally {
  if (batch) {
    try { totals.removed=await revokeUsers(db,batch); }
    catch (error) {errors.push('cleanup: '+safeError(error));}
  }
  if (db) await db.end().catch(()=>errors.push('database disconnect failed'));
  if (fd!==undefined) {
    try {writeFileSync(fd,JSON.stringify(report,null,2)+'\n');}
    finally {closeSync(fd);}
  }
  console.log(JSON.stringify({totals,phaseMs:report.phaseMs,errors}));
  if (errors.length) process.exitCode=1;
}
