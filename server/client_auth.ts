import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { isAbsolute, join } from 'node:path';
import bcrypt from 'bcryptjs';
import type { Pool } from 'mariadb';
import { ClientFailure as Failure, clientDeck, clientDeckInput, clientInventory } from './client_library';

const minute = 60_000;
const lifetime = 24 * 60 * minute;
const key = () => randomBytes(32).toString('hex');
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
type Session = { user: string; device: string; expires: number; ticket: string };
type Config = { directory: string; loginLimit?: number; now?: () => number };
const deckFields = 'SELECT id, name, CASE WHEN OCTET_LENGTH(cards) <= 262144 THEN cards ELSE NULL END AS cards ';
const inventoryQuery = 'SELECT card_id, rarity, quantity FROM user_cards WHERE user_id = ?';

function send(res: ServerResponse, status: number, value: object) {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > 2 * 1024 * 1024) throw new Failure(413, '资料过大，请在网页版整理卡组后重试');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  res.end(json);
}
async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new Failure(415, '需要 JSON 请求');
  }
  const max = 8192;
  if (Number(req.headers['content-length']) > max) throw new Failure(413, '请求过大');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > max) throw new Failure(413, '请求过大');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Never echo request contents. */ }
  throw new Failure(400, '无效请求');
}
function deviceId(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{32,128}$/.test(value)) throw new Failure(400, '设备标识无效');
  return value;
}
function clientAddress(req: IncomingMessage) {
  // The loopback reverse proxy must overwrite X-Real-IP with its peer address.
  const address = req.headers['x-real-ip'];
  return typeof address === 'string' && isIP(address) ? address : req.socket.remoteAddress || 'local';
}

export function createClientAuth(pool: Pool, config: Config) {
  const { directory, loginLimit = 30, now = Date.now } = config;
  if (!directory || !isAbsolute(directory)) throw new Error('需要绝对路径 OVERHEAT_TICKET_DIR');
  if (!Number.isInteger(loginLimit) || loginLimit < 1 || loginLimit > 5000) throw new Error('登录限流参数无效');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || (process.getuid && (dir.uid !== process.getuid() || (dir.mode & 0o077)))) {
    throw new Error('票据目录必须由服务账户独占');
  }
  const sessions = new Map<string, Session>();
  const current = new Map<string, string>();
  const counters = new Map<string, { count: number; until: number }>();
  const dummy = bcrypt.hashSync(key(), 10);
  let active = 0;
  function limit(id: string, max: number) {
    const time = now();
    let window = counters.get(id);
    if (!window || window.until <= time) {
      window = { count: 0, until: time + minute };
      counters.set(id, window);
    }
    if (++window.count > max) throw new Failure(429, '请求过于频繁', Math.ceil((window.until - time) / 1000));
  }
  const file = (token: string) => join(directory, token + '.json');
  function revoke(id: string) {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    current.delete(s.user);
    counters.delete('ticket:' + id);
    counters.delete('library:' + id);
    counters.delete('save:' + id);
    rmSync(file(s.ticket), { force: true });
  }
  function authenticated(id: string, device?: string) {
    const s = sessions.get(id);
    if (s && s.expires <= now()) revoke(id);
    if (!s || current.get(s.user) !== id || (device !== undefined && device !== s.device)) {
      throw new Failure(401, '请重新登录');
    }
    return s;
  }
  // Keep the publication and session switch synchronous. The room process
  // only sees the final name after all bytes have been written and closed.
  function issue(user: string, device: string, previous?: string) {
    const token = key();
    const temp = join(directory, '.' + token + '.tmp');
    const expires = now() + minute;
    try {
      writeFileSync(temp, JSON.stringify({ user, device, expires }), { mode: 0o600, flag: 'wx' });
      if (previous) rmSync(file(previous), { force: true });
      renameSync(temp, file(token));
      return token;
    } finally {
      rmSync(temp, { force: true });
    }
  }
  function cleanup() {
    const time = now();
    for (const [id, s] of sessions) if (s.expires <= time) revoke(id);
    for (const [id, w] of counters) if (w.until <= time) counters.delete(id);
    // Also collect leftovers after an unclean exit. Ignore unrelated files.
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      if (!item.isFile() || !/^(?:[a-f0-9]{64}\.json|\.[a-f0-9]{64}\.tmp)$/.test(item.name)) continue;
      const path = join(directory, item.name);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat && stat.mtimeMs + minute <= time) rmSync(path, { force: true });
    }
  }
  cleanup();
  async function login(req: IncomingMessage) {
    limit('ip:' + clientAddress(req), loginLimit);
    const { username, password, device: raw } = await body(req);
    const device = deviceId(raw);
    if (typeof username !== 'string' || !username.trim() || username.length > 255 ||
        typeof password !== 'string' || !password || password.length > 256) throw new Failure(400, '请输入账号和密码');
    const email = username.trim().toLowerCase();
    limit('account:' + digest(email), 8);
    if (active >= 12) throw new Failure(429, '请稍后重试', 1);
    active++;
    try {
      const rows = await pool.query(
        'SELECT id, password_hash FROM users WHERE username = ? OR email = ? LIMIT 1', [username, email]);
      const row = rows[0];
      const matches = await bcrypt.compare(password, row?.password_hash || dummy);
      if (!matches || !row?.password_hash || row.id == null) throw new Failure(401, '账号或密码错误');
      const user = String(row.id);
      const session = key();
      const id = digest(session);
      const old = current.get(user);
      const token = issue(user, device, old && sessions.get(old)?.ticket);
      if (old) revoke(old);
      sessions.set(id, { user, device, expires: now() + lifetime, ticket: token });
      current.set(user, id);
      return { token, session, user };
    } finally {
      active--;
    }
  }
  async function library(id: string, session: Session) {
    limit('library:' + id, 30);
    const { user, device } = session;
    const [profile] = await pool.query('SELECT id, username, display_name FROM users WHERE id = ? LIMIT 1', [user]);
    authenticated(id, device);
    if (!profile || String(profile.id) !== user) {
      revoke(id);
      throw new Failure(401, '请重新登录');
    }
    // Fetch a read-only snapshot. Games keep their locked copy of the code.
    // One corrupt or unreasonably large Web deck must not hide the others.
    const [rows, owned] = await Promise.all([
      pool.query(deckFields + 'FROM decks WHERE user_id = ? ORDER BY updated_at DESC, id ASC', [user]),
      pool.query(inventoryQuery, [user])
    ]);
    // A concurrent logout, replacement or expiry must win over a slow read.
    authenticated(id, device);
    const inventory = clientInventory(owned);
    return { user, username: profile.username, displayName: profile.display_name || profile.username,
      decks: rows.map((row: any, index: number) => clientDeck(row, index, inventory)), inventory };
  }
  async function saveDeck(id: string, session: Session, data: Record<string, unknown>) {
    limit('save:' + id, 30);
    const { user, device } = session;
    const input = clientDeckInput(data, user);
    const conflict = () => new Failure(409, '卡组已在其他地方修改，请刷新后重试或另存为新卡组');
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      // Serialize creations per account, including simultaneous retries. The
      // deck lock also excludes Web writes during the revision check and save.
      const [account] = await db.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [user]);
      if (!account || String(account.id) !== user) {
        revoke(id);
        throw new Failure(401, '请重新登录');
      }
      const fetchDeck = async () => {
        const [row] = await db.query(deckFields + 'FROM decks WHERE id = ? AND user_id = ? FOR UPDATE', [input.id, user]);
        return row?.id === input.id ? row : undefined;
      };
      const previous = await fetchDeck();
      authenticated(id, device);
      const serialized = JSON.stringify(input.entries);
      const timestamp = now();
      if (!previous) {
        if (!input.create) throw new Failure(404, '未找到卡组，请刷新卡组列表');
        await db.query('INSERT INTO decks (id, user_id, name, cards, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          [input.id, user, input.name, serialized, timestamp, timestamp]);
      } else {
        const currentDeck = clientDeck(previous, -1, {});
        if (!currentDeck.editable) throw new Failure(400, currentDeck.reason || '卡组无法编辑');
        // A response can be lost after commit. Repeating the same contents
        // succeeds without writing, even when the submitted revision is old.
        const sameCards = input.entries === undefined || serialized === JSON.stringify(currentDeck.cards);
        if (input.name !== previous.name || !sameCards) {
          if (input.create || currentDeck.revision !== input.revision) throw conflict();
          const update = sameCards
            ? await db.query('UPDATE decks SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
              [input.name, timestamp, input.id, user])
            : await db.query('UPDATE decks SET name = ?, cards = ?, updated_at = ? WHERE id = ? AND user_id = ?',
              [input.name, serialized, timestamp, input.id, user]);
          if (update.affectedRows !== 1) throw conflict();
        }
      }
      const saved = await fetchDeck();
      if (!saved) throw conflict();
      if (saved.name !== input.name) throw new Failure(400, '卡组名称过长或包含不支持的字符');
      const inventory = clientInventory(await db.query(inventoryQuery, [user]));
      const deck = clientDeck(saved, -1, inventory);
      if (!deck.editable || (input.entries !== undefined && serialized !== JSON.stringify(deck.cards))) {
        throw new Failure(503, '保存校验失败，请稍后重试');
      }
      // A concurrent device switch, logout or timeout aborts uncommitted work.
      authenticated(id, device);
      await db.commit();
      return { user, deck };
    } catch (err) {
      await db.rollback();
      const code = (err as { code?: string }).code;
      if (code === 'ER_DUP_ENTRY') throw conflict();
      if (code === 'ER_DATA_TOO_LONG') throw new Failure(400, '卡组名称过长，请缩短后重试');
      throw err;
    } finally {
      await db.release();
    }
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (req.method === 'GET' && req.url === '/api/client/health') return send(res, 200, { ok: true });
    if (req.method !== 'POST') throw new Failure(404, '接口不存在');
    if (req.url === '/api/client/login') return send(res, 200, await login(req));
    const logout = req.url === '/api/client/logout';
    const reading = req.url === '/api/client/library';
    const saving = req.url === '/api/client/deck/save';
    if (!logout && !reading && !saving && req.url !== '/api/client/ticket') throw new Failure(404, '接口不存在');
    const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    if (!bearer) throw new Failure(401, '请重新登录');
    const data = logout ? null : await body(req);
    if (reading && Object.keys(data).some(k => k !== 'device')) throw new Failure(400, '只需提供设备标识');
    const device = logout ? undefined : deviceId(data.device);
    const id = digest(bearer[1]);
    const s = authenticated(id, device);
    if (reading) return send(res, 200, await library(id, s));
    if (saving) return send(res, 200, await saveDeck(id, s, data));
    if (logout) {
      req.resume();
      revoke(id);
      return send(res, 200, { ok: true });
    }
    limit('ticket:' + id, 30);
    s.ticket = issue(s.user, s.device, s.ticket);
    send(res, 200, { token: s.ticket, user: s.user });
  }
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch(err => {
      req.resume();
      if (res.headersSent || res.destroyed) return;
      const failure = err instanceof Failure ? err : new Failure(503, '登录服务暂时不可用');
      if (failure.retry) res.setHeader('Retry-After', failure.retry);
      send(res, failure.status, { error: failure.message });
    });
  });
  const timer = setInterval(() => {
    try { cleanup(); } catch { console.error('客户端票据清理失败'); }
  }, 30_000).unref();
  server.on('close', () => {
    clearInterval(timer);
    for (const id of sessions.keys()) revoke(id);
  });
  return server;
}

async function main() {
  process.env.DOTENV_CONFIG_QUIET = 'true';
  const { pool } = await import('./client_auth_pool');
  const server = createClientAuth(pool, { directory: process.env.OVERHEAT_TICKET_DIR || '',
    loginLimit: Number(process.env.OVERHEAT_CLIENT_LOGIN_PER_MINUTE ?? 30) });
  server.on('error', failed);
  server.listen(31874, '127.0.0.1', () => console.log('客户端登录服务已启动'));
  const stop = () => server.close(() => { void pool.end().catch(failed); });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
function failed() {
  console.error('客户端登录服务异常，请检查运行配置和目录权限');
  process.exit(1);
}
if (require.main === module) void main().catch(failed);
