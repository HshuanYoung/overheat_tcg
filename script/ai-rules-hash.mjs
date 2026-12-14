import { rulesHash, rulesSources } from '../server/ai/rulesHash.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
if (process.argv[2] === '--modules') {
  const input = readFileSync(process.argv[3], 'utf8');
  const compiled = [...input.matchAll(/^Modules\["([^"]+)"\]=\{\}$/gm)].map(match => match[1]);
  if (!compiled.includes('native/full/driver')) throw Error('Missing native rule module list');
  const files = new Set(rulesSources(root));
  for (const name of compiled) {
    if (name !== 'native/full/probe' && !files.has(name + '.ts')) {
      throw Error('Missing native rule dependency in server/ai/rulesHash.mjs: ' + name);
    }
  }
}
console.log(rulesHash(root));
