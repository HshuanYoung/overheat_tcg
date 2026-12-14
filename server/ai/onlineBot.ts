import type { GameState } from '../../src/types/game';
import { ServerGameService } from '../ServerGameService';
import type { ModelStore } from './modelStore';
import { playFairBot } from './webPolicy';

type Reader = Pick<ModelStore, 'model'>;
const baseline: Reader = { model: () => null };

// A slow cold read may warm the cache, but it should not add a second round
// of neural scoring to this decision. A synchronous read cannot be interrupted.
export function onlineReader(store: Reader, now = () => performance.now()): Reader {
  return {
    model(id) {
      const start = now();
      try {
        const model = store.model(id);
        return now() - start <= 100 ? model : null;
      } catch { return null; }
    },
  };
}

// A callback can save an intermediate frame. Never roll back or repeat a
// move after handing a frame to the transport, including on connection loss.
export async function runOnlineBot(state: GameState, reader: Reader, update: (next: GameState) => Promise<void>) {
  const before = JSON.stringify(state);
  let sent = false;
  const notify = async (next: GameState) => { sent = true; await update(next); };
  const reset = () => {
    for (const key of Object.keys(state)) delete (state as any)[key];
    Object.assign(state, JSON.parse(before));
    ServerGameService.hydrateGameState(state);
  };
  try {
    await playFairBot(state, reader, notify);
  } catch (err) {
    if (sent) throw err;
    reset();
    try {
      await playFairBot(state, baseline, notify);
    } catch (retryError) {
      if (sent) throw retryError;
      reset();
      state.logs.push('[人机] 无法处理当前局面，公平基础策略重试失败。');
      await ServerGameService.surrender(state, 'BOT_PLAYER');
    }
  }
}
