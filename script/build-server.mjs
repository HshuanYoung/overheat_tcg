import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'fs';
import path from 'path';

const generatedDir = path.join('server', 'generated');
const commit = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
  encoding: 'utf8', windowsHide: true
}).stdout?.trim();
const manifestPath = path.join(generatedDir, 'card_manifest.ts');
const scriptsDir = path.join('src', 'scripts');
const cardFiles = fs.readdirSync(scriptsDir)
  .filter(file => file.endsWith('.ts'))
  .sort();

fs.mkdirSync(generatedDir, { recursive: true });
const placeholder = 'export const bundledCardModules: any[] = [];\n';

try {
  fs.writeFileSync(
    manifestPath,
    `${cardFiles.map((file, index) => `import * as cardModule${index} from '../../src/scripts/${file}';`).join('\n')}\n\nexport const bundledCardModules = [${cardFiles.map((_, index) => `cardModule${index}`).join(', ')}];\n`
  );

  await build({
    entryPoints: ['server/index.ts'],
    outfile: 'build/server/index.js',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node22'],
    define: {
      __OVERHEAT_COMMIT__: JSON.stringify(/^[a-f0-9]{40}$/.test(commit || '') ? commit : 'unknown'),
    },
    sourcemap: false,
    minify: false,
    packages: 'external',
    logLevel: 'info',
  });
} finally {
  fs.writeFileSync(manifestPath, placeholder);
}
