import express, { type Request, type Response, type Express } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { clientDeck } from '../client_library';
import { ModelStore, PublicationError } from './modelStore';

type Account = { userId: string; sessionVersion: number; role?: string };
type Options = {
  store: ModelStore;
  publicDir?: string;
  authenticate: (req: Request, res: Response) => Promise<Account | null>;
  account: (id: string) => Promise<{ session_version: number; role: string } | undefined>;
  cards: () => Promise<{ cards: unknown }[]>;
};

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const lifetime = 30 * 60 * 1000;
const admin = (user: { role?: string }) => user.role?.toUpperCase() === 'ADMIN';

export function registerAiRoutes(app: Express, options: Options) {
  const sessions = new Map<string, Account & { expiresAt: number }>();
  app.get('/ai-pair', (_req, res) => {
    res.set('Cache-Control', 'no-store').sendFile(resolve(options.publicDir ?? 'dist', 'ai-pair/index.html'));
  });
  const router = express.Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/version', (_req, res) => {
    const { active, fairFallback } = options.store.status();
    res.json({ active, fairFallback });
  });
  // Only the website exchanges its own session. A paired training machine
  // receives a scoped, short-lived opaque grant and never the website JWT.
  router.post('/pair', async (req, res) => {
    try {
      const account = await options.authenticate(req, res);
      if (!account) return;
      const now = Date.now(), userId = String(account.userId);
      for (const [key, item] of sessions) {
        if (item.expiresAt <= now || item.userId === userId) sessions.delete(key);
      }
      const token = 'ohai_' + randomBytes(32).toString('base64url');
      const expiresAt = now + lifetime;
      sessions.set(digest(token), { userId, sessionVersion: account.sessionVersion, role: account.role, expiresAt });
      res.json({ token, expiresAt, canPublish: admin(account) });
    } catch { res.status(503).json({ error: '暂时无法授权训练面板' }); }
  });
  // Authenticate the complete upload so a grant revoked or expired while
  // its body was in transit cannot change the current model.
  router.use(['/publish', '/rollback'], express.json({ limit: '256kb' }));
  router.use(async (req, res, next) => {
    try {
      const bearer = /^Bearer (ohai_[A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') || '');
      const key = bearer ? digest(bearer[1]) : '';
      const grant = sessions.get(key);
      const account = grant && grant.expiresAt > Date.now() && await options.account(grant.userId);
      if (!grant || !account || Number(account.session_version ?? 0) !== grant.sessionVersion ||
          grant.expiresAt <= Date.now() || !sessions.has(key)) {
        sessions.delete(key);
        res.status(401).json({ error: '配对已失效，请在网站重新授权' });
        return;
      }
      res.locals.grant = { userId: grant.userId, canPublish: admin(grant) && admin(account), expiresAt: grant.expiresAt };
      next();
    } catch { res.status(503).json({ error: '授权服务暂不可用' }); }
  });
  router.get('/decks', async (_req, res) => {
    try {
      const rows = await options.cards();
      const unique = new Map<string, string[]>();
      let invalid = 0;
      for (const row of rows) {
        const deck = clientDeck({ id: 'square', name: '', cards: row.cards }, 0, {});
        if (!deck.usable) { invalid++; continue; }
        const refs = deck.cards.map(c => c.id).sort();
        unique.set(JSON.stringify(refs), refs);
      }
      res.json({ decks: [...unique.values()], scanned: rows.length, invalid, duplicates: rows.length - invalid - unique.size });
    } catch { res.status(503).json({ error: '读取套牌广场失败' }); }
  });
  function status(res: Response, state: ReturnType<ModelStore['status']>) {
    const { expiresAt, canPublish } = res.locals.grant;
    res.json({ ...state, expiresAt, canPublish });
  }
  router.get('/status', (req, res) => {
    status(res, options.store.status(typeof req.query.requestId === 'string' ? req.query.requestId : undefined));
  });
  for (const action of ['publish', 'rollback'] as const) {
    router.post('/' + action, (req, res) => {
      if (res.locals.grant.expiresAt <= Date.now()) {
        res.status(401).json({ error: '配对已失效，请在网站重新授权' });
        return;
      }
      if (!res.locals.grant.canPublish) {
        res.status(403).json({ error: '模型发布和回退需要管理员权限' });
        return;
      }
      try {
        status(res, options.store.change(action, req.body, res.locals.grant.userId));
      } catch (error) {
        if (error instanceof PublicationError) res.status(error.status).json({ error: error.message });
        else res.status(500).json({ error: '模型存储失败，请检查服务端空间和权限' });
      }
    });
  }
  router.use((err: any, _req: Request, res: Response, _next: express.NextFunction) => {
    res.status(err?.status === 413 ? 413 : 400).json({ error: '请求格式或大小无效' });
  });
  app.use('/api/ai', router);
}
