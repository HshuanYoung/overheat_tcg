import { Card, GAME_TIMEOUTS, GameState, PlayerState, SandboxCardSetup, SandboxFile, SandboxPlayerKey, SandboxPlayerSetup } from '../../src/types/game';
import { SERVER_CARD_LIBRARY } from '../card_loader';
import { emptyCinema } from '../../src/lib/duelCinema';

function resolveSandboxCard(ref: string) {
    const card = SERVER_CARD_LIBRARY[ref] || SERVER_CARD_LIBRARY[String(ref).split(':')[0]];
    if (!card) throw new Error(`未找到卡牌：${ref}`);
    return card;
}

function createSandboxRuntimeCard(setup: SandboxCardSetup, location: Card['cardlocation'], index: number, ownerKey: SandboxPlayerKey): Card {
    const source = resolveSandboxCard(setup.cardRef);
    const uniqueSeed = `${ownerKey}_${location}_${index}_${Math.random().toString(36).slice(2, 8)}`;
    const isFaceDown = location === 'DECK' || location === 'EROSION_BACK';
    const displayState = setup.displayState || (isFaceDown ? 'BACK_UPRIGHT' : 'FRONT_UPRIGHT');
    return {
        ...source,
        baseColorReq: source.baseColorReq ?? { ...(source.colorReq || {}) },
        basePower: source.basePower ?? source.power,
        baseDamage: source.baseDamage ?? source.damage,
        baseIsrush: source.baseIsrush ?? source.isrush,
        baseAnnihilation: source.baseAnnihilation ?? source.isAnnihilation,
        baseShenyi: source.baseShenyi ?? source.isShenyi,
        baseHeroic: source.baseHeroic ?? source.isHeroic,
        baseCanAttack: source.baseCanAttack ?? source.canAttack ?? true,
        baseGodMark: source.baseGodMark ?? source.godMark,
        baseAcValue: source.baseAcValue ?? source.acValue,
        baseCanActivateEffect: source.baseCanActivateEffect ?? source.canActivateEffect ?? true,
        gamecardId: uniqueSeed,
        runtimeFingerprint: `SBX_${uniqueSeed}_${Date.now()}`,
        cardlocation: location,
        displayState,
        isExhausted: !!setup.isExhausted || displayState === 'FRONT_HORIZONTAL',
        hasAttackedThisTurn: false,
        usedShenyiThisTurn: false,
        canAttack: source.canAttack ?? true,
        canActivateEffect: source.canActivateEffect ?? true
    };
}

function sandboxCardsToZone(cards: SandboxCardSetup[], location: Card['cardlocation'], ownerKey: SandboxPlayerKey) {
    return cards.map((card, index) => createSandboxRuntimeCard(card, location, index, ownerKey));
}

function sandboxSlotsToZone(cards: Array<SandboxCardSetup | null>, location: Card['cardlocation'], ownerKey: SandboxPlayerKey, length: number) {
    return Array.from({ length }, (_, index) => {
        const card = cards[index];
        return card ? createSandboxRuntimeCard(card, location, index, ownerKey) : null;
    });
}

function createSandboxPlayerState(uid: string, setup: SandboxPlayerSetup, ownerKey: SandboxPlayerKey, isFirst: boolean, isTurn: boolean, turnTimerLimit?: number): PlayerState {
    return {
        uid,
        displayName: setup.displayName || (ownerKey === 'player' ? '玩家' : '对手'),
        deck: sandboxCardsToZone(setup.deck, 'DECK', ownerKey),
        hand: sandboxCardsToZone(setup.hand, 'HAND', ownerKey),
        grave: sandboxCardsToZone(setup.grave, 'GRAVE', ownerKey),
        exile: sandboxCardsToZone(setup.exile, 'EXILE', ownerKey),
        itemZone: sandboxCardsToZone(setup.itemZone, 'ITEM', ownerKey),
        erosionFront: sandboxSlotsToZone(setup.erosionFront, 'EROSION_FRONT', ownerKey, 10),
        erosionBack: sandboxSlotsToZone(setup.erosionBack, 'EROSION_BACK', ownerKey, 10),
        unitZone: sandboxSlotsToZone(setup.unitZone, 'UNIT', ownerKey, 6),
        playZone: [],
        isTurn,
        isFirst,
        mulliganDone: true,
        hasExhaustedThisTurn: [],
        isGoddessMode: false,
        isHandPublic: 0,
        timeRemaining: turnTimerLimit ? turnTimerLimit * 1000 : GAME_TIMEOUTS.MAIN_PHASE_TOTAL,
        confrontationStrategy: 'AUTO'
    };
}

export function createSandboxGameState(options: {
    sandbox: SandboxFile;
    gameId: string;
    playerUid: string;
    playerName: string;
    opponentUid: string;
    opponentName: string;
    roomCode?: string;
    hostUid?: string;
    participantNames?: Record<string, string>;
    botDifficulty?: 'simple' | 'hard';
    botDeckProfileId?: string;
    publishedVersion?: string | null;
}): GameState {
    const aiModelId = options.opponentUid === 'BOT_PLAYER' && options.botDifficulty === 'hard' ? options.publishedVersion || undefined : undefined;
    const firstKey = options.sandbox.currentTurn;
    const playerIds: [string, string] = firstKey === 'player'
        ? [options.playerUid, options.opponentUid]
        : [options.opponentUid, options.playerUid];
    const playerState = createSandboxPlayerState(
        options.playerUid,
        { ...options.sandbox.players.player, displayName: options.sandbox.players.player.displayName || options.playerName },
        'player',
        playerIds[0] === options.playerUid,
        options.sandbox.currentTurn === 'player',
        options.sandbox.turnTimerLimit
    );
    const opponentState = createSandboxPlayerState(
        options.opponentUid,
        { ...options.sandbox.players.opponent, displayName: options.sandbox.players.opponent.displayName || options.opponentName },
        'opponent',
        playerIds[0] === options.opponentUid,
        options.sandbox.currentTurn === 'opponent',
        options.sandbox.turnTimerLimit
    );
    if (aiModelId) opponentState.confrontationStrategy = 'ON';
    opponentState.botDifficulty = options.opponentUid === 'BOT_PLAYER' ? options.botDifficulty : undefined;
    opponentState.botDeckProfileId = options.opponentUid === 'BOT_PLAYER' ? options.botDeckProfileId : undefined;

    return {
        gameId: options.gameId,
        phase: options.sandbox.phase,
        currentTurnPlayer: playerIds[0] === (options.sandbox.currentTurn === 'player' ? options.playerUid : options.opponentUid) ? 0 : 1,
        turnCount: options.sandbox.turnCount,
        isCountering: 0,
        counterStack: [],
        cinema: emptyCinema(),
        passCount: 0,
        playerIds,
        gameStatus: 1,
        logs: ['沙盒对局开始。'],
        mode: 'sandbox',
        status: 'ACTIVE',
        roomCode: options.roomCode,
        participantIds: options.hostUid ? [options.hostUid] : undefined,
        spectatorIds: [],
        hostUid: options.hostUid,
        participantNames: options.participantNames,
        players: {
            [options.playerUid]: playerState,
            [options.opponentUid]: opponentState
        },
        aiModelId,
        botDifficulty: options.botDifficulty,
        botDeckProfiles: options.botDeckProfileId ? { BOT_PLAYER: options.botDeckProfileId } : undefined,
        phaseTimerStart: Date.now(),
        turnTimerLimit: options.sandbox.turnTimerLimit,
        triggeredEffectsQueue: [],
        pendingResolutions: [],
        effectUsage: {}
    };
}
