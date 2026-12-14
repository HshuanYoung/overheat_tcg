// Compare the same 975 native requests on another architecture, without
// assuming that transient ids, clocks or binary layouts match.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';

const [dir, results, report] = process.argv.slice(2);
assert.ok(dir && results, 'Usage: node script/test-full-port.mjs <vectors> <results.jsonl> [report.json]');
function load(path) {
  const text = readFileSync(path, 'utf8').replaceAll('\r\n','\n').trimEnd();
  return { sha256: createHash('sha256').update(text + '\n').digest('hex'),
    rows: text.split('\n').map(line => JSON.parse(line)) };
}
const requests = load(join(dir, 'requests.jsonl'));
const expected = load(join(dir, 'expected.jsonl'));
const actual = load(results);
assert.equal(requests.rows.length, 975);
assert.equal(expected.rows.length, requests.rows.length);
assert.equal(actual.rows.length, expected.rows.length);
const differences = [];
const refs = new Set(), ids = new Set(), cases = new Set();
for (let i = 0; i < requests.rows.length; i++) {
  const {ref,index,variant} = requests.rows[i];
  const key = ref + '#' + index;
  assert.ok(!cases.has(key), key);
  cases.add(key);
  refs.add(ref);
  ids.add(ref.split(':')[0]);
  const wanted = expected.rows[i], received = actual.rows[i];
  assert.equal(wanted.ref, ref);
  assert.equal(wanted.index, index);
  assert.ok(['resolved','marker','plain','replacement'].includes(wanted.status), key + ' ' + wanted.status);
  if (!isDeepStrictEqual(received,wanted)) {
    const keys = new Set([...Object.keys(wanted),...Object.keys(received)]);
    differences.push({ref,index,variant,fields:[...keys].filter(k => !isDeepStrictEqual(wanted[k], received[k]))});
  }
}
assert.equal(refs.size,657);
assert.equal(ids.size,644);
const summary = { baseCards:ids.size, printings:refs.size, cases:cases.size,
  matched:cases.size-differences.length, differences,
  sha256:{requests:requests.sha256, expected:expected.sha256, actual:actual.sha256} };
if (report) writeFileSync(report,JSON.stringify(summary,null,2)+'\n');
assert.equal(differences.length,0,JSON.stringify(differences.slice(0,6)));
console.log('PASS',results,summary.matched,'cases,',refs.size,'printings,',ids.size,'cards');
