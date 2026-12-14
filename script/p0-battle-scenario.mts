import type { Card, EffectQuery, GameState, SandboxFile, SandboxPlayerSetup } from '../src/types/game.ts';

type Seat = 0 | 1;
export interface BattleStep {
  name: string;
  actor: Seat;
  action: 'SET_CONFRONTATION_STRATEGY' | 'PLAY_CARD' | 'SUBMIT_QUERY_CHOICE' | 'PASS_CONFRONTATION';
  payload: (actorView: GameState) => Record<string, unknown>;
  expect: (view: GameState) => boolean;
}

const AMBUSH = '203000096';
const CHIMERA = '103000334';
const EAGLE = '103090329';
const BREATH = '201000132';
const card = (cardRef: string) => ({ cardRef });

// 44 cards plus a fixed top of 2 or 4 cards. Each side starts with 50 cards
// across all zones. The top cards have no triggers when used for payment.
const base = [
  '103000080', '103000081', '103000083', '103000137', '103000138', '103000189',
  '103000274', '103000333', '103000420', '103090074', '103090253'
];
function side(host: boolean): SandboxPlayerSetup {
  return {
    deck: [...Array(4).fill(base).flat(), ...Array(host ? 2 : 4).fill('103090076')].map(card),
    hand: (host ? [AMBUSH, CHIMERA] : [BREATH]).map(card),
    grave: host ? [card(CHIMERA), card(EAGLE)] : [],
    unitZone: [host ? null : card(EAGLE), null, null, null, null, null],
    itemZone: [], exile: [], erosionFront: Array(10).fill(null), erosionBack: Array(10).fill(null)
  };
}

/** POST { sandbox: createFixture() } to /api/games/sandbox/room. */
export function createFixture(): SandboxFile {
  return {
    version: 1, name: 'P0 双人对抗', currentTurn: 'player', phase: 'MAIN',
    turnCount: 4, turnTimerLimit: 600, players: { player: side(true), opponent: side(false) }
  };
}

function instance(cards: (Card | null)[], id: string) {
  const matches = cards.filter(c => c?.id === id);
  if (matches.length !== 1 || !matches[0]?.gamecardId) throw new Error(`Expected one visible ${id} in its starting zone`);
  return matches[0].gamecardId;
}

function contains(cards: (Card | null)[], id: string) {
  return cards.some(c => c?.gamecardId === id);
}

/** Build once per room. Use the acting seat's latest private view for payload.
 * Check both fresh views after each action. A non-actor sees only "waiting"
 * and cannot distinguish consecutive private choices by the same player. */
export function createSteps(hostView: GameState, guestView: GameState, exileTarget = false): BattleStep[] {
  const [host, guest] = hostView.playerIds;
  if (hostView.gameId !== guestView.gameId || hostView.status !== 'ACTIVE' || guestView.status !== 'ACTIVE' ||
      guestView.playerIds[0] !== host || guestView.playerIds[1] !== guest || guest === 'SANDBOX_GUEST') {
    throw new Error('Expected both initial views of the same active sandbox');
  }
  const p = hostView.players[host];
  const q = guestView.players[guest];
  const ambush = instance(p.hand, AMBUSH);
  const target = instance(p.grave, CHIMERA);
  const cost = instance(p.hand, CHIMERA);
  const eagle = instance(p.grave, EAGLE);
  const response = instance(q.hand, BREATH);
  const defender = instance(q.unitZone, EAGLE);
  const seats = [host, guest];
  const prompt = (actor: Seat, key: string) => (view: GameState) => {
    const query = view.pendingQuery;
    return query?.playerUid === seats[actor] && (query.id === 'waiting' || query.callbackKey === key);
  };
  const on = (actor: Seat): BattleStep => ({
    name: actor === 0 ? 'host-on' : 'guest-on', actor, action: 'SET_CONFRONTATION_STRATEGY',
    payload: () => ({ strategy: 'ON' }),
    expect: view => view.players[seats[actor]].confrontationStrategy === 'ON'
  });
  const play = (actor: Seat, cardId: string, key: string): BattleStep => ({
    name: actor === 0 ? 'play-ambush' : 'counter-breath', actor, action: 'PLAY_CARD',
    payload: () => ({ cardId, paymentSelection: {} }),
    expect: prompt(actor, key)
  });
  const choose = (
    actor: Seat, name: string, key: string, select: (query: EffectQuery) => string[], expect: BattleStep['expect']
  ): BattleStep => ({
    actor, name, action: 'SUBMIT_QUERY_CHOICE', expect,
    payload: view => {
      const query = view.pendingQuery;
      if (!query || query.playerUid !== seats[actor] || query.callbackKey !== key) {
        throw new Error(`${name} requires ${key} from the acting player`);
      }
      return { queryId: query.id, selections: select(query) };
    }
  });

  // Empty payment selection spends the printed ACCESS from the deck, 4 then 1.
  const pay = () => ['{}'];
  const paid = (view: GameState, byGuest: boolean) =>
    view.players[host].deck.length === 42 && view.players[host].erosionFront.filter(Boolean).length === 4 &&
    view.players[guest].deck.length === (byGuest ? 47 : 48) &&
    view.players[guest].erosionFront.filter(Boolean).length === (byGuest ? 1 : 0);
  const counter = (actor: Seat) => (view: GameState) =>
    !view.pendingQuery && view.phase === 'COUNTERING' && view.priorityPlayerId === seats[actor] &&
    view.counterStack.length === (actor === 1 ? 1 : 2) && view.counterStack[0].card?.gamecardId === ambush &&
    (actor === 1 || view.counterStack[1].card?.gamecardId === response) && paid(view, actor === 0);

  return [
    on(0), on(1),
    play(0, ambush, 'DECLARE_EFFECT_TARGETS'),
    choose(0, 'select-revival', 'DECLARE_EFFECT_TARGETS', () => [target], prompt(0, 'ACTIVATE_COST_RESOLVE')),
    choose(0, 'discard-twin', 'ACTIVATE_COST_RESOLVE', () => [cost], prompt(0, 'PLAY_CARD_PAYMENT')),
    choose(0, 'pay-ambush', 'PLAY_CARD_PAYMENT', pay, counter(1)),
    play(1, response, 'DECLARE_EFFECT_TARGET_MODE'),
    choose(1, 'select-grave', 'DECLARE_EFFECT_TARGET_MODE', query => {
      const id = query.options.find(option => option.value === 'OPPONENT_GRAVE')?.id;
      if (!id) throw new Error('Missing opponent grave mode');
      return [id];
    }, prompt(1, 'DECLARE_EFFECT_TARGETS')),
    choose(1, 'exile-twin-and-eagle', 'DECLARE_EFFECT_TARGETS', () => [exileTarget ? target : cost, eagle], prompt(1, 'PLAY_CARD_PAYMENT')),
    choose(1, 'pay-breath', 'PLAY_CARD_PAYMENT', pay, counter(0)),
    {
      name: 'pass-and-resolve', actor: 0, action: 'PASS_CONFRONTATION', payload: () => ({}),
      expect: view => {
        const a = view.players[host], b = view.players[guest];
        return view.gameStatus === 1 && view.phase === 'MAIN' && !view.pendingQuery && !view.isResolvingStack &&
          !view.currentProcessingItem && !view.counterStack.length && !a.playZone.length && !b.playZone.length &&
          paid(view, true) && contains(b.unitZone, defender) &&
          (exileTarget ? contains(a.grave, cost) && !a.unitZone.some(Boolean) : contains(a.unitZone, target)) &&
          contains(a.exile, exileTarget ? target : cost) && contains(a.exile, eagle) && contains(a.grave, ambush) && contains(b.grave, response);
      }
    }
  ];
}
