// From this Windows checkout: node script/benchmark-p4-wan.mjs --count 2 --out rehearsal.json
// Add --turns 12 or --actions 100, optionally --think-ms 120 and --compressed.
// Repeat with --count 100 and a fresh output file. Only the staging operator
// provisions and revokes the guest accounts. This client owns its sessions.
import { closeSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { playOptions, configurePlay, checkGuests, clientError, matchReport, playMatches } from './p4-match-load.mjs';

const {values:args}=parseArgs({options:{...playOptions,count:{type:'string',default:'100'},out:{type:'string'}}});
const {count:size,out}=args;
const count=Number(size);
const control=new AbortController();
process.on('SIGINT',()=>control.abort());
process.on('SIGTERM',()=>control.abort());

async function main() {
  if (!['2','100'].includes(size) || !out?.endsWith('.json')) {
    console.error('Usage: node script/benchmark-p4-wan.mjs [--count 2|100] [--turns N|--actions N] [--think-ms MS] [--compressed] --out NEW_FILE.json');
    process.exitCode=2;
    return;
  }
  const report=matchReport('wan',count);
  configurePlay(report,args);
  const file=new URL('../build/p4-cloud-test/wan.json',import.meta.url);
  const stat=lstatSync(file);
  if (!stat.isFile() || stat.size>65536) {
    console.error('Expected a regular staging fixture file.');
    process.exitCode=2;
    return;
  }
  const users=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  // A two-player check may use the first two members of the same 100-seat
  // batch. Always validate all supplied names, run IDs and passwords first.
  checkGuests(users,users?.length===100?100:count);
  const fd=openSync(out,'wx',0o600);
  try {
    await playMatches(users.slice(0,count),report,{signal:control.signal});
  } catch (error) {
    report.errors.push(clientError(error));
  } finally {
    try { writeFileSync(fd,JSON.stringify(report,null,2)+'\n'); }
    finally { closeSync(fd); }
  }
  const {totals,phaseMs,errors}=report;
  console.log(JSON.stringify({totals,phaseMs,errors}));
  if (errors.length) process.exitCode=1;
}

main().catch(error=>{
  console.error('WAN benchmark preflight or report failed:',clientError(error));
  process.exitCode=1;
});
