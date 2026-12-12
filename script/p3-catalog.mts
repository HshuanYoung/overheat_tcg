// From repository root: node --import tsx script/p3-catalog.mts [--check]
// No server startup, DB, Vite build, extraction or network access.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import ts from 'typescript';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { getBaseCardIds, getLiveCardInventoryVariations, getLiveCardVariations } from '../server/card_inventory';
import { ServerGameService as web } from '../server/ServerGameService';
import { getCardAdjustmentGroupId, getCardAdjustmentVersionKey, getCardOwnershipKey, isAdjustedCard } from '../src/lib/cardAdjustments';
import { isCardVisibleInCatalog } from '../src/lib/cardCatalogFilters';
import { getCardImageUrl } from '../src/lib/utils';
import type { Card, CardEffect } from '../src/types/game';

const dir = 'reports/P3';
const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const countBy = (keys: string[]) => {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([a], [b]) => compare(a, b)));
};

// Only parse the verified P0 archive's regular, short-name TAR records in memory.
// Ignore thumbnails and unused art when mapping playable faces. Never extract files.
const archive = 'pics.tar.gz';
const archiveHash = '392e451b6dfabe21babd5aaba63d733229c3002e22f75d9aea01c0cb127c498b';
function readImages() {
  const compressed = readFileSync(archive);
  assert.equal(sha(compressed), archiveHash, 'Check the P0 archive before updating the art baseline');
  const tar = gunzipSync(compressed);
  const images = new Map<string, { path: string; format: string; bytes: number; sha256: string }>();
  for (let i = 0; i < tar.length && tar[i];) {
    const head = tar.subarray(i, i + 512);
    const path = head.toString('utf8', 0, 100).split('\0')[0];
    const size = Number.parseInt(head.toString('ascii', 124, 136), 8);
    assert.ok(head.toString('ascii', 257, 262) === 'ustar' && !head[345] && Number.isInteger(size));
    const data = tar.subarray(i + 512, i + 512 + size);
    i += 512 + Math.ceil(size / 512) * 512;
    if (head[156] !== 48 || !/\.(jpg|png)$/.test(path)) continue;
    const format = data.toString('hex', 0, 8) === '89504e470d0a1a0a' ? 'PNG'
      : data.toString('hex', 0, 3) === 'ffd8ff' ? 'JPEG' : null;
    assert.ok(format && !images.has(path) && data.length === size, path);
    images.set(path, { path, format, bytes: size, sha256: sha(data) });
  }
  return images;
}

// Substitute only Vite's file lookup. Execute the actual skin name and preference rules.
async function readSkins(paths: string[]) {
  const module = read('src/data/cardSkins.ts');
  const assets = Object.fromEntries(paths.map(path => ['../../' + path, path]));
  const source = module.replace(/import\.meta\.glob\([\s\S]*?\}\)/, () => JSON.stringify(assets));
  assert.ok(source !== module && !source.includes('import.meta.glob'));
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  } }).outputText;
  const url = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  return await import(url) as typeof import('../src/data/cardSkins');
}

// Do not import server/index.ts: it starts the network service. Reject changes to the
// pool filters and ownership gates instead of silently applying an old shop policy.
function readShop() {
  const source = read('server/index.ts');
  const buy = source.slice(source.indexOf("app.post('/api/store/buy-pack'"), source.indexOf('// Card Crystallization Endpoints'));
  assert.ok(buy.includes('const allCards = getLiveCardVariations().filter(card => !isAdjustedCard(card)).filter(isCardVisibleInCatalog);'));
  assert.ok(buy.includes("packType === 'prize'") && buy.includes('pickRandom(prPool)'));
  assert.ok(source.includes('card.uniqueId !== cardReference || !card?.rarity || isAdjustedCard(card)'));
  assert.equal(source.match(/const card = resolveInventoryCard\(cardId\);/g)?.length, 2);
  const buckets = new Map<string, string>();
  for (const [, bucket, condition] of buy.matchAll(/const (\w+Pool) = allCards.filter\(c => (.*)\);/g)) {
    const rarities = [...condition.matchAll(/c\.rarity === '([A-Z]+)'/g)];
    assert.equal(rarities.map(r => r[0]).join(' || '), condition);
    assert.ok(buy.includes('pickRandom(' + bucket + ')'));
    for (const [, key] of rarities) {
      assert.ok(!buckets.has(key));
      buckets.set(key, bucket);
    }
  }
  const values = source.slice(source.indexOf('const CRYSTAL_VALUES:'), source.indexOf('function pickRandom'));
  const crystals = new Map<string, { decompose: number; produce: number }>();
  for (const [, key, a, b] of values.matchAll(/([A-Z]+): \{ decompose: (\d+), produce: (\d+) \}/g)) {
    crystals.set(key, { decompose: Number(a), produce: Number(b) });
  }
  assert.deepEqual([...buckets.keys()].sort(), ['C', 'PR', 'R', 'SER', 'SR', 'U', 'UR']);
  assert.deepEqual([...crystals.keys()].sort(), [...buckets.keys()].sort());
  return { buckets, crystals };
}

function p2Copies() {
  const copies = new Map<string, number>();
  const deck: Card[] = [];
  for (const [, fields] of read('native/src/starter.hpp').matchAll(/^\s*\{(.*)\},$/gm)) {
    const data = JSON.parse('[' + fields + ']');
    const ref = data[12];
    const c = SERVER_CARD_LIBRARY[ref];
    const n = data[10];
    assert.ok(c && !copies.has(ref) && Number.isInteger(n) && n > 0);
    assert.deepEqual(data, [c.id, c.fullName, c.color, c.faction, c.type, c.id === '205110041' ? 'ESCAPE' : 'NONE',
      c.acValue, c.colorReq[c.color] ?? 0, c.power ?? 0, c.damage ?? 0, n, c.feijingMark, c.uniqueId]);
    copies.set(ref, n);
    deck.push(...Array<Card>(n).fill(c));
  }
  assert.equal(copies.size, 13);
  assert.ok(web.validateDeck(deck).valid);
  return copies;
}

function batch(source: string, card: Card) {
  if (/\bcreateAdjustedCards\b/.test(source)) return 'F';
  if (card.effects.length === 0) return 'A';
  if (/\bstep\s*:/.test(source)) return 'E';
  if (/\bon(?:Query|Cost)Resolve\s*:/.test(source)) return 'D';
  if (/\bapplyContinuous\b/.test(source)) return 'C';
  return 'B';
}

function effectInfo(effect: CardEffect) {
  const callbacks = Object.keys(effect).filter(key => typeof effect[key as keyof CardEffect] === 'function').sort();
  // Preserve declarative fields, including trigger locations, limits, and target specs.
  const metadata = JSON.parse(JSON.stringify(effect, (_, value) => typeof value === 'function' ? undefined : value));
  return { ...metadata, callbacks };
}

const referenceFiles = ['server/ServerGameService.ts', 'src/services/EventEngine.ts',
  'src/services/AtomicEffectExecutor.ts', 'src/scripts/BaseUtil.ts', 'src/services/gameService.ts'];
function referenceIndex() {
  const index = new Map<string, string[]>();
  for (const file of referenceFiles) {
    read(file).split('\n').forEach((line, i) => {
      for (const id of new Set(line.match(/(?<!\d)\d{9}(?!\d)/g))) {
        const refs = index.get(id) ?? [];
        refs.push(file + ':' + (i + 1));
        index.set(id, refs);
      }
    });
  }
  return index;
}

await initServerCardLibrary();
const prints = getLiveCardVariations().sort((a, b) => compare(a.uniqueId, b.uniqueId));
const ids = getBaseCardIds().sort();
const inventory = new Map(getLiveCardInventoryVariations().map(i => [i.uniqueId, i]));
const inventoryKeys = new Set(prints.map(getCardOwnershipKey));
assert.equal(ids.length, 644);
assert.equal(prints.length, 650);
assert.equal(inventory.size, 649);
assert.deepEqual(inventoryKeys, new Set(inventory.keys()));
assert.deepEqual(ids, readdirSync('src/scripts').filter(name => /^\d{9}\.ts$/.test(name)).map(name => name.slice(0, 9)).sort());

const images = readImages();
const skinPaths = [...images.keys()].filter(path => /^pics\/ohr\/[^/]+\.(png|jpg)$/.test(path)).sort();
const skinRegistry = await readSkins(skinPaths);
const shop = readShop();
const starter = p2Copies();
const references = referenceIndex();
const originals = ids.map(id => SERVER_CARD_LIBRARY[id]);
const fillers = originals.filter(c => !c.godMark).slice(0, 50);
const baseCards = originals.map(c => {
  const path = 'src/scripts/' + c.id + '.ts';
  const source = read(path);
  const variants = prints.filter(v => v.id === c.id);
  const original = variants.filter(v => !isAdjustedCard(v));
  const rarities = c.availableRarities?.length ? c.availableRarities : [c.rarity];
  assert.equal(c.uniqueId, c.id + ':' + rarities[0]);
  assert.deepEqual(original.map(v => v.rarity).sort(), [...rarities].sort(), c.id);
  assert.equal(!!variants.find(isAdjustedCard), /\bcreateAdjustedCards\b/.test(source), c.id);
  const fill = fillers.filter(f => f.id !== c.id);
  if (original.length > 1) {
    assert.ok(web.validateDeck([...fill.slice(0, 46), ...original, ...original]).valid);
    assert.ok(!web.validateDeck([...fill.slice(0, 45), ...original, ...original, c]).valid);
  }
  return {
    id: c.id, fullName: c.fullName, defaultRef: c.uniqueId, refs: variants.map(v => v.uniqueId),
    availableRarities: rarities, type: c.type, cardPackage: c.cardPackage, godMark: c.godMark,
    migrationBatch: batch(source, c), p2Playable: variants.some(v => starter.has(v.uniqueId)),
    effectCount: c.effects.length, script: path, sha256LF: sha(source),
    sourceCardNo: source.match(/Source CardNo:\s*([^\n]+)/)?.[1].trim() ?? null,
    hasGeneratorTodo: source.includes('TODO: confirm ID'),
    sharedCodeReferences: references.get(c.id) ?? [],
  };
});
const byId = new Map(baseCards.map(c => [c.id, c]));

const cards = prints.map(c => {
  const base = byId.get(c.id)!;
  const ownershipUniqueId = getCardOwnershipKey(c);
  const adjusted = isAdjustedCard(c);
  const group = getCardAdjustmentGroupId(c);
  const owned = inventory.get(ownershipUniqueId);
  assert.ok(owned && owned.cardId === c.id && owned.rarity === c.rarity);
  assert.equal(group, c.id);
  assert.equal(c.uniqueId, c.id + ':' + c.rarity + (adjusted ? ':adjusted' : ''));
  assert.equal(inventory.has(c.uniqueId), !adjusted);
  const fill = fillers.filter(f => f.id !== c.id);
  assert.ok(web.validateDeck([...fill.slice(0, 49), c]).valid, c.uniqueId);
  if (adjusted) assert.ok(!web.validateDeck([...fill.slice(0, 48), SERVER_CARD_LIBRARY[ownershipUniqueId], c]).valid);
  const visible = isCardVisibleInCatalog(c);
  const bucket = visible && !adjusted ? shop.buckets.get(c.rarity) : undefined;
  const skin = skinRegistry.getCardSkin(c);
  const face = getCardImageUrl(c.id, c.rarity, false, c.availableRarities).slice(1);
  assert.ok(images.has(face), face);
  return {
    id: c.id, uniqueId: c.uniqueId, fullName: c.fullName, specialName: c.specialName || null,
    type: c.type, faction: c.faction ?? null, color: c.color, colorReq: c.colorReq,
    acValue: c.acValue, power: c.power ?? null, damage: c.damage ?? null,
    godMark: !!c.godMark, feijingMark: !!c.feijingMark, isrush: !!c.isrush,
    isShenyi: !!c.isShenyi, isHeroic: !!c.isHeroic, isAnnihilation: !!c.isAnnihilation,
    canAttack: c.type === 'UNIT' ? c.canAttack ?? true : null,
    cardPackage: c.cardPackage ?? null, rarity: c.rarity, availableRarities: base.availableRarities,
    adjustmentGroupId: group, adjustmentVersion: getCardAdjustmentVersionKey(c),
    adjustmentLabel: c.adjustmentLabel ?? null, adjustmentDescription: c.adjustmentDescription ?? null,
    ownershipUniqueId, inventoryEligible: inventory.has(c.uniqueId), visible, deckValidated: true,
    drawPool: bucket ? (bucket === 'prPool' ? 'prize' : 'basic') : null, bucket: bucket ?? null,
    crystalValues: adjusted ? null : shop.crystals.get(c.rarity),
    face, skinKey: skin?.key ?? null, skinPath: skin?.url ?? null,
    migrationBatch: base.migrationBatch, p2Playable: starter.has(c.uniqueId), p2Copies: starter.get(c.uniqueId) ?? 0,
    script: base.script, effects: c.effects.map(effectInfo),
  };
});
const facePaths = [...new Set(cards.map(c => c.face))].sort();
const faces = facePaths.map(path => images.get(path)!);
const skins = skinRegistry.getAvailableCardSkins().sort((a,b) => compare(a.key, b.key)).map(s => {
  const matches = cards.filter(c => c.skinKey === s.key);
  return { key: s.key, name: s.name, ...images.get(s.url)!, ids: [...new Set(matches.map(c => c.id))], refs: matches.map(c => c.uniqueId) };
});
const unmatchedSkinKeys = skins.filter(s => !s.ids.length).map(s => s.key);
const batches = countBy(baseCards.map(c => c.migrationBatch));
const pools = countBy(cards.map(c => c.drawPool ?? 'excluded'));
const summary = {
  baseCount: ids.length, referenceCount: cards.length, adjustmentGroups: new Set(cards.map(c => c.adjustmentGroupId)).size,
  inventoryCount: inventory.size, visibleCount: cards.filter(c => c.visible).length,
  deckValidated: cards.filter(c => c.deckValidated).length,
  baseTypes: countBy(baseCards.map(c => c.type)), baseGodMark: originals.filter(c => c.godMark).length,
  referenceTypes: countBy(cards.map(c => c.type)), referenceGodMark: cards.filter(c => c.godMark).length,
  versions: countBy(cards.map(c => c.adjustmentVersion)), rarities: countBy(cards.map(c => c.rarity)),
  multiRarityIds: baseCards.filter(c => c.availableRarities.length > 1).map(c => c.id),
  adjustedRefs: cards.filter(c => c.adjustmentVersion === 'adjusted').map(c => c.uniqueId),
  pools, buckets: countBy(cards.map(c => c.bucket ?? 'excluded')),
  faceCount: faces.length, faceFormats: countBy(faces.map(f => f.format)),
  skinCount: skins.length, unmatchedSkinKeys,
  skinIds: new Set(skins.flatMap(s => s.ids)).size, skinRefs: skins.flatMap(s => s.refs).length,
  baseEffects: originals.flatMap(c => c.effects).length,
  effectTypes: countBy(originals.flatMap(c => c.effects.map(e => e.type))),
  emptyFeijing: originals.filter(c => !c.effects.length && c.feijingMark).length,
  generatorTodos: baseCards.filter(c => c.hasGeneratorTodo).length,
  sharedCodeIds: baseCards.filter(c => c.sharedCodeReferences.length).length,
  batches, p2Playable: baseCards.filter(c => c.p2Playable).length,
  pendingBase: baseCards.filter(c => !c.p2Playable).length, pendingRefs: cards.filter(c => !c.p2Playable).length,
  pendingBatches: countBy(baseCards.filter(c => !c.p2Playable).map(c => c.migrationBatch)),
};
assert.deepEqual(batches, { A: 19, B: 80, C: 85, D: 218, E: 241, F: 1 });
assert.deepEqual(pools, { basic: 597, prize: 52, excluded: 1 });
assert.deepEqual(summary.versions, { original: 649, adjusted: 1 });
assert.deepEqual(summary.multiRarityIds, ['102050085', '104020066', '104030125', '105000117', '105110113']);
assert.deepEqual(summary.adjustedRefs, ['102050090:SR:adjusted']);
assert.deepEqual(summary.baseTypes, { UNIT: 436, STORY: 133, ITEM: 75 });
assert.equal(summary.visibleCount, 650);
assert.equal(summary.baseGodMark, 143);
assert.equal(summary.referenceGodMark, 146);
assert.equal(summary.baseEffects, 926);
assert.equal(summary.emptyFeijing, 16);
assert.equal(summary.pendingBase, 631);
assert.equal(summary.pendingRefs, 637);
assert.equal(summary.faceCount, 649);
assert.deepEqual(summary.faceFormats, { JPEG: 573, PNG: 76 });
assert.equal(summary.skinCount, 21);
assert.equal(summary.skinCount, skinPaths.length);
assert.equal(summary.skinIds, 44);
assert.equal(summary.skinRefs, 45);
assert.deepEqual(unmatchedSkinKeys, ['妮可拉斯']);
const notes = {
  A: '主卡效果数组为空，仍需处理关键词和费用',
  B: '其余脚本，可能包含触发、费用、目标或引擎标记',
  C: '脚本含 applyContinuous 持续效果回调',
  D: '脚本含 onQueryResolve 或 onCostResolve 回调',
  E: '脚本含 step 字段，需核对分步结算',
  F: '脚本含 createAdjustedCards 调整工厂',
};
const catalog = { schemaVersion: 1, archive, archiveHash, summary, batchRules: notes, referenceFiles,
  baseCards, cards, faces, skins };

const csv = (values: unknown[]) => values.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',');
const rows = [
  csv(['基础ID','引用','名称','版本','稀有度','收录','类别','颜色','颜色要求','势力','专名','AC','力量','伤害','神蚀','菲晶','速攻','神依','英勇','歼灭',
    '卡库可见','独立库存','库存引用','可抽卡包','抽取池','制作卡晶','分解卡晶','图像路径','实际格式','皮肤键','迁移批次','P2预组张数','效果数','脚本']),
  ...cards.map(c => csv([c.id, c.uniqueId, c.fullName, c.adjustmentVersion, c.rarity, c.cardPackage, c.type, c.color,
    Object.entries(c.colorReq).map(([k, v]) => k + '×' + v).join(' '), c.faction, c.specialName, c.acValue, c.power, c.damage,
    c.godMark, c.feijingMark, c.isrush, c.isShenyi, c.isHeroic, c.isAnnihilation, c.visible, c.inventoryEligible,
    c.ownershipUniqueId, c.drawPool, c.bucket, c.crystalValues?.produce, c.crystalValues?.decompose,
    c.face, images.get(c.face)!.format, c.skinKey, c.migrationBatch, c.p2Copies, c.effects.length, c.script])),
];
const md = [
  '# P3 卡池与迁移目录', '',
  '现有 Web 卡池有 **644 种基础卡，650 条卡牌引用**。原生 P2 对战仅开放固定预组的 **13 种**，其余 **631 种** 待迁移。按引用计，还需覆盖 637 条。', '',
  '[筛选用 CSV](catalog.csv) 每条引用一行。[完整 JSON](catalog.json) 保留脚本位置、版本关系、效果元数据、图像摘要及皮肤匹配。', '',
  '## 统计口径', '',
  '| 口径 | 数量 | 用途 |', '|---|---:|---|',
  '| 基础 ID | 644 | 436 单位、133 故事、75 道具。143 种带神蚀标记 |',
  '| 原版引用 | 649 | 5 种另有 PR 稀有度。库存按 ID 与稀有度区分 |',
  '| 调整版引用 | 1 | 第二王女「赛利亚」102050090:SR:adjusted 与原版 102050090:SR 共用库存和卡图 |',
  '| 可见引用 | 650 | 逐条用 49 张不同的非神蚀基础卡补足，均通过 Web 构筑校验。含 146 条神蚀引用 |',
  '| 普通卡包 | 597 | C/U、R、SR、UR/SER 接入对应的抽取池 |',
  '| 奖品卡包 | 52 | PR 池。调整版不单独抽取、制作或分解 |', '',
  '双稀有度 ID 为 ' + summary.multiRarityIds.join('、') + '。每组最多 4 张，跨稀有度合计，调整前后不可混用。构筑校验只验证规则。库存记录表示可独立持有的条目，不读取账号收藏，也不推算抽中概率。', '',
  '## 迁移批次', '',
  '按 F → A → E → D → C → B 的顺序匹配，每个基础 ID 只计一次。字段匹配用于安排核对顺序，不能据此判断难度或功能已通过。', '',
  '| 批次 | 判据 | 总计 | P2 已覆盖 | 待迁移 |', '|---|---|---:|---:|---:|',
  ...Object.entries(notes).map(([k, note]) => '| ' + [k, note, batches[k], batches[k] - summary.pendingBatches[k], summary.pendingBatches[k]].join(' | ') + ' |'),
  '| 合计 | | 644 | 13 | 631 |', '',
  '625 种基础卡有 926 条效果。19 种主卡效果数组为空，其中 16 种带菲晶，另有瑟诺布的信使、商队的随从和 [预期空效果的 PR 卡](../../script/test-pr-audit.ts) New装小熊猫。', '',
  '保留 ' + summary.generatorTodos + ' 个生成器 TODO 标记。另有 ' + summary.sharedCodeIds + ' 种基础 ID 在五个共用模块中出现，JSON 列出文本命中行，可能包含注释。实际行为还需结合共享规则、卡牌脚本和场景测试核实。', '',
  '## P2 固定预组', '',
  '| 引用 | 名称 | 张数 | 能力 |', '|---|---|---:|---|',
  ...cards.filter(c => c.p2Playable).map(c => '| ' + [c.uniqueId, c.fullName, c.p2Copies,
    c.feijingMark ? '菲晶' : c.type === 'STORY' ? '己方单位参战时中止战斗' : '普通单位'].join(' | ') + ' |'),
  '', '只计入 [原生预组](../../native/src/starter.hpp) 的实际引用。P1 独立练习及已编目的其他卡牌未计入可实战范围。', '',
  '## 资源与复核', '',
  '649 张不同卡面均在原图归档内。扩展名均为 .jpg，核对文件头后有 573 张 JPEG 和 76 张 PNG。调整版沿用原图。21 张皮肤中有 20 个键匹配 44 种基础单位、45 条引用，妮可拉斯未匹配。皮肤不产生新规则或库存。', '',
  '在仓库根目录保留原始 pics.tar.gz，运行 `node --import tsx script/p3-catalog.mts` 生成目录，追加 `--check` 逐字比对现有文件。脚本只写本目录下的三个 catalog 文件。', '',
  '数据来自 [服务端加载器](../../server/card_loader.ts)、[库存目录](../../server/card_inventory.ts)、[商店与图鉴](../../server/index.ts)、[版本关系](../../src/lib/cardAdjustments.ts)、[皮肤](../../src/data/cardSkins.ts) 及 [卡图路径](../../src/lib/utils.ts)。效果函数只列回调名，JSON 不能替代可执行脚本。', '',
].join('\n');
const outputs = { 'catalog.json': JSON.stringify(catalog, null, 2) + '\n', 'catalog.csv': '\uFEFF' + rows.join('\r\n') + '\r\n', 'catalog.md': md };
const check = process.argv.includes('--check');
if (!check) mkdirSync(dir, { recursive: true });
for (const [name, text] of Object.entries(outputs)) {
  const path = dir + '/' + name;
  if (check) assert.ok(readFileSync(path, 'utf8') === text, 'Regenerate ' + path);
  else writeFileSync(path, text, 'utf8');
}
console.log(check ? 'Verified' : 'Generated', dir, JSON.stringify(summary));
