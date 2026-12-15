// DB_HOST, DB_PORT, DB_USER and DB_PASSWORD must identify a local MariaDB test instance.
// Run with node --import tsx script/test-issues.mts. Never read .env or use DB_NAME.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import * as mariadb from 'mariadb';
import sharp from 'sharp';
import { initIssueTables, registerIssueRoutes } from '../server/issues';
import { MAX_IMAGES, type Issue, type IssueChange, type IssueDetail, type IssueDraft, type IssueList } from '../src/lib/issues';

const { DB_HOST: host, DB_PORT, DB_USER: user, DB_PASSWORD: password } = process.env;
const port = Number(DB_PORT);
assert(host === '127.0.0.1' || host === '::1' || host === 'localhost', 'Set DB_HOST to a loopback address');
assert(Number.isInteger(port) && port > 0 && port <= 65535, 'Set DB_PORT');
assert(user && typeof password === 'string', 'Set DB_USER and DB_PASSWORD explicitly');

const accounts = [
  { userId: 'a', username: 'alice', displayName: '玩家甲', role: 'user' },
  { userId: 'b', username: 'bob', displayName: '玩家乙', role: 'user' },
  { userId: 'c', username: 'charlie', displayName: '玩家丙', role: 'user' },
  { userId: 'd', username: 'dana', displayName: '管理员甲', role: 'admin' },
  { userId: 'e', username: 'erin', displayName: '管理员乙', role: 'admin' },
] as const;
type Account = typeof accounts[number];
const [author, reader, other, admin, reviewer] = accounts;

async function exercise(base: string, pool: mariadb.Pool) {
  async function api(method: string, path: string, account: Account | null, data?: unknown, expected?: number) {
    const response = await fetch(base + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {
        ...(account && { Authorization: 'Bearer ' + account.userId }),
        ...(data !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: JSON.stringify(data),
    });
    if (expected === undefined ? !response.ok : response.status !== expected) {
      assert.fail(`${method} ${path || '/'} as ${account?.username ?? 'guest'} expected ${expected ?? '2xx'}, got ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    return response;
  }
  async function list(account: Account, query = ''): Promise<IssueList> {
    return (await api('GET', query, account)).json();
  }
  async function detail(id: number, account: Account = reader): Promise<IssueDetail> {
    return (await api('GET', '/' + id, account)).json();
  }
  async function change(issue: Issue, update: Omit<IssueChange, 'revision'>) {
    await api('PATCH', '/' + issue.id, admin, { revision: issue.revision, ...update });
    const { issue: saved } = await detail(issue.id, admin);
    assert.ok(saved.revision > issue.revision);
    for (const [key, value] of Object.entries(update)) assert.equal(saved[key as keyof Issue], value);
    return saved;
  }

  const draft: IssueDraft = {
    title: '卡牌效果没有触发', type: '卡牌效果', platform: 'Windows',
    description: '在回合开始时使用卡牌。\n预期抽一张牌，实际没有抽牌。', card: '101000001', gameVersion: '1.0.0',
  };
  async function create(account: Account, fields: Partial<IssueDraft>, images: string[] = []) {
    const response = await api('POST', '', account, { ...draft, ...fields, images });
    const { id } = await response.json();
    assert.ok(Number.isSafeInteger(id) && id > 0);
    return Number(id);
  }

  await api('GET', '', null, undefined, 401);
  await api('POST', '', null, draft, 401);
  await api('GET', '?hidden=true', reader, undefined, 403);
  assert.equal((await list(reader)).isAdmin, false);
  assert.equal((await list(admin)).isAdmin, true);
  // A photo-sized body exercises the issue upload parser beyond the default JSON limit.
  const raw = { width: 512, height: 384, channels: 3 as const };
  const jpeg = await sharp(randomBytes(raw.width * raw.height * raw.channels), { raw }).jpeg().toBuffer();
  const image = jpeg.toString('base64');
  assert.ok(image.length > 100 * 1024);
  for (const invalid of [
    { title: '  ' }, { title: '字'.repeat(101) }, { description: '' }, { type: '无效分类' }, { platform: '' },
    { images: [Buffer.from('not a JPEG').toString('base64')] },
    { images: [image.slice(0, 16)] },
    { images: Array(MAX_IMAGES + 1).fill(image) },
  ]) {
    await api('POST', '', reviewer, { ...draft, images: [], ...invalid }, 400);
  }
  assert.equal((await list(reader)).total, 0);
  const a = await create(author, {}, [image]);
  const b = await create(reader, { title: '列表滚动异常', type: '界面问题', platform: '网页', card: '', gameVersion: '' });
  const c = await create(other, { title: '优化加载速度', type: '优化建议', platform: '安卓' });
  assert.equal((await list(reader)).total, 3);
  const query = new URLSearchParams({ q: draft.card, type: draft.type, platform: draft.platform, status: '待处理' });
  assert.deepEqual((await list(reader, '?' + query)).issues.map(item => item.id), [a]);
  const { issue: first } = await detail(a);
  assert.equal(first.nickname, author.displayName);
  assert.equal(first.description, draft.description);
  assert.equal(first.status, '待处理');
  assert.equal(first.imageCount, 1);
  assert.equal(first.hidden, false);
  assert.equal(first.encountered, false);
  const shot = `/${a}/images/0`;
  await api('GET', shot, null, undefined, 401);
  const photo = await api('GET', shot, reader);
  assert.match(photo.headers.get('content-type') ?? '', /^image\/jpeg/);
  assert.match(photo.headers.get('cache-control') ?? '', /no-store/);
  const metadata = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
  assert.equal(metadata.width, raw.width);
  assert.equal(metadata.height, raw.height);

  for (const active of [true, true, false, false]) {
    await api('PUT', `/${a}/encounter`, reader, { active });
    const { issue } = await detail(a);
    assert.equal(issue.encountered, active);
    assert.equal(issue.encounterCount, first.encounterCount + Number(active));
    assert.equal((await detail(a, other)).issue.encountered, false);
  }
  const thread = `/${a}/comments`;
  await api('POST', thread, reader, { body: ' ' }, 400);
  await api('POST', thread, reader, { body: '我在第二回合也遇到了。' });
  const [comment] = (await detail(a)).comments;
  assert.equal(comment.nickname, reader.displayName);
  assert.equal(comment.parentId, null);
  await api('POST', `/${b}/comments`, reader, { body: '跨问题回复', parentId: comment.id }, 404);
  await api('POST', thread, author, { body: '感谢补充。', parentId: comment.id });
  const discussion = await detail(a);
  const reply = discussion.comments.find(item => item.parentId === comment.id);
  assert.ok(reply && reply.nickname === author.displayName && reply.body === '感谢补充。');
  assert.equal(discussion.issue.commentCount, 2);
  await api('DELETE', thread + '/' + reply.id, reader, undefined, 403);
  await api('DELETE', thread + '/' + reply.id, admin);
  assert.deepEqual((await detail(a)).comments.map(item => item.id), [comment.id]);
  await api('POST', thread, reader, { body: '继续回复', parentId: reply.id }, 404);

  const current = (await detail(a)).issue;
  await api('PATCH', '/' + a, author, { revision: current.revision, hidden: true }, 403);
  await api('PATCH', '/' + a, reader, { revision: current.revision, status: '处理中' }, 403);
  await api('PATCH', '/' + a, admin, { revision: current.revision, status: '已关闭' }, 400);
  await api('PATCH', '/' + a, admin, { revision: current.revision, status: '已修复' }, 400);
  const hidden = await change(current, { hidden: true });
  await api('PATCH', '/' + a, reviewer, { revision: current.revision, hidden: false }, 409);
  assert.ok(!(await list(reader)).issues.some(item => item.id === a));
  assert.ok((await list(admin, '?hidden=true')).issues.some(item => item.id === a));
  await api('GET', '/' + a, author, undefined, 404);
  await api('GET', shot, reader, undefined, 404);
  await api('POST', thread, reader, { body: '已隐藏' }, 404);
  await api('PUT', `/${a}/encounter`, reader, { active: true }, 404);
  await change(hidden, { hidden: false });
  assert.equal((await detail(a)).issue.hidden, false);
  assert.equal((await api('GET', shot, reader)).status, 200);

  async function ready(id: number) {
    const working = await change((await detail(id, admin)).issue, { status: '处理中' });
    const prepared = await change(working, { status: '待发版' });
    return { id, revision: prepared.revision };
  }
  const [one, two, three] = await Promise.all([ready(a), ready(b), ready(c)]);
  const batch = { items: [one, two], fixedVersion: '1.0.1' };
  await api('POST', '/release', reader, batch, 403);
  await api('POST', '/release', admin, { ...batch, fixedVersion: '  ' }, 400);
  await api('POST', '/release', admin, { ...batch, items: [one, one] }, 400);
  // Simulate an old admin session after revoking access in the database.
  await pool.query("UPDATE users SET role='user' WHERE id=?", [reviewer.userId]);
  await api('POST', '/release', reviewer, batch, 403);
  await pool.query("UPDATE users SET role='admin' WHERE id=?", [reviewer.userId]);
  await api('POST', '/release', admin, batch);

  // The other administrator selected B and C before the first release completed.
  const conflict = await api('POST', '/release', reviewer, { items: [three, two], fixedVersion: '1.0.2' }, 409);
  const { error } = await conflict.json();
  assert.ok(error.includes('#' + b) && error.includes('已修复') && !error.includes('#' + c), error);
  for (const id of [a, b]) {
    const { issue } = await detail(id);
    assert.equal(issue.status, '已修复');
    assert.equal(issue.fixedVersion, batch.fixedVersion);
  }
  const { issue: remaining } = await detail(c);
  assert.equal(remaining.status, '待发版');
  assert.equal(remaining.revision, three.revision);
  assert.equal(remaining.fixedVersion, '');
  await change(remaining, { status: '已关闭', closeReason: '重复问题' });

  // Run two overlapping releases concurrently, with opposite input order.
  const [left, shared, right] = await Promise.all([ready(a), ready(b), ready(c)]);
  const submit = (actor: Account, items: typeof batch.items, fixedVersion: string) =>
    fetch(base + '/release', { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + actor.userId, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, fixedVersion }) });
  const results = await Promise.all([
    submit(admin, [left, shared], '2.0.0'), submit(reviewer, [right, shared], '2.0.1')
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [204, 409]);
  const firstWon = results[0].ok;
  const winningVersion = firstWon ? '2.0.0' : '2.0.1';
  assert.equal((await detail(b)).issue.fixedVersion, winningVersion);
  assert.equal((await detail(firstWon ? a : c)).issue.fixedVersion, winningVersion);
  assert.equal((await detail(firstWon ? c : a)).issue.status, '待发版');
  assert.equal((await detail(a)).issue.gameVersion, draft.gameVersion);
}

async function run(pool: mariadb.Pool) {
  const conn = await pool.getConnection();
  try {
    await conn.query(`CREATE TABLE users (id VARCHAR(50) PRIMARY KEY, username VARCHAR(50),
      display_name VARCHAR(50), role VARCHAR(20))`);
    await conn.batch('INSERT INTO users (id, username, display_name, role) VALUES (?, ?, ?, ?)',
      accounts.map(item => [item.userId, item.username, item.displayName, item.role]));
    await initIssueTables(conn);
    await initIssueTables(conn);
  } finally {
    await conn.release();
  }

  const app = express();
  registerIssueRoutes(app, pool, async (req, res) => {
    const account = accounts.find(item => req.headers.authorization === 'Bearer ' + item.userId);
    if (account) return account;
    res.status(401).end();
    return null;
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    await exercise(`http://127.0.0.1:${address.port}/api/issues`, pool);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

const options = { host, port, user, password, connectTimeout: 5000 };
const owner = await mariadb.createConnection(options);
const database = 'issue_test_' + randomBytes(12).toString('hex');
try {
  await owner.query('CREATE DATABASE ' + database + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  // Only enter the DROP scope after our own CREATE succeeds.
  try {
    const pool = mariadb.createPool({ ...options, database, connectionLimit: 4 });
    try {
      await run(pool);
    } finally {
      await pool.end();
    }
  } finally {
    await owner.query('DROP DATABASE ' + database);
  }
} finally {
  await owner.end();
}
console.log('PASS: issue validation, shared visibility, screenshots, encounters, replies, moderation and atomic releases');
