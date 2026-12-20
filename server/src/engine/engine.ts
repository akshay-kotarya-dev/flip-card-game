import { getCardPoints, shuffleDeck } from './deck';
import { canPlayCard, validateMove } from './rules';
import {
  Card,
  CardColor,
  GameEvent,
  GameState,
  Move,
  MoveResult,
  PlayDirection,
  PlayerState,
} from './types';

function getNextIndex(
  currentIndex: number,
  direction: PlayDirection,
  playerCount: number,
  steps = 1,
): number {
  return (((currentIndex + direction * steps) % playerCount) + playerCount) % playerCount;
}

interface DrawResult {
  readonly drawn: Card[];
  readonly drawPile: Card[];
  readonly discardPile: Card[];
  readonly rngState: number;
  readonly reshuffledCount: number | null;
}

/**
 * Pure helper that draws up to `count` cards from `drawPile`.
 * If `drawPile` runs empty, automatically reshuffles all cards below the top
 * discard card back into `drawPile` using our deterministic Mulberry32 PRNG.
 */
function drawCards(
  drawPileInput: readonly Card[],
  discardPileInput: readonly Card[],
  rngStateInput: number,
  count: number,
): DrawResult {
  let drawPile = [...drawPileInput];
  let discardPile = [...discardPileInput];
  let rngState = rngStateInput;
  let reshuffledCount: number | null = null;
  const drawn: Card[] = [];

  for (let i = 0; i < count; i++) {
    if (drawPile.length === 0) {
      // Need at least 2 cards in discardPile to reshuffle (keep top card on table)
      if (discardPile.length <= 1) {
        break;
      }
      const topCard = discardPile[discardPile.length - 1]!;
      const recyclable = discardPile.slice(0, -1);
      const shuffled = shuffleDeck(recyclable, rngState);
      drawPile = shuffled.cards;
      discardPile = [topCard];
      rngState = shuffled.rngState;
      reshuffledCount = (reshuffledCount ?? 0) + shuffled.cards.length;
    }

    const nextCard = drawPile.shift();
    if (nextCard) {
      drawn.push(nextCard);
    }
  }

  return { drawn, drawPile, discardPile, rngState, reshuffledCount };
}

function computeRoundScores(players: readonly PlayerState[]): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const player of players) {
    scores[player.id] = player.hand.reduce((sum, card) => sum + getCardPoints(card), 0);
  }
  return scores;
}

/**
 * Pure state machine for FLIP:
 *   (current GameState, Move) -> MoveResult ({ ok: true, state, events } | { ok: false, error, message })
 *
 * Never mutates the input `state`.
 */
export function applyMove(state: GameState, move: Move): MoveResult {
  const validation = validateMove(state, move);
  if (!validation.ok) {
    return validation;
  }

  const events: GameEvent[] = [];

  // 1. CALL_LAST_CARD (does not advance turn)
  if (move.type === 'CALL_LAST_CARD') {
    const players = state.players.map((p) =>
      p.id === move.playerId ? { ...p, calledLastCard: true } : p,
    );
    events.push({ type: 'LAST_CARD_CALLED', playerId: move.playerId });
    return { ok: true, state: { ...state, players }, events };
  }

  // 2. CATCH_LAST_CARD (target draws 2 penalty cards; does not advance turn)
  if (move.type === 'CATCH_LAST_CARD') {
    const drawRes = drawCards(state.drawPile, state.discardPile, state.rngState, 2);
    if (drawRes.reshuffledCount !== null) {
      events.push({ type: 'DECK_RESHUFFLED', cardCount: drawRes.reshuffledCount });
    }
    const players = state.players.map((p) =>
      p.id === move.targetPlayerId
        ? { ...p, hand: [...p.hand, ...drawRes.drawn], calledLastCard: false }
        : p,
    );
    events.push({
      type: 'LAST_CARD_CAUGHT',
      catcherId: move.playerId,
      targetPlayerId: move.targetPlayerId,
    });
    if (drawRes.drawn.length > 0) {
      events.push({
        type: 'CARDS_DRAWN',
        playerId: move.targetPlayerId,
        count: drawRes.drawn.length,
        reason: 'CATCH_PENALTY',
      });
    }
    return {
      ok: true,
      state: {
        ...state,
        players,
        drawPile: drawRes.drawPile,
        discardPile: drawRes.discardPile,
        rngState: drawRes.rngState,
      },
      events,
    };
  }

  // 3. PASS_TURN (after drawing a playable card and choosing not to play it)
  if (move.type === 'PASS_TURN') {
    events.push({ type: 'TURN_PASSED', playerId: move.playerId });
    const nextIdx = getNextIndex(state.currentPlayerIndex, state.direction, state.players.length);
    return {
      ok: true,
      state: {
        ...state,
        currentPlayerIndex: nextIdx,
        drawnPlayableCardId: null,
        turnCount: state.turnCount + 1,
      },
      events,
    };
  }

  // 4. DRAW_CARD
  if (move.type === 'DRAW_CARD') {
    const currentIdx = state.currentPlayerIndex;
    const currentPlayer = state.players[currentIdx]!;

    // Case A: Resolving a stacked Draw 2 penalty
    if (state.pendingDrawCount > 0) {
      const drawRes = drawCards(
        state.drawPile,
        state.discardPile,
        state.rngState,
        state.pendingDrawCount,
      );
      if (drawRes.reshuffledCount !== null) {
        events.push({ type: 'DECK_RESHUFFLED', cardCount: drawRes.reshuffledCount });
      }
      const players = state.players.map((p, idx) =>
        idx === currentIdx
          ? { ...p, hand: [...p.hand, ...drawRes.drawn], calledLastCard: false }
          : p,
      );
      events.push({
        type: 'CARDS_DRAWN',
        playerId: currentPlayer.id,
        count: drawRes.drawn.length,
        reason: 'PENALTY',
      });
      const nextIdx = getNextIndex(currentIdx, state.direction, state.players.length);
      return {
        ok: true,
        state: {
          ...state,
          players,
          drawPile: drawRes.drawPile,
          discardPile: drawRes.discardPile,
          rngState: drawRes.rngState,
          pendingDrawCount: 0,
          drawnPlayableCardId: null,
          currentPlayerIndex: nextIdx,
          turnCount: state.turnCount + 1,
        },
        events,
      };
    }

    // Case B: Normal voluntary draw of 1 card
    const drawRes = drawCards(state.drawPile, state.discardPile, state.rngState, 1);
    if (drawRes.reshuffledCount !== null) {
      events.push({ type: 'DECK_RESHUFFLED', cardCount: drawRes.reshuffledCount });
    }

    const drawnCard = drawRes.drawn[0];
    if (!drawnCard) {
      // Deck completely exhausted (all other cards in players' hands) -> end turn gracefully
      const nextIdx = getNextIndex(currentIdx, state.direction, state.players.length);
      return {
        ok: true,
        state: {
          ...state,
          drawPile: drawRes.drawPile,
          discardPile: drawRes.discardPile,
          rngState: drawRes.rngState,
          currentPlayerIndex: nextIdx,
          turnCount: state.turnCount + 1,
        },
        events,
      };
    }

    const updatedPlayer: PlayerState = {
      ...currentPlayer,
      hand: [...currentPlayer.hand, drawnCard],
      calledLastCard: false,
    };
    const players = state.players.map((p, idx) => (idx === currentIdx ? updatedPlayer : p));
    events.push({
      type: 'CARDS_DRAWN',
      playerId: currentPlayer.id,
      count: 1,
      reason: 'VOLUNTARY',
    });

    const intermediateState: GameState = {
      ...state,
      players,
      drawPile: drawRes.drawPile,
      discardPile: drawRes.discardPile,
      rngState: drawRes.rngState,
      drawnPlayableCardId: null,
    };

    // PRD rule: If the drawn card can be played, player may play it or pass; otherwise turn ends
    const drawnIsPlayable = canPlayCard(intermediateState, updatedPlayer, drawnCard).ok;
    if (drawnIsPlayable) {
      return {
        ok: true,
        state: {
          ...intermediateState,
          drawnPlayableCardId: drawnCard.id,
        },
        events,
      };
    }

    const nextIdx = getNextIndex(currentIdx, state.direction, state.players.length);
    return {
      ok: true,
      state: {
        ...intermediateState,
        currentPlayerIndex: nextIdx,
        turnCount: state.turnCount + 1,
      },
      events,
    };
  }

  // 5. PLAY_CARD
  const currentIdx = state.currentPlayerIndex;
  const currentPlayer = state.players[currentIdx]!;
  const cardIndex = currentPlayer.hand.findIndex((c) => c.id === move.cardId);
  const playedCard = currentPlayer.hand[cardIndex]!;

  const remainingHand = [
    ...currentPlayer.hand.slice(0, cardIndex),
    ...currentPlayer.hand.slice(cardIndex + 1),
  ];
  const updatedCurrentPlayer: PlayerState = {
    ...currentPlayer,
    hand: remainingHand,
    // Reset calledLastCard whenever hand changes (if now 1 card, player must press LAST CARD!)
    calledLastCard: false,
  };

  let players = state.players.map((p, idx) => (idx === currentIdx ? updatedCurrentPlayer : p));
  let drawPile = [...state.drawPile];
  let discardPile = [...state.discardPile, playedCard];
  let rngState = state.rngState;
  let direction: PlayDirection = state.direction;
  let pendingDrawCount = state.pendingDrawCount;

  const activeColor: CardColor =
    playedCard.color === 'WILD' ? move.chosenColor! : playedCard.color;

  events.push({
    type: 'CARD_PLAYED',
    playerId: currentPlayer.id,
    card: playedCard,
    ...(playedCard.color === 'WILD' ? { chosenColor: activeColor } : {}),
  });

  // Check for winner immediately when player empties their hand
  if (remainingHand.length === 0) {
    const winningTeam = state.mode === 'TEAM_2V2' ? updatedCurrentPlayer.team : null;
    events.push({
      type: 'GAME_WON',
      winnerId: currentPlayer.id,
      winningTeam,
    });
    return {
      ok: true,
      state: {
        ...state,
        status: 'FINISHED',
        players,
        drawPile,
        discardPile,
        activeColor,
        pendingDrawCount: 0,
        drawnPlayableCardId: null,
        rngState,
        turnCount: state.turnCount + 1,
        winnerId: currentPlayer.id,
        winningTeam,
        roundScores: computeRoundScores(players),
      },
      events,
    };
  }

  // Apply action card effects
  const playerCount = players.length;
  let nextPlayerIndex = getNextIndex(currentIdx, direction, playerCount, 1);

  if (playedCard.value === 'SKIP') {
    const skippedPlayer = players[nextPlayerIndex]!;
    events.push({ type: 'PLAYER_SKIPPED', playerId: skippedPlayer.id });
    nextPlayerIndex = getNextIndex(currentIdx, direction, playerCount, 2);
  } else if (playedCard.value === 'REVERSE') {
    direction = (direction * -1) as PlayDirection;
    events.push({ type: 'DIRECTION_REVERSED', direction });

    if (playerCount === 2) {
      // PRD rule: With 2 players, Reverse acts like Skip
      const skippedIdx = getNextIndex(currentIdx, direction, playerCount, 1);
      events.push({ type: 'PLAYER_SKIPPED', playerId: players[skippedIdx]!.id });
      nextPlayerIndex = currentIdx;
    } else {
      nextPlayerIndex = getNextIndex(currentIdx, direction, playerCount, 1);
    }
  } else if (playedCard.value === 'DRAW_2') {
    if (state.houseRules.stackDraw2) {
      pendingDrawCount += 2;
      nextPlayerIndex = getNextIndex(currentIdx, direction, playerCount, 1);
    } else {
      const victimIdx = getNextIndex(currentIdx, direction, playerCount, 1);
      const victim = players[victimIdx]!;
      const drawRes = drawCards(drawPile, discardPile, rngState, 2);
      if (drawRes.reshuffledCount !== null) {
        events.push({ type: 'DECK_RESHUFFLED', cardCount: drawRes.reshuffledCount });
      }
      drawPile = drawRes.drawPile;
      discardPile = drawRes.discardPile;
      rngState = drawRes.rngState;
      players = players.map((p, idx) =>
        idx === victimIdx
          ? { ...p, hand: [...p.hand, ...drawRes.drawn], calledLastCard: false }
          : p,
      );
      events.push({
        type: 'CARDS_DRAWN',
        playerId: victim.id,
        count: drawRes.drawn.length,
        reason: 'PENALTY',
      });
      events.push({ type: 'PLAYER_SKIPPED', playerId: victim.id });
      nextPlayerIndex = getNextIndex(currentIdx, direction, playerCount, 2);
    }
  } else if (playedCard.value === 'WILD_DRAW_4') {
    const victimIdx = getNextIndex(currentIdx, direction, playerCount, 1);
    const victim = players[victimIdx]!;
    const drawRes = drawCards(drawPile, discardPile, rngState, 4);
    if (drawRes.reshuffledCount !== null) {
      events.push({ type: 'DECK_RESHUFFLED', cardCount: drawRes.reshuffledCount });
    }
    drawPile = drawRes.drawPile;
    discardPile = drawRes.discardPile;
    rngState = drawRes.rngState;
    players = players.map((p, idx) =>
      idx === victimIdx
        ? { ...p, hand: [...p.hand, ...drawRes.drawn], calledLastCard: false }
        : p,
    );
    events.push({
      type: 'CARDS_DRAWN',
      playerId: victim.id,
      count: drawRes.drawn.length,
      reason: 'PENALTY',
    });
    events.push({ type: 'PLAYER_SKIPPED', playerId: victim.id });
    nextPlayerIndex = getNextIndex(currentIdx, direction, playerCount, 2);
  }

  return {
    ok: true,
    state: {
      ...state,
      players,
      currentPlayerIndex: nextPlayerIndex,
      direction,
      drawPile,
      discardPile,
      activeColor,
      pendingDrawCount,
      drawnPlayableCardId: null,
      rngState,
      turnCount: state.turnCount + 1,
    },
    events,
  };
}

