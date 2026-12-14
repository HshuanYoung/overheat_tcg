// From the repository root after building the native rules:
// node --import tsx script/tutorial-presets.mts --write
// Omit --write to check that the bundled chapters match the current rules.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { initServerCardLibrary } from '../server/card_loader';
import type { SandboxPlayerSetup } from '../src/types/game';

const { values } = parseArgs({ options: { pack: { type: 'string' }, write: { type: 'boolean' } } });
const header = 'build/p1-godot/build-win64/core/full/pack_version.hpp';
const packVersion = values.pack ?? readFileSync(header, 'utf8').match(/"([0-9a-f]{64})"/)?.[1];
assert(packVersion && /^[0-9a-f]{64}$/.test(packVersion), 'Expected --pack <native rules SHA-256>');
const output = 'client/godot/tutorial_presets.json';

await initServerCardLibrary();
const survivor = '103100132:C', courier = '103090076:C', eagle = '103090329:C';
const caster = '102060191:U', guard = '101130233:C', soldier = '102050240:C';
const master = '102050356:C', part = '105110348:C', strike = '202000054:U';
const pile = [courier, guard, master, eagle];
const card = (cardRef: string) => ({ cardRef });
function side(fields: Partial<SandboxPlayerSetup> = {}): SandboxPlayerSetup {
  return {
    deck: pile.map(card), hand: [], unitZone: [], itemZone: [], grave: [],
    exile: [], erosionFront: [], erosionBack: [], ...fields
  };
}

// Each chapter begins at a real decision point. The sandbox constructor only
// runs at build time. The client resumes an ordinary A/B local rules session.
function chapter(id: number, player: SandboxPlayerSetup, opponent = side()) {
  const game = createSandboxGameState({
    sandbox: { version: 1, currentTurn: 'player', turnCount: 3, phase: id === 6 ? 'EROSION' : 'MAIN',
      players: { player, opponent } },
    gameId: 'tutorial_' + id, playerUid: 'A', playerName: '我方', opponentUid: 'B', opponentName: '对手'
  });
  game.logs = [];
  game.phaseTimerStart = 0;
  // Replace the live server's random identities and timestamps with stable
  // per-copy identities. Rebuilding with the same cards must be reproducible.
  for (const p of Object.values(game.players)) {
    p.confrontationStrategy = 'ON';
    for (const zone of [p.deck, p.hand, p.unitZone, p.erosionFront, p.erosionBack]) {
      zone.forEach((entry, index) => {
        if (!entry) return;
        entry.gamecardId = [game.gameId, p.uid, entry.cardlocation, index].join('_');
        entry.runtimeFingerprint = entry.gamecardId;
      });
    }
  }
  return { packVersion, game, auto: true, rng: id, version: 1, practice: '', ids: {}, nextId: 0,
    events: [], revision: 1, payment: null, menu: '', attempts: {}, turn: game.turnCount };
}

const chapters = {
  1: chapter(1, side({ hand: [card(survivor)], unitZone: [card(eagle)] })),
  2: chapter(2, side({ hand: [card(courier)], unitZone: [card(eagle)] })),
  3: chapter(3, side({ unitZone: [card(caster), card(courier)] })),
  // Our playable story keeps the free timing window open. The bot has
  // only yellow and cannot use either of the top two red cards.
  4: chapter(4, side({ unitZone: [card(soldier), card(master)], hand: [card(strike)] }),
    side({ unitZone: [{ ...card(part), isExhausted: true, displayState: 'FRONT_HORIZONTAL' }],
      deck: [courier, guard, strike, strike].map(card) })),
  5: chapter(5, side({ unitZone: [card(guard), card(soldier)] }),
    side({ erosionBack: [...pile, ...pile, part].map(card) })),
  6: chapter(6, side({ erosionFront: [card(courier), card(eagle)] })),
  7: chapter(7, side({ unitZone: [card(courier)] }), side({ deck: [card(guard)] }))
};

const serialized = JSON.stringify(chapters) + '\n';
if (values.write) writeFileSync(output, serialized);
else assert(readFileSync(output, 'utf8').trim() === serialized.trim(),
  'Stale tutorial presets. Regenerate with node --import tsx script/tutorial-presets.mts --write');
console.log(values.write ? 'Wrote' : 'Verified', output, 'for native rules', packVersion);
