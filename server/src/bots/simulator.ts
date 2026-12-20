import {
  applyMove,
  CARD_COLORS,
  CardColor,
  createGame,
  GameMode,
  GameState,
  getPlayableCards,
  HouseRules,
  Move,
} from '../engine';

const TOTAL_DECK_CARDS = 108;

/**
 * Picks a deterministic legal move for the active bot player.
 */
export function chooseBotMove(state: GameState): Move {
  const current = state.players[state.currentPlayerIndex]!;

  // If the player just drew a playable card, play it immediately
  if (state.drawnPlayableCardId !== null) {
    const drawnCard = current.hand.find((c) => c.id === state.drawnPlayableCardId)!;
    if (drawnCard.color === 'WILD') {
      return {
        type: 'PLAY_CARD',
        playerId: current.id,
        cardId: drawnCard.id,
        chosenColor: pickBestColor(current.hand, state.rngState),
      };
    }
    return { type: 'PLAY_CARD', playerId: current.id, cardId: drawnCard.id };
  }

  const playable = getPlayableCards(state, current.id);
  if (playable.length === 0) {
    return { type: 'DRAW_CARD', playerId: current.id };
  }

  // Pick a playable card deterministically using rngState
  const chosen = playable[state.rngState % playable.length]!;
  if (chosen.color === 'WILD') {
    return {
      type: 'PLAY_CARD',
      playerId: current.id,
      cardId: chosen.id,
      chosenColor: pickBestColor(current.hand, state.rngState),
    };
  }
  return { type: 'PLAY_CARD', playerId: current.id, cardId: chosen.id };
}

function pickBestColor(hand: readonly { color: string }[], rngState: number): CardColor {
  const counts: Record<CardColor, number> = { RED: 0, BLUE: 0, GREEN: 0, YELLOW: 0 };
  for (const card of hand) {
    if (card.color === 'RED' || card.color === 'BLUE' || card.color === 'GREEN' || card.color === 'YELLOW') {
      counts[card.color]++;
    }
  }
  let best: CardColor = CARD_COLORS[rngState % CARD_COLORS.length]!;
  let bestCount = -1;
  for (const color of CARD_COLORS) {
    if (counts[color] > bestCount) {
      bestCount = counts[color];
      best = color;
    }
  }
  return best;
}

/**
 * Asserts the core card-conservation invariant:
 * Every single one of the 108 unique cards exists in exactly ONE place
 * (one player's hand, drawPile, or discardPile).
 */
export function assertDeckInvariant(state: GameState, checkUniqueIds = false): void {
  let total = state.drawPile.length + state.discardPile.length;
  for (const p of state.players) {
    total += p.hand.length;
  }
  if (total !== TOTAL_DECK_CARDS) {
    throw new Error(`Card count invariant violated! Expected ${TOTAL_DECK_CARDS}, got ${total}`);
  }

  if (checkUniqueIds) {
    const seen = new Set<string>();
    for (const p of state.players) {
      for (const c of p.hand) seen.add(c.id);
    }
    for (const c of state.drawPile) seen.add(c.id);
    for (const c of state.discardPile) seen.add(c.id);
    if (seen.size !== TOTAL_DECK_CARDS) {
      throw new Error(`Duplicate or lost card ID detected! Unique IDs: ${seen.size}`);
    }
  }
}

export interface SimulationResult {
  readonly gamesRun: number;
  readonly finishedGames: number;
  readonly totalTurns: number;
  readonly elapsedMs: number;
}

export function runBotSimulation(gameCount: number, maxTurnsPerGame = 2000): SimulationResult {
  const start = Date.now();
  let finishedGames = 0;
  let totalTurns = 0;

  for (let i = 0; i < gameCount; i++) {
    const seed = i + 1;
    // Rotate across 2, 3, 4 players, Classic & Team 2v2, and house rule variations
    const mode: GameMode = i % 4 === 0 ? 'TEAM_2V2' : 'CLASSIC';
    const playerCount = mode === 'TEAM_2V2' ? 4 : (i % 3) + 2; // 2, 3, or 4
    const houseRules: Partial<HouseRules> = {
      stackDraw2: i % 2 === 0,
      strictWildDraw4: i % 3 === 0,
    };

    const players = Array.from({ length: playerCount }, (_, seat) => ({
      id: `bot_${seat}`,
      name: `Bot ${seat}`,
    }));

    let state = createGame({ players, seed, mode, houseRules });
    let steps = 0;

    while (state.status === 'PLAYING' && steps < maxTurnsPerGame) {
      const move = chooseBotMove(state);
      const res = applyMove(state, move);
      if (!res.ok) {
        throw new Error(
          `Bot produced invalid move in seed=${seed}, step=${steps}: ${res.error} (${res.message})`,
        );
      }
      state = res.state;
      steps++;

      // Fast count check every move; full unique-ID check at game end
      assertDeckInvariant(state, false);

      // Exercise Last Card call / catch randomly when a bot hits 1 card
      if (state.status === 'PLAYING') {
        const vulnerable = state.players.find((p) => p.hand.length === 1 && !p.calledLastCard);
        if (vulnerable) {
          const action: Move =
            state.rngState % 2 === 0
              ? { type: 'CALL_LAST_CARD', playerId: vulnerable.id }
              : {
                  type: 'CATCH_LAST_CARD',
                  playerId: state.players.find((p) => p.id !== vulnerable.id)!.id,
                  targetPlayerId: vulnerable.id,
                };
          const lcRes = applyMove(state, action);
          if (!lcRes.ok) {
            throw new Error(`Last Card action failed in seed=${seed}: ${lcRes.error}`);
          }
          state = lcRes.state;
          assertDeckInvariant(state, false);
        }
      }
    }

    assertDeckInvariant(state, true);
    if (state.status === 'FINISHED') {
      finishedGames++;
    }
    totalTurns += state.turnCount;
  }

  return {
    gamesRun: gameCount,
    finishedGames,
    totalTurns,
    elapsedMs: Date.now() - start,
  };
}

if (require.main === module) {
  const count = Number(process.argv[2] ?? 100_000);
  console.log(`Running ${count.toLocaleString()} bot-vs-bot FLIP games...`);
  const summary = runBotSimulation(count);
  console.log(
    `Done! ${summary.gamesRun.toLocaleString()} games simulated (${summary.finishedGames.toLocaleString()} finished), ` +
      `${summary.totalTurns.toLocaleString()} total turns in ${(summary.elapsedMs / 1000).toFixed(2)}s — 0 errors, 0 lost/duplicated cards.`,
  );
}

