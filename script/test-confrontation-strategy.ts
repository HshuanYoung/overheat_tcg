import assert from 'node:assert/strict';
import {
  type PendingConfrontationStrategy,
  resolveConfrontationStrategy,
  shouldAutoPassConfrontation
} from '../src/lib/confrontationStrategy';

const restored = (player: Parameters<typeof resolveConfrontationStrategy>[0]) =>
  resolveConfrontationStrategy(player, null, 'g1', 'p1', 100);

// A reload starts with no player. The first complete snapshot must decide that same render.
assert.equal(shouldAutoPassConfrontation(restored(null), false), false, 'no decision during loading');
for (const [strategy, canConfront, shouldPass] of [
  ['ON',   false, false],
  ['ON',   true,  false],
  ['AUTO', false, true],
  ['AUTO', true,  false],
  ['OFF',  false, true],
  ['OFF',  true,  true]
] as const) {
  const first = restored({ confrontationStrategy: strategy });
  assert.equal(first, strategy);
  assert.equal(shouldAutoPassConfrontation(first, canConfront), shouldPass, `${strategy}, canConfront=${canConfront}`);
}
assert.equal(restored({}), 'AUTO', 'legacy player snapshots default to AUTO');

const pending: PendingConfrontationStrategy = { gameId: 'g1', playerId: 'p1', strategy: 'ON', expiresAt: 2100 };
const off = { confrontationStrategy: 'OFF' } as const;
const on = { confrontationStrategy: 'ON' } as const;
assert.equal(resolveConfrontationStrategy(off, pending, 'g1', 'p1', 2099), 'ON', 'ignore stale OFF echo');
assert.equal(resolveConfrontationStrategy(off, pending, 'g1', 'p1', 2100), 'OFF', 'unconfirmed choice expires');
assert.equal(resolveConfrontationStrategy(on, pending, 'g1', 'p1', 2101), 'ON', 'confirmed ON persists');
assert.equal(resolveConfrontationStrategy(off, pending, 'g2', 'p1', 200), 'OFF', 'another game');
assert.equal(resolveConfrontationStrategy(off, pending, 'g1', 'p2', 200), 'OFF', 'another player');

const latest = { ...pending, strategy: 'AUTO', expiresAt: 2300 } as const;
assert.equal(resolveConfrontationStrategy(on, latest, 'g1', 'p1', 2101), 'AUTO', 'prior ON echo after a second click');
assert.equal(resolveConfrontationStrategy(on, latest, 'g1', 'p1', 2300), 'ON', 'latest snapshot after timeout');
assert.equal(resolveConfrontationStrategy(on, { ...latest, strategy: 'OFF' }, 'g1', 'p1', 2101), 'OFF', 'immediate OFF');

console.log('Confrontation strategy checks passed.');
