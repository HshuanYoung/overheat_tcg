import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'path';
import { defineConfig, loadEnv, type Connect } from 'vite';
import { managementPages } from './src/lib/webPages';

function routePages(development: boolean): Connect.NextHandleFunction {
  return (req, _res, next) => {
    const pathname = req.url?.split('?')[0] || '/';
    if (managementPages.includes(pathname.replace(/\/index\.html$/, '').replace(/\/$/, ''))) {
      req.url = development ? '/index.html' : '/web/index.html';
    } else if (development && (pathname === '/' || pathname === '/index.html')) {
      req.url = '/showcase/index.html';
    }
    next();
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss(), {
      name: 'overheat-site-entries',
      enforce: 'post',
      configureServer(server) {
        server.middlewares.use(routePages(true));
      },
      configurePreviewServer(server) {
        server.middlewares.use(routePages(false));
      },
      generateBundle(_, bundle) {
        // The public site shares session checks but never loads the management UI.
        const page = bundle['index.html'];
        if (page?.type !== 'asset') this.error('Missing management entry');
        const account = Object.values(bundle).find(chunk => chunk.type === 'chunk' && chunk.name === 'account' && chunk.isEntry);
        if (!account) this.error('Missing showcase account entry');
        for (const route of managementPages) {
          this.emitFile({ type: 'asset', fileName: route.slice(1) + '/index.html', source: page.source });
        }
        // A legacy Nginx SPA fallback may send the public home for an
        // extensionless URL. Only known pages can opt into the web client.
        const fallback = `<script>
    const route = location.pathname.replace(/\\/$/, '');
    if (${JSON.stringify(managementPages)}.includes(route)) {
      location.replace(route + '/index.html' + location.search + location.hash);
    }
  </script>`;
        page.source = readFileSync('showcase/index.html', 'utf8')
          .replace('</title>', '</title>\n  ' + fallback)
          .replace('/showcase/account.ts', '/' + account.fileName);
        const files = ['styles.css', 'data.js', 'app.js',
          ...readdirSync('showcase/media').filter(name => /\.(?:webp|png|jpe?g)$/i.test(name)).map(name => 'media/' + name)];
        for (const file of files) {
          const fileName = 'showcase/' + file;
          this.emitFile({ type: 'asset', fileName, source: readFileSync(fileName) });
        }
      },
    }],
    appType: 'mpa',
    define: {
      'import.meta.env.ENABLE_PERF_LOGS': JSON.stringify(env.ENABLE_PERF_LOGS || process.env.ENABLE_PERF_LOGS || ''),
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-router-dom', 'motion/react'],
      exclude: ['framer-motion'],
    },
    build: {
      rollupOptions: {
        input: { index: path.resolve('index.html'), account: path.resolve('showcase/account.ts') },
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) {
              if (id.includes('/src/scripts/') || id.includes('\\src\\scripts\\')) {
                const fileName = path.basename(id);
                if (fileName === 'BaseUtil.ts') return 'game-engine';
                const prefix = fileName.slice(0, 3);
                if (/^\d{3}$/.test(prefix)) return `card-scripts-${prefix}`;
                return 'card-scripts-misc';
              }
              if (id.includes('/src/services/') || id.includes('\\src\\services\\')) return undefined;
              return undefined;
            }

            if (id.includes('react') || id.includes('react-dom') || id.includes('react-router-dom')) {
              return 'vendor-react';
            }
            if (id.includes('motion')) return 'vendor-motion';
            if (id.includes('lucide-react')) return 'vendor-icons';
            return 'vendor';
          },
        },
      },
    },
    server: {
      allowedHosts: ['hsyoung.icu', 'www.hsyoung.icu', 'frp-all.com'],
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
      hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
    },
  };
});
