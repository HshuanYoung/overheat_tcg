// Compile native/ first. Run: node --import tsx script/test-p1-parity.mts [overheat_verify]
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { ServerGameService as service } from '../server/ServerGameService';
import type { PlayerState } from '../src/types/game';

const binary = resolve(process.argv[2] || 'build/p1-native/overheat_verify' + (process.platform === 'win32' ? '.exe' : ''));
const read = (arg: string) => execFileSync(binary, [arg], {encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/);
const vectors = read('--mulligan-vectors');
const unique = new Set<string>();
for (const line of vectors) {
  const [seed, mask, ...actual] = line.split(' ').map(Number);
  assert.equal(actual.length, 50);
  assert(mask >= 0 && mask < 16);
  unique.add(seed + '/' + mask);
  // Feed the same rule RNG stream. The Web-only reveal ID consumes a separate input.
  for (const reveal of [false, true]) {
    const original = Math.random;
    try {
      let state = seed, revealId = false;
      Math.random = () => {
        if (revealId) { revealId = false; return .25; }
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 0x100000000;
      };
      const p = {uid:'a',hand:[],deck:Array.from({length:50},(_,i)=>({
        gamecardId:String(i+1),cardlocation:'DECK'
      }))} as unknown as PlayerState;
      service.shuffle(p.deck);
      service.drawInitialHand(p,4);
      const ids = p.hand.filter((_,i)=>mask & (1<<i)).map(c=>c.gamecardId).reverse();
      revealId = reveal;
      assert(service.applyMulligan(p,ids,{reveal}));
      assert.deepEqual(actual,[...p.hand,...p.deck].map(c=>Number(c.gamecardId)),line);
    } finally { Math.random=original; }
  }
}
assert.equal(unique.size,64);
console.log('PASS 64 native hands and full decks against both TS paths (128 comparisons)');
const views = read('--json').map(line => JSON.parse(line));
const ends = views.filter(v=>v.done);
assert.equal(ends.length,5);
for(const v of views) {
  assert(!v.error && Number.isInteger(v.revision) && Array.isArray(v.options) && v.min<=v.max);
  assert(!('deck' in v) && !('rng' in v) && !('seed' in v));
  assert.equal(v.options.length, new Set(v.options.map((c:{id:number})=>c.id)).size);
  if (v.scenario==='apprentice' && v.step==='item') {
    assert.equal(v.inspected.length,3);
    assert.equal(v.options.length,2);
  }
}
assert.equal(ends.find(v=>v.scenario==='ambush').units[0].id,49);
assert.equal(ends.find(v=>v.scenario==='ambush-counter').exile.length,2);
assert.equal(ends.find(v=>v.scenario==='celia').units[1].power,4500);
assert.equal(ends.find(v=>v.scenario==='apprentice').hand[0].id,48);
console.log('PASS '+views.length+' JSON views across 5 scenarios');
