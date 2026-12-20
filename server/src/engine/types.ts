/**
 * Core data blueprints for the FLIP rules engine.
 *
 * Design rule: Every type here is 100% JSON-serializable (no Map, Set, or Date)
 * so GameState can be stored directly in Redis, sent over WebSockets/Nearby,
 * and shared with C# via JSON contract tests.
 */

export type CardColor = 'RED' | 'BLUE' | 'GREEN' | 'YELLOW';
export type WildColor = 'WILD';
export type AnyCardColor = CardColor | WildColor;

export type NumberValue = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
export type ActionValue = 'SKIP' | 'REVERSE' | 'DRAW_2';
export type WildValue = 'WILD' | 'WILD_DRAW_4';
export type CardValue = NumberValue | ActionValue | WildValue;

export interface Card {
  /** Unique card ID within the 108-card deck, e.g. "RED_7_1", "WILD_2" */
  readonly id: string;
  readonly color: AnyCardColor;
  readonly value: CardValue;
}

export type GameMode = 'CLASSIC' | 'TEAM_2V2';
export type TeamId = 0 | 1;
export type PlayDirection = 1 | -1; // 1 = clockwise, -1 = counter-clockwise
export type GameStatus = 'PLAYING' | 'FINISHED';

export interface HouseRules {
  /** Allow answering a Draw 2 with another Draw 2 to pass a bigger penalty */
  readonly stackDraw2: boolean;
  /** Wild Draw 4 only allowed when player has no card matching activeColor */
  readonly strictWildDraw4: boolean;
  /** Turn timer in seconds (0 = off, 15, or 30) — enforced by server/host */
  readonly turnTimerSec: 0 | 15 | 30;
  /** Optional points scoring (off by default for kids) */
  readonly pointsScoring: boolean;
}

export const DEFAULT_HOUSE_RULES: HouseRules = {
  stackDraw2: false,
  strictWildDraw4: false,
  turnTimerSec: 0,
  pointsScoring: false,
};

export interface PlayerState {
  readonly id: string;
  readonly name: string;
  readonly seat: number;
  readonly team: TeamId | null; // null in CLASSIC; 0 or 1 in TEAM_2V2
  readonly hand: readonly Card[];
  /** True if player tapped "LAST CARD!" when down to 1 card */
  readonly calledLastCard: boolean;
}

export interface GameState {
  readonly mode: GameMode;
  readonly houseRules: HouseRules;
  readonly status: GameStatus;
  readonly players: readonly PlayerState[];
  readonly currentPlayerIndex: number;
  readonly direction: PlayDirection;
  readonly drawPile: readonly Card[];
  readonly discardPile: readonly Card[];
  /** Current colour to match (important after a Wild is played) */
  readonly activeColor: CardColor;
  /** Accumulated Draw 2 penalty when stackDraw2 is enabled (0 otherwise) */
  readonly pendingDrawCount: number;
  /**
   * If the current player drew 1 card and it is playable, holds that card's ID
   * so they may either play it immediately or PASS_TURN.
   */
  readonly drawnPlayableCardId: string | null;
  /** Current 32-bit PRNG state so mid-game reshuffles stay 100% deterministic */
  readonly rngState: number;
  readonly turnCount: number;
  readonly winnerId: string | null;
  readonly winningTeam: TeamId | null;
  /** Round penalty points per player (populated when status === 'FINISHED') */
  readonly roundScores: Readonly<Record<string, number>>;
}

export type Move =
  | {
      readonly type: 'PLAY_CARD';
      readonly playerId: string;
      readonly cardId: string;
      readonly chosenColor?: CardColor;
    }
  | {
      readonly type: 'DRAW_CARD';
      readonly playerId: string;
    }
  | {
      readonly type: 'PASS_TURN';
      readonly playerId: string;
    }
  | {
      readonly type: 'CALL_LAST_CARD';
      readonly playerId: string;
    }
  | {
      readonly type: 'CATCH_LAST_CARD';
      readonly playerId: string;
      readonly targetPlayerId: string;
    };

export type MoveErrorCode =
  | 'GAME_ALREADY_FINISHED'
  | 'NOT_YOUR_TURN'
  | 'PLAYER_NOT_FOUND'
  | 'CARD_NOT_IN_HAND'
  | 'CARD_NOT_PLAYABLE'
  | 'MUST_CHOOSE_COLOR'
  | 'INVALID_COLOR_CHOICE'
  | 'WILD_DRAW_4_NOT_ALLOWED'
  | 'MUST_RESOLVE_PENDING_DRAW'
  | 'MUST_PLAY_OR_PASS_DRAWN_CARD'
  | 'NOTHING_TO_PASS'
  | 'CANNOT_CALL_LAST_CARD'
  | 'CANNOT_CATCH_PLAYER';

export type GameEvent =
  | { readonly type: 'CARD_PLAYED'; readonly playerId: string; readonly card: Card; readonly chosenColor?: CardColor }
  | { readonly type: 'CARDS_DRAWN'; readonly playerId: string; readonly count: number; readonly reason: 'VOLUNTARY' | 'PENALTY' | 'CATCH_PENALTY' }
  | { readonly type: 'TURN_PASSED'; readonly playerId: string }
  | { readonly type: 'PLAYER_SKIPPED'; readonly playerId: string }
  | { readonly type: 'DIRECTION_REVERSED'; readonly direction: PlayDirection }
  | { readonly type: 'DECK_RESHUFFLED'; readonly cardCount: number }
  | { readonly type: 'LAST_CARD_CALLED'; readonly playerId: string }
  | { readonly type: 'LAST_CARD_CAUGHT'; readonly catcherId: string; readonly targetPlayerId: string }
  | { readonly type: 'GAME_WON'; readonly winnerId: string; readonly winningTeam: TeamId | null };

export type MoveResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: MoveErrorCode; readonly message: string };

