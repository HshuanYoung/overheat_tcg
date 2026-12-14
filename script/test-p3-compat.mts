// From the repository root: node --import tsx script/test-p3-compat.mts
// Add --write to regenerate only reports/P3/compat-vectors.json after reviewing the pins.
// No HTTP server, database, account, or player deck is involved.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { ServerGameService } from '../server/ServerGameService';
import { getBaseCardIds, getLiveCardInventoryVariations, getLiveCardVariations } from '../server/card_inventory';
import { initServerCardLibrary, SERVER_CARD_LIBRARY as library } from '../server/card_loader';
import {
  getCardAdjustmentGroupId, getCardAdjustmentVersionKey, getCardOwnershipKey,
  getCounterpartAdjustedCard, getOriginalCatalogRefs, isAdjustedCard,
} from '../src/lib/cardAdjustments';
import { getDeckCardIds } from '../src/lib/deckEntries';
import { isOhrRef } from '../src/lib/ohr';
import { decodeDeckShareCode as decode, encodeDeckShareCode as encode, firstOhrCatalogRefs } from '../src/lib/deckShareCode';
import { validateDeckForBattle } from '../src/lib/deckValidation';
import type { Deck } from '../src/types/game';

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--write'), 'Expected [--write]');
await initServerCardLibrary();

const sort = (refs: string[]) => [...refs].sort((a, b) => a.localeCompare(b));
const allRefs = sort([...new Set(Object.values(library).map(card => card.uniqueId))]);
const originals = getOriginalCatalogRefs(allRefs);
// Preserve the original signed compatibility vectors byte for byte.
const refs = allRefs.filter(ref => !isOhrRef(ref));
const legacy = getOriginalCatalogRefs(refs);
const live = getLiveCardVariations();
const allInventory = getLiveCardInventoryVariations();
const inventory = allInventory.filter(row => row.rarity !== 'OHR');
const stockKeys = new Set(inventory.map(row => row.uniqueId));
assert.equal(getBaseCardIds().length, 644);
assert.deepEqual(sort(live.map(card => card.uniqueId)), allRefs);
assert.deepEqual(sort(allInventory.map(row => row.uniqueId)), originals);
assert.deepEqual(sort(inventory.map(row => row.uniqueId)), legacy);
assert.equal(refs.length, 650);
assert.equal(legacy.length, 649);
// This snapshot is ASCII. Pin the actual order instead of trusting platform collation.
assert.deepEqual(refs, [...refs].sort());

function catalog(orderedRefs: string[], expectedSignature: string, expectedHash: string) {
  let fnv = 0x811c9dc5;
  for (const c of orderedRefs.length + '|' + orderedRefs.join('\u001f')) {
    fnv = Math.imul(fnv ^ c.charCodeAt(0), 0x01000193);
  }
  const signatureHex = (fnv >>> 0).toString(16).padStart(8, '0');
  const refsSha256 = createHash('sha256').update(orderedRefs.join('\n')).digest('hex');
  assert.equal(signatureHex, expectedSignature, 'Web catalog FNV-1a signature drift');
  assert.equal(refsSha256, expectedHash, 'ordered catalog ref drift');
  return { version: 'web-v1-' + orderedRefs.length + '-' + signatureHex,
    count: orderedRefs.length, signatureHex, refsSha256, orderedRefs };
}

const firstOhr = firstOhrCatalogRefs(allRefs);
const firstOhrOriginals = getOriginalCatalogRefs(firstOhr);
catalog(allRefs, '4b442d67', 'fa0cae4cb97310c151e2a84609f390fc848318ae08d6cb625c62242aedfa6bef');
catalog(originals, '8d49e657', 'd03cb94ed35f4f146d5ae39f6a4f6b3f67110c33c34d9cf185a9a957855e6d2c');
catalog(firstOhr, '249641f5', '39ce7fc655b67ab4afdce7252cfc4a18443e23bc4935d521cc0e5e7185763aac');
catalog(firstOhrOriginals, 'e46ba43f', '790b8c1dcf1840934eae2b16283a6ffa4c6b4f30fd6dadeada573c422bbcdbd9');
const current = catalog(refs, '12232236', '0e68767abfd2a93558323d9703f31062e7f67530499603173b57713beebb6799');
const originalOnly = catalog(legacy, '91b27b01', 'ca1ed63dca5e4bf7b76b3f40146e86791c0ccc53c0c2c4d2c2570f81d9bfc163');

const original = '102050090:SR', adjusted = '102050090:SR:adjusted';
const rare = '104020066:R', promo = '104020066:PR';
assert.deepEqual(sort(live.filter(isAdjustedCard).map(c => c.uniqueId)), ['102050090:OHR:adjusted', adjusted]);
assert.equal(getCounterpartAdjustedCard(library[original], live)?.uniqueId, adjusted);
assert.equal(getCounterpartAdjustedCard(library[adjusted], live)?.uniqueId, original);
const trigger = (ref: string) => library[ref].effects.find(e => e.id === '102050090_goddess_entry')?.triggerLocation;
assert.deepEqual(trigger(original), ['HAND']);
assert.deepEqual(trigger(adjusted), ['HAND', 'DECK']);

const multiRarity = ['102050085', '104020066', '104030125', '105000117', '105110113'];
const groups = new Map<string, string[]>();
for (const row of inventory) {
  const group = groups.get(row.cardId) ?? [];
  group.push(row.uniqueId);
  groups.set(row.cardId, group);
}
assert.deepEqual([...groups].filter(([, variants]) => variants.length > 1).map(([id]) => id).sort(), multiRarity);
for (const id of multiRarity) {
  const variants = groups.get(id)!;
  assert.equal(variants.length, 2);
  assert.equal(new Set(variants.map(ref => getCardOwnershipKey(library[ref]))).size, 2);
}
const printings = refs.map(ref => {
  const card = library[ref];
  const group = getCardAdjustmentGroupId(card);
  const version = getCardAdjustmentVersionKey(card);
  const ownershipKey = getCardOwnershipKey(card);
  assert.equal(group, card.id);
  assert.equal(version, ref === adjusted ? 'adjusted' : 'original');
  assert.equal(ownershipKey, ref === adjusted ? original : ref);
  assert.ok(stockKeys.has(ownershipKey));
  assert.equal(stockKeys.has(ref), version === 'original');
  return { ref, group, rarity: card.rarity, version, ownershipKey, inventoryEntry: stockKeys.has(ref) };
}).filter(row => row.group === '102050090' || multiRarity.includes(row.group));

// Mirror the per-slot inventory preview in DeckBuilder, independent of deck legality.
// Both versions point to one stock row. Different rarities only share the deck limit.
function ownership(owned: Record<string, number>, slots: string[], expectedMissing: number[]) {
  const used: Record<string, number> = {};
  const missingIndices: number[] = [];
  slots.forEach((ref, index) => {
    const key = getCardOwnershipKey(library[ref]);
    used[key] = (used[key] ?? 0) + 1;
    if (used[key] > (owned[key] ?? 0)) missingIndices.push(index);
  });
  assert.deepEqual(missingIndices, expectedMissing);
  return { owned, slots, used, missingIndices };
}
const stockCases = [
  ownership({ [original]: 2 }, [adjusted, adjusted], []),
  ownership({ [original]: 1 }, [original, adjusted], [1]),
  ownership({ [rare]: 2, [promo]: 2 }, [rare, rare, promo, promo], []),
  ownership({ [rare]: 4, [promo]: 1 }, [promo, rare, promo, rare], [2]),
];

type Counts = Record<string, number>;
// Historical Web codes are from the checked-in AI profiles at the commits below.
// Counts and re-encodings are pinned separately. Decoding never manufactures the oracle.
const oldGuild: Counts = {
  '104010308:SR': 3, '104010447:SR': 3, '104020066:PR': 2, '104020068:SR': 2,
  '104030306:C': 3, '104030307:C': 3, '104030415:SER': 4, '104030450:C': 2,
  '104030451:C': 4, '104030452:C': 3, '104030453:R': 3, '104030454:SR': 2,
  '104030459:U': 3, '204000091:SR': 2, '204000092:R': 1, '204000115:PR': 2,
  '304020009:R': 2, '304030039:C': 2, '304030075:R': 4,
};
const oldRed: Counts = {
  '102000146:R': 3, '102000148:U': 1, '102050085:U': 2, '102050086:U': 1,
  '102050087:U': 4, '102050088:R': 4, '102050091:SR': 3, '102050141:C': 3,
  '102050239:C': 1, '102050240:C': 3, '102050356:C': 3, '102050427:SR': 4,
  '102050432:SER': 4, '102050479:R': 4, '202000035:U': 3, '202000131:R': 1,
  '202050034:R': 3, '302050013:R': 3,
};
const guildCore: Counts = {
  '104010308:SR': 3, '104020068:SR': 2, '104030306:C': 3, '104030307:C': 3,
  '104030415:SER': 4, '104030450:C': 4, '104030451:C': 4, '104030452:C': 3,
  '104030453:R': 4, '104030454:SR': 2, '104030459:U': 4, '204020023:R': 4,
  '304020009:R': 2, '304030039:C': 2, '304030075:R': 4,
};
const guildCode = 'GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw';

// First-release codes keep their exact OHR and balance version after import.
for (const [directory, ref, code] of [
  [firstOhr, '102050090:OHR:adjusted', 'GjiSWQfUNSxN0QZ7Cirhn3Ugjzh9OoY'],
  [firstOhrOriginals, '102050090:OHR', 'GjORrpD8NOomgLJ0jseQ9AmrSHx9OoY'],
] as const) {
  const expected = sort([ref, ref, ...Object.entries(guildCore).flatMap(([id, n]) => Array<string>(n).fill(id))]);
  assert.equal(encode(expected, directory), code);
  assert.deepEqual(decode(code, allRefs), expected);
  assert.deepEqual(decode(encode(expected, allRefs), allRefs), expected);
  assert.throws(() => decode(code, refs), /卡牌库不匹配/);
}

// Span the full index range to exercise combinatorial ranks larger than 64 bits.
function spread(distinct: number) {
  const pool = legacy.filter(ref => !library[ref].godMark && library[library[ref].id].uniqueId === ref);
  const counts: Counts = {};
  for (let i = 0; i < 50; i++) {
    const ref = pool[Math.floor((i % distinct) * (pool.length - 1) / (distinct - 1))];
    counts[ref] = (counts[ref] ?? 0) + 1;
  }
  return counts;
}

const errors = { mixedVersions: /调整前\/后/, groupLimit: /超过 4 张/, godMarkLimit: /超过 10 张/ };
function vector(id: string, counts: Counts, code: string, options: {
  currentCode?: string; reject?: keyof typeof errors; source?: string;
} = {}) {
  const catalog = options.currentCode ? originalOnly : current;
  const currentCode = options.currentCode ?? code;
  const expected = sort(Object.entries(counts).flatMap(([ref, n]) => Array<string>(n).fill(ref)));
  assert.equal(expected.length, 50, id);
  // The first 52 bits carry version, catalog size, catalog signature and unique count.
  const bits = Array.from(Buffer.from(code, 'base64url'), n => n.toString(2).padStart(8, '0')).join('');
  const field = (start: number, end: number) => Number.parseInt(bits.slice(start, end), 2);
  assert.equal(field(0, 4), 1, id);
  assert.equal(field(4, 14), catalog.count, id);
  assert.equal(field(14, 46), Number.parseInt(catalog.signatureHex, 16), id);
  assert.equal(field(46, 52) + 13, Object.keys(counts).length, id);
  assert.deepEqual(decode(code, catalog.orderedRefs), expected, id);
  assert.deepEqual(decode(' ' + code + '\n', refs), expected, id);
  assert.deepEqual(decode(currentCode, refs), expected, id);
  assert.deepEqual(decode(code, allRefs), expected, id);
  assert.deepEqual(decode(currentCode, allRefs), expected, id);
  assert.deepEqual(decode(encode(expected, allRefs), allRefs), expected, id);
  if (!expected.includes(adjusted)) assert.deepEqual(decode(encode(expected, originals), allRefs), expected, id);
  assert.equal(encode(expected, catalog.orderedRefs), code, id);
  assert.equal(encode([...expected].reverse(), [...refs, refs[0]].reverse()), currentCode, id);
  if (options.currentCode) assert.throws(() => decode(currentCode, legacy), /卡牌库不匹配/);

  // The codec only limits copies per exact ref. Check both Web validators separately.
  const deck: Deck = { id, name: id, isFavorite: false, createdAt: 0,
    cards: expected.map((ref, i) => i % 2 ? ref : { id: ref, skinEnabled: true }) };
  assert.deepEqual(getDeckCardIds(deck.cards), expected, id);
  const web = validateDeckForBattle(deck, ref => ref ? library[ref] : undefined);
  const service = ServerGameService.validateDeck(expected.map(ref => library[ref]));
  for (const result of [web, service]) {
    assert.equal(result.valid, !options.reject, id);
    if (options.reject) assert.match(result.error ?? '', errors[options.reject], id);
  }
  return { id, source: options.source ?? 'fixture', catalogVersion: catalog.version,
    code, currentCode, counts, validDeck: web.valid, rejection: options.reject ?? null };
}

const vectors = [
  vector('legacy-guild', oldGuild, 'GiZGyewEZXJuIMgDevDfKf9tFZ1wurNp2lQ', {
    currentCode: 'GihIjIjYZZ3dJqA7jqhXYFQV9WDNArNp2lQ', source: '809376c:server/ai/decks/adventurerGuild.ts' }),
  vector('legacy-red', oldRed, 'GiZGyewEUeiShgkxp0T0GzhKdIaZTuzP2w', {
    currentCode: 'GihIjIjYUffX0ooB-eBc_jOYhK4VTuzP2w', source: '092c177:server/ai/decks/redDikai.ts' }),
  vector('legacy-original', { ...guildCore, [original]: 2 }, 'GiZGyewEORloj8PaUEvVcNAif3j6dQw',
    { currentCode: 'GihIjIjYOVY1kX2fdZtTRgFcWXD6dQw' }),
  vector('adjusted', { ...guildCore, [adjusted]: 2 }, guildCode, { source: 'server/ai/decks/adventurerGuild.ts' }),
  vector('mixed', { ...guildCore, [original]: 1, [adjusted]: 1 }, 'GihIjIjYRUKsvqwgFTZWiTcxWWogFB_r',
    { reject: 'mixedVersions' }),
  vector('rarities-four', { ...oldGuild, [rare]: 2, '304030075:R': 2 }, 'GihIjIjYdVpxTATizdFL6-X4xbyzwVp0cWoU'),
  vector('rarities-five', { ...oldGuild, [rare]: 3, '304030075:R': 1 }, 'GihIjIjYdVpxTATizdFL6-X4xbyzwVqiiRDs',
    { reject: 'groupLimit' }),
  vector('eleven-marked', { ...guildCore, [adjusted]: 3, '304030075:R': 3 }, 'GihIjIjYOVY1kX2fdZtTRgFcWXqEZ_g',
    { reject: 'godMarkLimit' }),
  vector('min-unique', spread(13), 'GihIjIjYDSoTtcEGlT4J8D-NkA'),
  vector('max-unique', spread(50), 'GihIjIjaWC5rG_HRixAkjQNITpJnEZ6HKP1baHIvybkbFCM70yo'),
];
const rejectDecode = {
  empty: '', invalidAlphabet: guildCode + '!', wrongFormatVersion: 'A' + guildCode.slice(1),
  wrongSignature: guildCode.slice(0, 4) + 'A' + guildCode.slice(5), truncated: guildCode.slice(0, -5),
};
for (const [id, code] of Object.entries(rejectDecode)) assert.throws(() => decode(code, refs), Error, id);
const valid = decode(guildCode, refs);
assert.throws(() => encode(valid.slice(1), refs), /50/);
assert.throws(() => encode([...valid, valid[0]], refs), /50/);
assert.throws(() => encode([adjusted, ...valid.slice(1)], legacy), /不存在/);
assert.throws(() => encode([...Array(5).fill(original), ...valid.slice(5)], refs), /超过4张/);

const report = {
  schemaVersion: 1, shareCodeVersion: 1, catalogVersion: current.version, legacyCatalogVersion: originalOnly.version,
  refsHashInput: 'UTF-8 orderedRefs joined with LF, no trailing LF',
  catalogs: [current, originalOnly], baseCardCount: groups.size, inventoryEntryCount: stockKeys.size,
  printings, stockCases, vectors, rejectDecode,
};
const path = 'reports/P3/compat-vectors.json';
const json = JSON.stringify(report, null, 2) + '\n';
// reports/ is ignored by Git. A fresh checkout still checks every output byte in memory.
assert.equal(createHash('sha256').update(json).digest('hex'),
  '3cbc7444a28d2acdf915eca7968c22206e2a178444d5a11f0c42fe3fc75d1772', 'compatibility vector drift');
if (args[0] === '--write') {
  await mkdir('reports/P3', { recursive: true });
  await writeFile(path, json, 'utf8');
}
const snapshot = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT' && !args.length) return null;
  throw error;
});
if (snapshot !== null) assert.ok(snapshot.replace(/\r\n/g, '\n') === json, path + ' drifted; inspect pins before using --write');
console.log('PASS Web compatibility: 644 base cards, 655 inventory keys, 657 playable refs, ' +
  stockCases.length + ' stock cases, ' + vectors.length + ' share vectors, ' +
  Object.keys(rejectDecode).length + ' malformed codes. ' + (snapshot === null ? 'Use --write to export vectors.' : path));
