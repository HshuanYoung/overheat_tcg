import type { Express } from 'express';
import { resolve } from 'node:path';
import { webPages } from '../src/lib/webPages';

/** Register before serving dist. Other addresses keep their normal HTTP status. */
export function registerWebRoutes(app: Express, publicDir = 'dist') {
  app.get(['/', '/index.html'], (_req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(resolve(publicDir, 'index.html'));
  });
  app.get(webPages, (_req, res) => {
    res.set('Cache-Control', 'no-store').sendFile(resolve(publicDir, 'web/index.html'));
  });
}
