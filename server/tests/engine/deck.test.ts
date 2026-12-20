import { createDeck, getCardPoints, shuffleDeck } from '../../src/engine/deck';

describe('deck & seeded shuffle', () => {
  test('creates exactly 108 unique cards with correct distribution', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(108);

    // Every card ID must be unique
    const uniqueIds = new Set(deck.map((c) => c.id));
    expect(uniqueIds.size).toBe(108);

    // Check counts by colour
    expect(deck.filter((c) => c.color === 'RED')).toHaveLength(25);
    expect(deck.filter((c) => c.color === 'BLUE')).toHaveLength(25);
    expect(deck.filter((c) => c.color === 'GREEN')).toHaveLength(25);
    expect(deck.filter((c) => c.color === 'YELLOW')).toHaveLength(25);
    expect(deck.filter((c) => c.color === 'WILD')).toHaveLength(8);

    // Check special card counts
    expect(deck.filter((c) => c.value === '0')).toHaveLength(4);
    expect(deck.filter((c) => c.value === '7')).toHaveLength(8);
    expect(deck.filter((c) => c.value === 'SKIP')).toHaveLength(8);
    expect(deck.filter((c) => c.value === 'REVERSE')).toHaveLength(8);
    expect(deck.filter((c) => c.value === 'DRAW_2')).toHaveLength(8);
    expect(deck.filter((c) => c.value === 'WILD')).toHaveLength(4);
    expect(deck.filter((c) => c.value === 'WILD_DRAW_4')).toHaveLength(4);
  });

  test('shuffleDeck is deterministic for the same seed and does not mutate input', () => {
    const original = createDeck();
    const originalSnapshot = original.map((c) => c.id);

    const run1 = shuffleDeck(original, 12345);
    const run2 = shuffleDeck(original, 12345);
    const differentSeed = shuffleDeck(original, 99999);

    // Original array untouched (pure function)
    expect(original.map((c) => c.id)).toEqual(originalSnapshot);

    // Same seed -> exact same card order and next rngState
    expect(run1.cards.map((c) => c.id)).toEqual(run2.cards.map((c) => c.id));
    expect(run1.rngState).toBe(run2.rngState);

    // Different seed -> different order
    expect(run1.cards.map((c) => c.id)).not.toEqual(differentSeed.cards.map((c) => c.id));

    // No cards lost or duplicated
    expect(new Set(run1.cards.map((c) => c.id)).size).toBe(108);
  });

  test('getCardPoints returns standard point values', () => {
    expect(getCardPoints({ id: 'RED_0_1', color: 'RED', value: '0' })).toBe(0);
    expect(getCardPoints({ id: 'BLUE_7_1', color: 'BLUE', value: '7' })).toBe(7);
    expect(getCardPoints({ id: 'GREEN_SKIP_1', color: 'GREEN', value: 'SKIP' })).toBe(20);
    expect(getCardPoints({ id: 'YELLOW_DRAW_2_1', color: 'YELLOW', value: 'DRAW_2' })).toBe(20);
    expect(getCardPoints({ id: 'WILD_1', color: 'WILD', value: 'WILD' })).toBe(50);
    expect(getCardPoints({ id: 'WILD_DRAW_4_1', color: 'WILD', value: 'WILD_DRAW_4' })).toBe(50);
  });
});

