import type { Express } from 'express';
import path from 'node:path';

// Keep the files out of dist. A fresh web build must never delete the installers.
export function registerDownloads(app: Express, root = process.env.OVERHEAT_DOWNLOAD_DIR ||
    path.resolve('..', 'overheat-downloads', 'current')) {
    for (const name of ['overheat-Windows.zip', 'overheat-Android.apk']) {
        app.get('/api/downloads/' + name, (_req, res, next) => {
            res.set('Cache-Control', 'no-cache');
            res.set('X-Content-Type-Options', 'nosniff');
            res.download(path.resolve(root, name), name, error => {
                if (!error) return;
                if (res.headersSent) return next(error);
                res.removeHeader('Content-Disposition');
                res.status(503).json({ error: '安装包暂时不可用，请稍后重试。' });
            });
        });
    }
}
