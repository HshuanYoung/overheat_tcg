// The site owns the compatibility hash for the game rules and inference code.
// Training tools live in a separate repository and can change independently.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function rulesSources(root = process.cwd()) {
  const sources = [
    'native/full/driver.ts', 'native/full/compile.mjs', 'native/full/session.cpp',
    'native/full/public_clone.inc', 'native/include/overheat/full.hpp',
    'native/src/printings.hpp', 'server/client_card_index.ts',
    'server/ai/localPolicy.ts', 'server/ai/webPolicy.ts', 'server/ServerGameService.ts',
    'server/card_loader.ts', 'server/stackSource.ts', 'src/types/game.ts',
    // Keep unrelated browser components out of the compatibility contract.
    // The offline build compares this list with its actual generated modules.
    ...['battleLog', 'cardAdjustments', 'cardState', 'duelCinema', 'effectiveColors',
      'highAlchemy', 'ohr', 'playerOngoingEffects', 'utils', 'wealth'].map(name => 'src/lib/' + name + '.ts'),
  ];
  for (const dir of ['src/scripts', 'src/services', 'native/full']) {
    for (const name of readdirSync(join(root, dir))) {
      if (name.endsWith(dir === 'native/full' ? '.lua' : '.ts')) sources.push(dir + '/' + name);
    }
  }
  return sources.sort();
}

export function rulesHash(root = process.cwd()) {
  const hash = createHash('sha256');
  for (const file of rulesSources(root)) {
    hash.update(file + '\0').update(readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n')).update('\0');
  }
  return hash.digest('hex');
}
