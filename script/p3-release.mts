// Build a local delivery manifest from the exact exported packages. No signing key or server access.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeDeckShareCode, encodeDeckShareCode } from '../src/lib/deckShareCode';
import { unitBundle } from './p3-pack.mts';

type Base = { id: string; fullName: string; migrationBatch: string };
type Printing = Base & { uniqueId: string; face: string; ownershipUniqueId: string };
type Catalog = { baseCards: Base[]; cards: Printing[]; faces: {path: string; sha256: string}[] };
const support = process.argv.includes('--support');
const root = support ? 'reports/P3-support/' : 'reports/P3-client/';
const read = (name: string) => readFileSync(name, 'utf8').replace(/\r\n/g, '\n');
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const catalog: Catalog = JSON.parse(read('reports/P3/catalog.json'));
const index = new Map(catalog.cards.map(c => [c.uniqueId, c]));
const faces = new Map(catalog.faces.map(f => [f.path, f.sha256]));
const available = new Set<string>();
const printings = new Set<string>();
const refs = [...index.keys()];
assert.equal(index.size, 657);
assert.equal(faces.size, 655);
assert.equal(catalog.baseCards.length, 644);

function preset(scenario: string, title: string, source: string) {
  const entries = Array.from(read('native/src/' + source + '.hpp').matchAll(/^\s*\{(.*)\},$/gm), ([, fields]) => {
    const row = JSON.parse('[' + fields + ']');
    const printing = index.get(row[12]);
    assert.ok(printing && printing.id === row[0] && printing.fullName === row[1], row[12]);
    const candidates = ['.jpg', '.png'].map(ext => 'client/godot/art/' + printing.id + ext).filter(existsSync);
    assert.equal(candidates.length, 1, printing.uniqueId);
    const imageSha256 = sha(readFileSync(candidates[0]));
    assert.equal(faces.get(printing.face), imageSha256, printing.face);
    available.add(printing.id);
    printings.add(printing.uniqueId);
    return { ref: printing.uniqueId, name: printing.fullName, copies: Number(row[10]), effect: row[5],
      batch: printing.migrationBatch, inventory: printing.ownershipUniqueId, imageSha256 };
  });
  const deck = entries.flatMap(e => Array<string>(e.copies).fill(e.ref)).sort();
  assert.equal(deck.length, 50);
  const code = encodeDeckShareCode(deck, refs);
  assert.deepEqual(decodeDeckShareCode(code, refs), deck);
  return { scenario, title, code, entries };
}

const presets = [preset('offline', '黄蓝绿', 'starter'), preset('offline-plain', '五色集结', 'plain'),
  preset('offline-resonance', '银乐共鸣', 'resonance')];
if (support) presets.push(preset('offline-support', '五彩应援', 'support'));
const batches = Array.from('ABCDEF', batch => {
  const cards = catalog.baseCards.filter(c => c.migrationBatch === batch);
  const pending = cards.filter(c => !available.has(c.id)).map(c => c.id);
  return { batch, supported: cards.length - pending.length, total: cards.length, pending };
});
const prefix = support ? 'Overheat-P3b-' : 'Overheat-P3-';
const packages = ['Windows.zip', 'Android.apk'].map(target => {
  const file = prefix + target;
  const data = readFileSync(root + file);
  assert.ok(data.length > 0 && data.subarray(0, 2).toString() === 'PK', file);
  return { file, bytes: data.length, sha256: sha(data) };
});
const inputs = ['native/rules/resonance.lua', 'build/p1-native/lua/p1.lua', 'native/src/printings.hpp',
  'native/src/starter.hpp', 'native/src/plain.hpp', 'native/src/resonance.hpp'];
if (support) inputs.push('native/rules/support.lua', 'native/src/support.hpp');
const units = support ? unitBundle(Buffer.from(read('native/rules/resonance.lua')),
  Buffer.from(read('native/rules/support.lua'))) : null;
const report = { schemaVersion: 1, format: 'OH2', rulePack: 'p2.1', unitRules: 'resonance.1',
  ...(units ? { supportRules: 'support.1', unitBundle: { format: 'OHU1', bytes: units.length, sha256: sha(units) } } : {}),
  sourceSha256LF: Object.fromEntries(inputs.map(file => [file, sha(read(file))])),
  packages, presets, supportedBaseCards: available.size, supportedPrintings: printings.size,
  remainingBaseCards: catalog.baseCards.length - available.size, batches };
const outputs = {
  'manifest.json': JSON.stringify(report, null, 2) + '\n',
  'SHA256SUMS.txt': packages.map(p => p.sha256 + '  ' + p.file + '\n').join(''),
};
const check = process.argv.includes('--check');
for (const [path, contents] of Object.entries(outputs)) {
  if (check) assert.equal(read(root + path), contents, 'Manifest drift in ' + path);
  else writeFileSync(root + path, contents);
}
console.log(check ? 'Verified' : 'Wrote', root, available.size, 'base cards,', printings.size, 'printings,',
  batches.map(b => b.batch + ' ' + b.supported + '/' + b.total).join(', '));
