import { CARD_COLORS } from './deck';
import { Card, CardColor, GameState, Move, MoveErrorCode, PlayerState } from './types';

export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: MoveErrorCode; readonly message: string };

export function getTopDiscard(state: GameState): Card {
  const top = state.discardPile[state.discardPile.length - 1];
  if (!top) {
    throw new Error('Discard pile is empty');
  }
  return top;
}

export function isValidColorChoice(color: unknown): color is CardColor {
  return typeof color === 'string' && (CARD_COLORS as readonly string[]).includes(color);
}

/**
 * Checks whether `card` can legally be played by `player` in the current `state`.
 * Assumes it is `player`'s turn and `card` is in `player.hand`.
 */
export function canPlayCard(state: GameState, player: PlayerState, card: Card): ValidationResult {
  // 1. If a Draw 2 stack penalty is pending, only another Draw 2 may be stacked
  if (state.pendingDrawCount > 0) {
    if (state.houseRules.stackDraw2 && card.value === 'DRAW_2') {
      return { ok: true };
    }
    return {
      ok: false,
      error: 'MUST_RESOLVE_PENDING_DRAW',
      message: `Must draw ${state.pendingDrawCount} cards or stack a Draw 2`,
    };
  }

  // 2. If player just drew a playable card, they may only play THAT card (or PASS_TURN)
  if (state.drawnPlayableCardId !== null && card.id !== state.drawnPlayableCardId) {
    return {
      ok: false,
      error: 'MUST_PLAY_OR_PASS_DRAWN_CARD',
      message: 'You may only play the card you just drew or pass your turn',
    };
  }

  // 3. Wild cards
  if (card.value === 'WILD') {
    return { ok: true };
  }

  if (card.value === 'WILD_DRAW_4') {
    if (state.houseRules.strictWildDraw4) {
      const hasMatchingColor = player.hand.some((c) => c.color === state.activeColor);
      if (hasMatchingColor) {
        return {
          ok: false,
          error: 'WILD_DRAW_4_NOT_ALLOWED',
          message: `Cannot play Wild Draw 4 while holding a ${state.activeColor} card`,
        };
      }
    }
    return { ok: true };
  }

  // 4. Standard colour/number/action cards: match activeColor or top card's value
  const top = getTopDiscard(state);
  if (card.color === state.activeColor || card.value === top.value) {
    return { ok: true };
  }

  return {
    ok: false,
    error: 'CARD_NOT_PLAYABLE',
    message: `Card ${card.color} ${card.value} does not match ${state.activeColor} or ${top.value}`,
  };
}

/**
 * Returns every card in `playerId`'s hand that is currently legal to play.
 * Useful for bots and for highlighting playable cards in the Unity UI.
 */
export function getPlayableCards(state: GameState, playerId: string): Card[] {
  if (state.status !== 'PLAYING') return [];
  const current = state.players[state.currentPlayerIndex];
  if (!current || current.id !== playerId) return [];
  return current.hand.filter((card) => canPlayCard(state, current, card).ok);
}

/**
 * Validates any player Move against the current GameState.
 */
export function validateMove(state: GameState, move: Move): ValidationResult {
  if (state.status !== 'PLAYING') {
    return {
      ok: false,
      error: 'GAME_ALREADY_FINISHED',
      message: 'Game has already finished',
    };
  }

  const player = state.players.find((p) => p.id === move.playerId);
  if (!player) {
    return {
      ok: false,
      error: 'PLAYER_NOT_FOUND',
      message: `Player "${move.playerId}" is not in this game`,
    };
  }

  // Out-of-turn actions: CALL_LAST_CARD and CATCH_LAST_CARD
  if (move.type === 'CALL_LAST_CARD') {
    if (player.hand.length !== 1 || player.calledLastCard) {
      return {
        ok: false,
        error: 'CANNOT_CALL_LAST_CARD',
        message: 'You can only call Last Card when you have 1 card left and have not called it yet',
      };
    }
    return { ok: true };
  }

  if (move.type === 'CATCH_LAST_CARD') {
    const target = state.players.find((p) => p.id === move.targetPlayerId);
    if (!target || target.id === player.id || target.hand.length !== 1 || target.calledLastCard) {
      return {
        ok: false,
        error: 'CANNOT_CATCH_PLAYER',
        message: 'Target player cannot be caught for Last Card',
      };
    }
    return { ok: true };
  }

  // Turn-based actions: PLAY_CARD, DRAW_CARD, PASS_TURN
  const currentPlayer = state.players[state.currentPlayerIndex];
  if (!currentPlayer || currentPlayer.id !== move.playerId) {
    return {
      ok: false,
      error: 'NOT_YOUR_TURN',
      message: `It is currently ${currentPlayer?.id ?? 'unknown'}'s turn`,
    };
  }

  if (move.type === 'PASS_TURN') {
    if (state.drawnPlayableCardId === null) {
      return {
        ok: false,
        error: 'NOTHING_TO_PASS',
        message: 'You can only pass after drawing a playable card',
      };
    }
    return { ok: true };
  }

  if (move.type === 'DRAW_CARD') {
    if (state.drawnPlayableCardId !== null) {
      return {
        ok: false,
        error: 'MUST_PLAY_OR_PASS_DRAWN_CARD',
        message: 'You already drew a playable card; play it or pass your turn',
      };
    }
    return { ok: true };
  }

  // PLAY_CARD
  const card = player.hand.find((c) => c.id === move.cardId);
  if (!card) {
    return {
      ok: false,
      error: 'CARD_NOT_IN_HAND',
      message: `Card "${move.cardId}" is not in player's hand`,
    };
  }

  const cardCheck = canPlayCard(state, player, card);
  if (!cardCheck.ok) {
    return cardCheck;
  }

  if (card.color === 'WILD') {
    if (move.chosenColor === undefined) {
      return {
        ok: false,
        error: 'MUST_CHOOSE_COLOR',
        message: 'Must choose a colour when playing a Wild card',
      };
    }
    if (!isValidColorChoice(move.chosenColor)) {
      return {
        ok: false,
        error: 'INVALID_COLOR_CHOICE',
        message: `Invalid colour choice: ${String(move.chosenColor)}`,
      };
    }
  }

  return { ok: true };
}

