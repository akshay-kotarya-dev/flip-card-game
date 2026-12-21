import {
  Card,
  CardColor,
  GameEvent,
  GameMode,
  GameStatus,
  HouseRules,
  MoveErrorCode,
  PlayDirection,
  TeamId,
} from '../engine';

// ============================================================
// Kid-friendly picture room codes (e.g. "lion-star")
// ============================================================

export const PICTURE_ANIMALS = [
  'lion',
  'panda',
  'tiger',
  'fox',
  'koala',
  'owl',
  'bear',
  'wolf',
  'frog',
  'duck',
  'cat',
  'dog',
] as const;

export const PICTURE_SYMBOLS = [
  'star',
  'sun',
  'moon',
  'bolt',
  'leaf',
  'wave',
  'gem',
  'kite',
  'bell',
  'hat',
] as const;

export function generatePictureCode(randomFn: () => number = Math.random): string {
  const animal = PICTURE_ANIMALS[Math.floor(randomFn() * PICTURE_ANIMALS.length)] ?? 'lion';
  const symbol = PICTURE_SYMBOLS[Math.floor(randomFn() * PICTURE_SYMBOLS.length)] ?? 'star';
  return `${animal}-${symbol}`;
}

// ============================================================
// Client -> Server WebSocket Messages
// ============================================================

export type ClientMessage =
  | {
      readonly type: 'CREATE_ROOM';
      readonly playerId: string;
      readonly playerName: string;
      readonly avatarId?: string;
      readonly mode?: GameMode;
      readonly houseRules?: Partial<HouseRules>;
    }
  | {
      readonly type: 'JOIN_ROOM';
      readonly roomCode: string;
      readonly playerId: string;
      readonly playerName: string;
      readonly avatarId?: string;
    }
  | {
      readonly type: 'START_GAME';
      readonly roomCode: string;
      readonly playerId: string;
      readonly seed?: number;
    }
  | {
      readonly type: 'PLAY_CARD';
      readonly roomCode: string;
      readonly playerId: string;
      readonly cardId: string;
      readonly chosenColor?: CardColor;
    }
  | {
      readonly type: 'DRAW_CARD';
      readonly roomCode: string;
      readonly playerId: string;
    }
  | {
      readonly type: 'PASS_TURN';
      readonly roomCode: string;
      readonly playerId: string;
    }
  | {
      readonly type: 'CALL_LAST_CARD';
      readonly roomCode: string;
      readonly playerId: string;
    }
  | {
      readonly type: 'CATCH_LAST_CARD';
      readonly roomCode: string;
      readonly playerId: string;
      readonly targetPlayerId: string;
    }
  | {
      readonly type: 'SYNC_REQUEST';
      readonly roomCode: string;
      readonly playerId: string;
      readonly lastSeq: number;
    }
  | {
      readonly type: 'PING';
    };

// ============================================================
// Server -> Client Sanitized Views & Messages
// ============================================================

export interface LobbyPlayerView {
  readonly id: string;
  readonly name: string;
  readonly avatarId: string;
  readonly isHost: boolean;
  readonly connected: boolean;
}

export interface LobbyStatePayload {
  readonly roomCode: string;
  readonly hostId: string;
  readonly mode: GameMode;
  readonly houseRules: HouseRules;
  readonly status: 'WAITING' | 'PLAYING' | 'FINISHED';
  readonly players: readonly LobbyPlayerView[];
}

export interface PublicPlayerView {
  readonly id: string;
  readonly name: string;
  readonly seat: number;
  readonly team: TeamId | null;
  readonly cardCount: number;
  readonly calledLastCard: boolean;
  readonly connected: boolean;
  /** Only populated once status === 'FINISHED' for End-of-Round reveal animation */
  readonly revealedHand?: readonly Card[];
}

export interface SanitizedGameView {
  readonly mode: GameMode;
  readonly houseRules: HouseRules;
  readonly status: GameStatus;
  readonly myPlayerId: string;
  readonly myHand: readonly Card[];
  readonly playableCardIds: readonly string[];
  readonly players: readonly PublicPlayerView[];
  readonly currentTurnPlayerId: string;
  readonly direction: PlayDirection;
  readonly topCard: Card;
  readonly drawPileCount: number;
  readonly discardPileCount: number;
  readonly activeColor: CardColor;
  readonly pendingDrawCount: number;
  readonly drawnPlayableCardId: string | null;
  readonly turnCount: number;
  readonly turnEndsAt: number | null;
  readonly winnerId: string | null;
  readonly winningTeam: TeamId | null;
  readonly roundScores: Readonly<Record<string, number>>;
}

export type ServerErrorCode =
  | MoveErrorCode
  | 'INVALID_MESSAGE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_ALREADY_STARTED'
  | 'ONLY_HOST_CAN_START'
  | 'NOT_ENOUGH_PLAYERS'
  | 'INVALID_PLAYER_COUNT';

export type ServerMessage =
  | {
      readonly type: 'ROOM_CREATED';
      readonly roomCode: string;
      readonly playerId: string;
    }
  | {
      readonly type: 'LOBBY_STATE';
      readonly seq: number;
      readonly payload: LobbyStatePayload;
    }
  | {
      readonly type: 'GAME_STATE';
      readonly seq: number;
      readonly roomCode: string;
      readonly payload: SanitizedGameView;
      readonly events: readonly GameEvent[];
    }
  | {
      readonly type: 'ERROR';
      readonly code: ServerErrorCode;
      readonly message: string;
    }
  | {
      readonly type: 'PONG';
    };

