import express, { type Express, type Request, type Response } from 'express';
import type { Pool, PoolConnection } from 'mariadb';
import sharp from 'sharp';
import {
  closeReasons, issuePlatforms, issueStatuses, issueTypes, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_RELEASE_ITEMS,
  type Issue, type ReleaseItem
} from '../src/lib/issues';

type Account = { userId: string; username: string; displayName: string; role: string };
type Authenticate = (req: Request, res: Response) => Promise<Account | null>;

export async function initIssueTables(db: PoolConnection) {
  await db.query(`CREATE TABLE IF NOT EXISTS issues (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id VARCHAR(50) NOT NULL,
    title VARCHAR(100) NOT NULL,
    category VARCHAR(32) NOT NULL,
    platform VARCHAR(20) NOT NULL,
    description TEXT NOT NULL,
    card VARCHAR(100) NOT NULL,
    game_version VARCHAR(40) NOT NULL,
    image_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT '待处理',
    close_reason VARCHAR(32) NOT NULL DEFAULT '',
    fixed_version VARCHAR(40) NOT NULL DEFAULT '',
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    revision INT UNSIGNED NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    INDEX (hidden, id), INDEX (hidden, status, id), INDEX (user_id, created_at)
  ) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE IF NOT EXISTS issue_images (
    issue_id INT UNSIGNED NOT NULL,
    position TINYINT UNSIGNED NOT NULL,
    image MEDIUMBLOB NOT NULL,
    PRIMARY KEY (issue_id, position),
    FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE IF NOT EXISTS issue_comments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    issue_id INT UNSIGNED NOT NULL,
    user_id VARCHAR(50) NOT NULL,
    parent_id INT UNSIGNED NULL,
    body TEXT NOT NULL,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    created_at BIGINT NOT NULL,
    INDEX (issue_id, hidden, id), INDEX (user_id, created_at),
    FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE IF NOT EXISTS issue_encounters (
    issue_id INT UNSIGNED NOT NULL,
    user_id VARCHAR(50) NOT NULL,
    PRIMARY KEY (issue_id, user_id),
    FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);
}

class IssueError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function check(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new IssueError(status, message);
}

function field(value: unknown, name: string, max: number, required = true) {
  if (!required && value == null) return '';
  check(typeof value === 'string', name + '格式不正确');
  const result = value.trim();
  check(!required || result, '请填写' + name);
  check(result.length <= max, name + '不能超过' + max + '个字符');
  return result;
}

function choice(value: unknown, options: readonly string[], name: string) {
  check(typeof value === 'string' && options.includes(value), '请选择有效的' + name);
  return value;
}

function positive(value: unknown, name = '编号') {
  check((typeof value === 'string' && /^[1-9]\d*$/.test(value) || typeof value === 'number')
    && Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 4294967295, name + '无效');
  return Number(value);
}

function isAdmin(user: Pick<Account, 'role'>) {
  return user.role?.toLowerCase() === 'admin';
}

function viewer(user: Account) {
  return { isAdmin: isAdmin(user), nickname: user.displayName || user.username };
}

async function transaction<T>(pool: Pool, run: (db: PoolConnection) => Promise<T>) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const result = await run(db);
    await db.commit();
    return result;
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}

// Keep the role valid until the moderation write commits, even if an admin's account changes.
function moderate(pool: Pool, user: Account, run: (db: PoolConnection) => Promise<void>) {
  check(isAdmin(user), '需要管理员权限', 403);
  return transaction(pool, async db => {
    const [account] = await db.query('SELECT role FROM users WHERE id=? LOCK IN SHARE MODE', [user.userId]);
    check(account && isAdmin(account), '需要管理员权限', 403);
    await run(db);
  });
}

// Only store a decoded and re-encoded JPEG. Attachments are never public static files.
async function decodeImages(input: unknown) {
  check(Array.isArray(input) && input.length <= MAX_IMAGES, '每条问题最多上传' + MAX_IMAGES + '张截图');
  const images: Buffer[] = [];
  for (const value of input) {
    check(typeof value === 'string' && value.length <= MAX_IMAGE_BYTES * 4 / 3 && value.startsWith('/9j/'), '截图格式或大小不正确');
    const bytes = Buffer.from(value, 'base64');
    check(bytes.toString('base64') === value, '截图数据无效');
    try {
      const jpeg = sharp(bytes, { limitInputPixels: 1920 * 1920, failOn: 'warning' });
      const { format, width, height } = await jpeg.metadata();
      if (format !== 'jpeg' || width > 1920 || height > 1920) throw new Error();
      images.push(await jpeg.jpeg({ quality: 88 }).toBuffer());
    } catch {
      throw new IssueError(400, '截图损坏或尺寸过大，请重新选择');
    }
  }
  return images;
}

const selectIssue = `SELECT i.id, i.title, i.category AS type, i.platform, i.description,
  i.card, i.game_version AS gameVersion, i.image_count AS imageCount,
  i.status, i.close_reason AS closeReason, i.fixed_version AS fixedVersion,
  i.revision, i.hidden, i.created_at AS createdAt, i.updated_at AS updatedAt,
  COALESCE(NULLIF(u.display_name, ''), u.username, '玩家') AS nickname,
  (SELECT COUNT(*) FROM issue_comments c WHERE c.issue_id=i.id AND c.hidden=0) AS commentCount,
  (SELECT COUNT(*) FROM issue_encounters e WHERE e.issue_id=i.id) AS encounterCount,
  EXISTS (SELECT 1 FROM issue_encounters e WHERE e.issue_id=i.id AND e.user_id=?) AS encountered
  FROM issues i LEFT JOIN users u ON u.id=i.user_id`;

function toIssue(row: Issue): Issue {
  return { ...row, createdAt: Number(row.createdAt), updatedAt: Number(row.updatedAt),
    hidden: Boolean(row.hidden), encountered: Boolean(row.encountered),
    encounterCount: Number(row.encounterCount), commentCount: Number(row.commentCount) };
}

async function listIssues(pool: Pool, user: Account, filters: Request['query']) {
  const page = positive(filters.page ?? 1, '页码');
  const pageSize = 20;
  const hidden = filters.hidden === 'true';
  check(!hidden || isAdmin(user), '需要管理员权限', 403);
  const where = ['i.hidden=?'];
  const values: (string | boolean)[] = [hidden];
  for (const [key, column, options] of [
    ['type', 'category', issueTypes], ['platform', 'platform', issuePlatforms], ['status', 'status', issueStatuses]
  ] as const) {
    if (filters[key]) {
      where.push('i.' + column + '=?');
      values.push(choice(filters[key], options, '筛选条件'));
    }
  }
  const q = field(filters.q, '搜索内容', 100, false);
  if (q) {
    where.push('(INSTR(i.title, ?) OR INSTR(i.description, ?) OR INSTR(i.card, ?) OR CAST(i.id AS CHAR)=?)');
    values.push(q, q, q, q.replace(/^#/, ''));
  }
  const clause = ' WHERE ' + where.join(' AND ');
  const [count] = await pool.query('SELECT COUNT(*) AS total FROM issues i' + clause, values);
  const rows = await pool.query(selectIssue + clause + ' ORDER BY i.id DESC LIMIT ? OFFSET ?',
    [user.userId, ...values, pageSize, (page - 1) * pageSize]);
  return { ...viewer(user), issues: rows.map(toIssue), total: Number(count.total), pageSize };
}

async function getDetail(pool: Pool, user: Account, id: number) {
  const [row] = await pool.query(selectIssue + ' WHERE i.id=? AND (i.hidden=0 OR ?)',
    [user.userId, id, isAdmin(user)]);
  check(row, '问题不存在或已隐藏', 404);
  const comments = await pool.query(`SELECT c.id, c.parent_id AS parentId, c.body, c.created_at AS createdAt,
    COALESCE(NULLIF(u.display_name, ''), u.username, '玩家') AS nickname
    FROM issue_comments c LEFT JOIN users u ON u.id=c.user_id
    WHERE c.issue_id=? AND c.hidden=0 ORDER BY c.id`, [id]);
  for (const comment of comments) comment.createdAt = Number(comment.createdAt);
  return { ...viewer(user), issue: toIssue(row), comments };
}

async function createIssue(pool: Pool, user: Account, body: Request['body']) {
  const title = field(body.title, '标题', 100);
  const type = choice(body.type, issueTypes, '问题类型');
  const platform = choice(body.platform, issuePlatforms, '发生平台');
  const description = field(body.description, '问题描述', 5000);
  const card = field(body.card, '关联卡牌', 100, false);
  const gameVersion = field(body.gameVersion, '游戏版本', 40, false);
  const images = await decodeImages(body.images ?? []);
  return transaction(pool, async db => {
    const now = Date.now();
    const result = await db.query(`INSERT INTO issues
      (user_id, title, category, platform, description, card, game_version, image_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [user.userId, title, type, platform, description, card, gameVersion, images.length, now, now]);
    const id = Number(result.insertId);
    for (const [index, image] of images.entries()) {
      await db.query('INSERT INTO issue_images (issue_id, position, image) VALUES (?, ?, ?)', [id, index, image]);
    }
    return { id };
  });
}

// Hold a shared lock while adding feedback, so hiding a report and adding feedback cannot race.
async function checkVisible(db: PoolConnection, id: number) {
  const [issue] = await db.query('SELECT id FROM issues WHERE id=? AND hidden=0 LOCK IN SHARE MODE', [id]);
  check(issue, '问题不存在或已隐藏', 404);
}

async function updateIssue(db: PoolConnection, id: number, body: Request['body']) {
  const revision = positive(body.revision, '修订号');
  const [row] = await db.query('SELECT status, hidden, revision FROM issues WHERE id=? FOR UPDATE', [id]);
  check(row, '问题不存在', 404);
  check(row.revision === revision, '问题状态已变化，请刷新后重试', 409);
  if (body.hidden !== undefined) {
    check(typeof body.hidden === 'boolean' && body.status === undefined, '请单独修改可见性');
    await db.query('UPDATE issues SET hidden=?, revision=revision+1, updated_at=? WHERE id=?',
      [body.hidden, Date.now(), id]);
    return;
  }
  check(!row.hidden, '请先恢复已隐藏的问题', 409);
  const status = choice(body.status, issueStatuses, '处理状态');
  const fixedVersion = status === '已修复' ? field(body.fixedVersion, '修复版本', 40) : '';
  const closeReason = status === '已关闭' ? choice(body.closeReason, closeReasons, '关闭原因') : '';
  await db.query(`UPDATE issues SET status=?, fixed_version=?, close_reason=?, revision=revision+1, updated_at=?
    WHERE id=?`, [status, fixedVersion, closeReason, Date.now(), id]);
}

async function release(db: PoolConnection, body: Request['body']) {
  const fixedVersion = field(body.fixedVersion, '修复版本', 40);
  check(Array.isArray(body.items) && body.items.length && body.items.length <= MAX_RELEASE_ITEMS,
    '请选择 1 至 ' + MAX_RELEASE_ITEMS + ' 条问题');
  const items: ReleaseItem[] = body.items.map((item: ReleaseItem) => ({
    id: positive(item?.id), revision: positive(item?.revision, '修订号')
  }));
  const ids = items.map(item => item.id).sort((a, b) => a - b);
  check(new Set(ids).size === ids.length, '批次中存在重复问题');
  const marks = ids.map(() => '?').join(',');
  // Lock the whole selection in PK order. Revisions change on moderation, not on player comments.
  const rows: (ReleaseItem & { hidden: number; status: string })[] = await db.query(
    `SELECT id, status, hidden, revision FROM issues WHERE id IN (${marks}) ORDER BY id FOR UPDATE`, ids);
  const current = new Map(rows.map(row => [row.id, row]));
  const conflicts: string[] = [];
  for (const item of items) {
    const row = current.get(item.id);
    if (!row || row.hidden || row.status !== '待发版' || row.revision !== item.revision) {
      const state = !row ? '不存在' : row.hidden ? '已隐藏' : row.status;
      conflicts.push(`#${item.id}（${state}）`);
    }
  }
  check(!conflicts.length, '整批未更新，请重新核对：' + conflicts.join('、'), 409);
  await db.query(`UPDATE issues SET status='已修复', fixed_version=?, close_reason='',
    revision=revision+1, updated_at=? WHERE id IN (${marks})`, [fixedVersion, Date.now(), ...ids]);
}

export function registerIssueRoutes(app: Express, pool: Pool, authenticate: Authenticate) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    authenticate(req, res).then(user => {
      if (!user) return;
      res.locals.account = user;
      next();
    }).catch(next);
  });

  // Keep the larger body limit local to authenticated submissions with base64 screenshots.
  const parseForm = express.json({ limit: '1mb' });
  const parseAction = express.json({ limit: '32kb' });
  router.use((req, res, next) =>
    (req.method === 'POST' && req.path === '/' ? parseForm : parseAction)(req, res, next));

  type Handler = (req: Request, res: Response, user: Account) => Promise<void>;
  const handle = (run: Handler): express.RequestHandler => (req, res, next) => {
    run(req, res, res.locals.account).catch(next);
  };

  router.get('/', handle(async (req, res, user) => {
    res.json(await listIssues(pool, user, req.query));
  }));
  router.post('/', handle(async (req, res, user) => {
    res.status(201).json(await createIssue(pool, user, req.body));
  }));
  router.get('/:id', handle(async (req, res, user) => {
    res.json(await getDetail(pool, user, positive(req.params.id)));
  }));
  router.get('/:id/images/:index', handle(async (req, res, user) => {
    check(/^\d+$/.test(req.params.index) && Number(req.params.index) < MAX_IMAGES, '图片不存在', 404);
    const [row] = await pool.query(`SELECT a.image FROM issue_images a JOIN issues i ON i.id=a.issue_id
      WHERE a.issue_id=? AND a.position=? AND (i.hidden=0 OR ?)`,
      [positive(req.params.id), Number(req.params.index), isAdmin(user)]);
    check(row, '图片不存在或已隐藏', 404);
    res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(row.image);
  }));

  router.put('/:id/encounter', handle(async (req, res, user) => {
    const id = positive(req.params.id);
    check(typeof req.body.active === 'boolean', '标记状态无效');
    await transaction(pool, async db => {
      await checkVisible(db, id);
      const sql = req.body.active
        ? 'INSERT INTO issue_encounters (issue_id,user_id) VALUES (?,?) ON DUPLICATE KEY UPDATE issue_id=issue_id'
        : 'DELETE FROM issue_encounters WHERE issue_id=? AND user_id=?';
      await db.query(sql, [id, user.userId]);
    });
    res.sendStatus(204);
  }));
  router.post('/:id/comments', handle(async (req, res, user) => {
    const id = positive(req.params.id);
    const body = field(req.body.body, '评论', 2000);
    const parentId = req.body.parentId == null ? null : positive(req.body.parentId);
    await transaction(pool, async db => {
      await checkVisible(db, id);
      if (parentId != null) {
        const [parent] = await db.query(`SELECT id FROM issue_comments
          WHERE id=? AND issue_id=? AND hidden=0 LOCK IN SHARE MODE`, [parentId, id]);
        check(parent, '回复的评论不存在或已隐藏', 404);
      }
      await db.query(`INSERT INTO issue_comments (issue_id, user_id, parent_id, body, created_at)
        VALUES (?, ?, ?, ?, ?)`, [id, user.userId, parentId, body, Date.now()]);
    });
    res.sendStatus(204);
  }));
  router.delete('/:id/comments/:commentId', handle(async (req, res, user) => {
    await moderate(pool, user, async db => {
      const result = await db.query('UPDATE issue_comments SET hidden=1 WHERE issue_id=? AND id=?',
        [positive(req.params.id), positive(req.params.commentId)]);
      check(result.affectedRows, '评论不存在', 404);
    });
    res.sendStatus(204);
  }));

  router.patch('/:id', handle(async (req, res, user) => {
    await moderate(pool, user, db => updateIssue(db, positive(req.params.id), req.body));
    res.sendStatus(204);
  }));
  router.post('/release', handle(async (req, res, user) => {
    await moderate(pool, user, db => release(db, req.body));
    res.sendStatus(204);
  }));

  const errors: express.ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof IssueError) {
      res.status(error.status).json({ error: error.message });
    } else if (error.status === 413) {
      res.status(413).json({ error: '截图或提交内容过大' });
    } else if (error.status === 400) {
      res.status(400).json({ error: '请求内容格式错误' });
    } else {
      console.error('[Issues]', error.code || error.name);
      res.status(500).json({ error: '问题服务暂时不可用，请稍后再试' });
    }
  };
  router.use(errors);
  app.use('/api/issues', router);
}
