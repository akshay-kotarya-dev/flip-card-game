import { ActionValue, Card, CardColor, NumberValue } from './types';

export const CARD_COLORS: readonly CardColor[] = ['RED', 'BLUE', 'GREEN', 'YELLOW'];
const NON_ZERO_NUMBERS: readonly NumberValue[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const ACTION_VALUES: readonly ActionValue[] = ['SKIP', 'REVERSE', 'DRAW_2'];

/**
 * Creates the standard 108-card FLIP deck:
 * - 4 colours x (one 0, two each of 1-9, two Skip, two Reverse, two Draw 2) = 100 cards
 * - 4 Wild + 4 Wild Draw 4 = 8 cards
 * Total = 108 unique cards.
 */
export function createDeck(): Card[] {
  const deck: Card[] = [];

  for (const color of CARD_COLORS) {
    // One 0 per colour
    deck.push({ id: `${color}_0_1`, color, value: '0' });

    // Two each of 1..9 per colour
    for (const num of NON_ZERO_NUMBERS) {
      deck.push({ id: `${color}_${num}_1`, color, value: num });
      deck.push({ id: `${color}_${num}_2`, color, value: num });
    }

    // Two each of Skip, Reverse, Draw 2 per colour
    for (const action of ACTION_VALUES) {
      deck.push({ id: `${color}_${action}_1`, color, value: action });
      deck.push({ id: `${color}_${action}_2`, color, value: action });
    }
  }

  // 4 Wild + 4 Wild Draw 4
  for (let i = 1; i <= 4; i++) {
    deck.push({ id: `WILD_${i}`, color: 'WILD', value: 'WILD' });
    deck.push({ id: `WILD_DRAW_4_${i}`, color: 'WILD', value: 'WILD_DRAW_4' });
  }

  return deck;
}

/**
 * Pure 32-bit Mulberry32 PRNG step.
 * Uses only 32-bit integer ops so C# produces the exact same sequence bit-for-bit.
 */
export function nextRng(state: number): { raw: number; nextState: number } {
  const nextState = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const raw = (t ^ (t >>> 14)) >>> 0;
  return { raw, nextState: nextState >>> 0 };
}

/**
 * Pure Fisher-Yates shuffle using integer modulo (zero floating-point drift across languages).
 * Never mutates the input array; returns a new shuffled array + updated rngState.
 */
export function shuffleDeck(
  cards: readonly Card[],
  initialRngState: number,
): { cards: Card[]; rngState: number } {
  const result = [...cards];
  let rngState = initialRngState >>> 0;

  for (let i = result.length - 1; i > 0; i--) {
    const step = nextRng(rngState);
    rngState = step.nextState;
    const j = step.raw % (i + 1);

    const temp = result[i]!;
    result[i] = result[j]!;
    result[j] = temp;
  }

  return { cards: result, rngState };
}

/**
 * Standard round-end penalty point value of a card left in hand.
 */
export function getCardPoints(card: Card): number {
  if (card.value === 'WILD' || card.value === 'WILD_DRAW_4') return 50;
  if (card.value === 'SKIP' || card.value === 'REVERSE' || card.value === 'DRAW_2') return 20;
  return Number(card.value);
}

