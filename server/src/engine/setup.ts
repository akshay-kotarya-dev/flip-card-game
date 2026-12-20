import { createDeck, shuffleDeck } from './deck';
import {
  Card,
  CardColor,
  DEFAULT_HOUSE_RULES,
  GameMode,
  GameState,
  HouseRules,
  PlayerState,
  TeamId,
} from './types';

export interface PlayerInput {
  readonly id: string;
  readonly name: string;
}

export interface CreateGameOptions {
  readonly players: readonly PlayerInput[];
  readonly seed: number;
  readonly mode?: GameMode;
  readonly houseRules?: Partial<HouseRules>;
}

const CARDS_PER_PLAYER = 7;

function isNumberCard(card: Card): boolean {
  return card.color !== 'WILD' && card.value >= '0' && card.value <= '9';
}

/**
 * Sets up a brand-new game of FLIP:
 * 1. Validates 2-4 players (exact 4 for TEAM_2V2) and unique IDs.
 * 2. Shuffles all 108 cards deterministically from `seed`.
 * 3. Deals 7 cards to each player.
 * 4. Flips the first numbered colour card onto the discard pile.
 */
export function createGame(options: CreateGameOptions): GameState {
  const mode: GameMode = options.mode ?? 'CLASSIC';
  const houseRules: HouseRules = { ...DEFAULT_HOUSE_RULES, ...options.houseRules };

  if (options.players.length < 2 || options.players.length > 4) {
    throw new Error(`FLIP requires 2 to 4 players, got ${options.players.length}`);
  }

  if (mode === 'TEAM_2V2' && options.players.length !== 4) {
    throw new Error(`TEAM_2V2 mode requires exactly 4 players, got ${options.players.length}`);
  }

  const uniquePlayerIds = new Set(options.players.map((p) => p.id));
  if (uniquePlayerIds.size !== options.players.length) {
    throw new Error('Player IDs must be unique');
  }

  const shuffled = shuffleDeck(createDeck(), options.seed);
  const deck = [...shuffled.cards];

  // Deal 7 cards to each player
  const players: PlayerState[] = options.players.map((p, seat) => {
    const hand = deck.splice(0, CARDS_PER_PLAYER);
    const team: TeamId | null = mode === 'TEAM_2V2' ? ((seat % 2) as TeamId) : null;
    return {
      id: p.id,
      name: p.name,
      seat,
      team,
      hand,
      calledLastCard: false,
    };
  });

  // Pick the first numbered colour card from the remaining deck as the starting discard card
  const startIndex = deck.findIndex(isNumberCard);
  if (startIndex === -1) {
    throw new Error('Could not find a numbered starting card in deck');
  }

  const [startingCard] = deck.splice(startIndex, 1);
  if (!startingCard || startingCard.color === 'WILD') {
    throw new Error('Invalid starting card selected');
  }

  const activeColor: CardColor = startingCard.color;

  return {
    mode,
    houseRules,
    status: 'PLAYING',
    players,
    currentPlayerIndex: 0,
    direction: 1,
    drawPile: deck,
    discardPile: [startingCard],
    activeColor,
    pendingDrawCount: 0,
    drawnPlayableCardId: null,
    rngState: shuffled.rngState,
    turnCount: 0,
    winnerId: null,
    winningTeam: null,
    roundScores: {},
  };
}

