import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chooseLocalAction, localCandidates, localScores, parseLocalPolicy, type LocalPolicyModel, type LocalPolicyView } from './localPolicy';
import { rulesHash } from './rulesHash.mjs';

declare const __OVERHEAT_AI_RULES__: string;
export const currentRules = typeof __OVERHEAT_AI_RULES__ === 'string' ? __OVERHEAT_AI_RULES__ : rulesHash();
const digest = (obj: unknown) => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const hashPattern = /^[0-9a-f]{64}$/;
const requestPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validVersion = (v: unknown) => v === 'baseline' || (typeof v === 'string' && hashPattern.test(v));
type RecordOfChange = { id: string; actor: string; signature: string; published: string; at: number };
type Registry = {
  active: string | null;
  previous: string | null;
  versions: string[];
  changes: RecordOfChange[];
};

export class PublicationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function checkedModel(input: unknown): LocalPolicyModel {
  try {
    if (!input || typeof input !== 'object' ||
        Object.keys(input).some(k => !['format', 'features', 'width', 'weights', 'updates'].includes(k))) {
      throw Error();
    }
    const model = parseLocalPolicy(input);
    if (model.format !== 'overheat-policy-v2' || !Number.isSafeInteger(model.updates) || model.updates < 1 ||
        !model.weights.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6)) throw Error();
    // This order is also used when checking content addressed files after restart.
    return { format: model.format, features: model.features, width: model.width, weights: model.weights, updates: model.updates };
  } catch {
    throw new PublicationError(422, '模型格式、特征或权重不兼容');
  }
}

// Exercise the deployed inference code on a fixed, public battle response
// before the active pointer can change. Both playing the story and passing
// are legal. The model is free to prefer either one.
export function checkPublishedInference(model: LocalPolicyModel) {
  const story = { id: 41, cardId: 41, owner: 0, kind: 'play', zone: 'hand', type: 'STORY',
    cost: 1, color: 'BLUE', colors: ['BLUE'], desc: '抽一张牌' };
  const attacker = { id: 27, cardId: 27, owner: 1, zone: 'unit', type: 'UNIT', power: 2500, damage: 2 };
  const board = { hand_count: 1, deck_count: 35, grave_count: 4, back_count: 3, goddess: false,
    front: [], items: [] };
  const view: LocalPolicyView = {
    step: 'counter', done: false, actor: 0, active: 1, turn: 6, min: 1, max: 1,
    players: [{ ...board, hand: [story], units: [] }, { ...board, hand: [], units: [attacker] }],
    options: [story], buttons: [{ id: 1007, kind: 'pass' }], suggested: [1007],
    chain: [], attackers: [27], defender: 0,
  };
  const actions = localCandidates(view);
  const scores = localScores(model, view, actions);
  const choice = chooseLocalAction(model, view, actions);
  if (actions.length !== 2 || scores.length !== 2 || !scores.every(Number.isFinite) ||
      choice.length !== 1 || ![1007, story.id].includes(choice[0]) ||
      scores[actions.findIndex(ids => ids.length === 1 && ids[0] === choice[0])] !== Math.max(...scores)) {
    throw new PublicationError(422, '固定对抗局面推理失败');
  }
  return choice[0];
}

function checkedReport(report: any) {
  const result = (r: any) => {
    if (!Number.isSafeInteger(r?.wins) || !Number.isSafeInteger(r?.games) ||
        r.games <= 0 || r.games > 1_000_000_000 || r.games % 2 || r.wins > r.games || 20 * r.wins < 11 * r.games) {
      throw new PublicationError(422, '两项胜率均须达到 55%，且按完整换座组计分');
    }
    return { wins: r.wins, games: r.games };
  };
  if (report?.stable !== true) throw new PublicationError(422, '模型尚未通过独立复测');
  const overall = result(report.overall), unseen = result(report.unseen);
  if (overall.games < 760 || overall.games > 800 || unseen.games < 380 || unseen.games > 400 ||
      overall.games - unseen.games > 400) {
    throw new PublicationError(422, '正式评测须覆盖两批共 800 局，其中陌生构筑 400 局，两项均最多剔除 5%');
  }
  if (unseen.wins > overall.wins || unseen.games - unseen.wins > overall.games - overall.wins) {
    throw new PublicationError(422, '陌生卡组战绩与综合战绩不一致');
  }
  return { overall, unseen, stable: true };
}

// Only the single Node service writes this directory. Never place it in dist,
// the repository checkout, or a directory cleared by a service upgrade.
export class ModelStore {
  private registry: Registry;
  private readonly damaged: boolean = false;
  private readonly cache = new Map<string, LocalPolicyModel>();
  constructor(readonly directory = process.env.OVERHEAT_AI_DIR || join(homedir(), '.overheat', 'published-ai')) {
    const index = join(directory, 'registry.json');
    if (!existsSync(index)) {
      this.registry = { active: null, previous: null, versions: [], changes: [] };
      return;
    }
    try {
      const record = JSON.parse(readFileSync(index, 'utf8'));
      if (!validVersion(record.active) || (record.previous !== null && !validVersion(record.previous)) ||
          !Array.isArray(record.versions) || !record.versions.every(validVersion) || !Array.isArray(record.changes) ||
          record.changes.some((entry: RecordOfChange) => !entry || !requestPattern.test(entry.id) ||
            !validVersion(entry.published) || !hashPattern.test(entry.signature))) {
        throw new Error();
      }
      this.registry = record;
    } catch {
      // A broken registry must neither stop unrelated website services nor be
      // replaced by a fresh history. Existing games retain their own version.
      this.registry = { active: 'baseline', previous: null, versions: [], changes: [] };
      this.damaged = true;
      console.error('[AI] 发布记录不可读，已禁用发布和回退。请从备份恢复 registry.json 后重启服务。');
    }
  }

  private write(file: string, data: unknown) {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temp = join(this.directory, randomUUID() + '.tmp');
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, JSON.stringify(data));
        fsyncSync(fd);
      } finally { closeSync(fd); }
      renameSync(temp, join(this.directory, file));
    } finally { rmSync(temp, { force: true }); }
  }

  get active() { return this.registry.active; }

  // null here selects the fair, projected default. Missing or corrupt files
  // must never route an already-bound game through the legacy hard strategy.
  model(id: string): LocalPolicyModel | null {
    if (!hashPattern.test(id)) return null;
    if (this.cache.has(id)) return this.cache.get(id)!;
    try {
      const data = JSON.parse(readFileSync(join(this.directory, id + '.json'), 'utf8'));
      const model = checkedModel(data.model);
      if (data.rulesHash !== currentRules || digest(model) !== id) return null;
      checkPublishedInference(model);
      if (this.cache.size >= 16) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(id, model);
      return model;
    } catch { return null; }
  }

  status(requestId?: string) {
    const { active, previous, versions, changes } = this.registry;
    const receipt = requestId && changes.find(c => c.id === requestId);
    return {
      active, previous, versions, rulesHash: currentRules,
      fairFallback: !!active && !this.model(active),
      ...(receipt ? { requestId: receipt.id, published: receipt.published } : {}),
    };
  }

  change(action: 'publish' | 'rollback', body: any, actor: string) {
    if (this.damaged) throw new PublicationError(409, '发布记录不可读，请先恢复服务端发布记录');
    const { requestId, expectedActive } = body || {};
    if (typeof requestId !== 'string' || !requestPattern.test(requestId) ||
        (expectedActive !== null && !validVersion(expectedActive))) {
      throw new PublicationError(400, '请求标识或预期版本无效');
    }
    const before = this.registry;
    const signature = digest([actor, action, body]);
    const receipt = before.changes.find(c => c.id === requestId);
    if (receipt) {
      if (receipt.signature !== signature) throw new PublicationError(409, '请求标识已用于另一项操作');
      return this.status(requestId);
    }
    if (expectedActive !== before.active) throw new PublicationError(409, '线上版本已变化，请刷新后重新选择');
    let published: string;
    if (action === 'publish') {
      if (body.rulesHash !== currentRules) throw new PublicationError(409, '卡牌规则或决策版本不一致，请更新并重新评测');
      const report = checkedReport(body.report);
      const model = checkedModel(body.model);
      published = digest(model);
      this.write(published + '.json', { model, rulesHash: currentRules, report });
      this.cache.delete(published);
      if (!this.model(published)) throw new PublicationError(500, '模型保存后校验失败');
    } else {
      if (!before.active || !before.previous) throw new PublicationError(409, '没有可回退的版本');
      published = before.previous;
      this.cache.delete(published);
      if (published !== 'baseline' && !this.model(published)) throw new PublicationError(409, '上一版本损坏或已不兼容');
    }
    // A crash before this atomic rename only leaves a harmless unreferenced
    // model. The selected version and its idempotent receipt change together.
    const next: Registry = {
      active: published,
      previous: published === before.active ? before.previous : before.active ?? 'baseline',
      versions: [...new Set([...before.versions, published])],
      changes: [...before.changes, { id: requestId, actor, signature, published, at: Date.now() }],
    };
    this.write('registry.json', next);
    this.registry = next;
    return this.status(requestId);
  }
}
