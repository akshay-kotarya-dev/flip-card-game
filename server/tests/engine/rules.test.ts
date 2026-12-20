import { canPlayCard, getPlayableCards, validateMove } from '../../src/engine/rules';
import { Card, DEFAULT_HOUSE_RULES, GameState, PlayerState } from '../../src/engine/types';

function makePlayer(id: string, seat: number, hand: Card[], calledLastCard = false): PlayerState {
  return { id, name: id, seat, team: null, hand, calledLastCard };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    mode: 'CLASSIC',
    houseRules: DEFAULT_HOUSE_RULES,
    status: 'PLAYING',
    players: [
      makePlayer('p0', 0, [
        { id: 'RED_7_1', color: 'RED', value: '7' },
        { id: 'BLUE_5_1', color: 'BLUE', value: '5' },
        { id: 'GREEN_2_1', color: 'GREEN', value: '2' },
        { id: 'WILD_1', color: 'WILD', value: 'WILD' },
        { id: 'WILD_DRAW_4_1', color: 'WILD', value: 'WILD_DRAW_4' },
      ]),
      makePlayer('p1', 1, [{ id: 'YELLOW_9_1', color: 'YELLOW', value: '9' }]),
    ],
    currentPlayerIndex: 0,
    direction: 1,
    drawPile: [],
    discardPile: [{ id: 'RED_5_1', color: 'RED', value: '5' }],
    activeColor: 'RED',
    pendingDrawCount: 0,
    drawnPlayableCardId: null,
    rngState: 123,
    turnCount: 0,
    winnerId: null,
    winningTeam: null,
    roundScores: {},
    ...overrides,
  };
}

describe('rules validation', () => {
  test('allows matching colour, matching value, Wild, and rejects non-matching cards', () => {
    const state = makeState();
    const p0 = state.players[0]!;

    // Matches colour RED
    expect(canPlayCard(state, p0, p0.hand[0]!).ok).toBe(true);
    // Matches value 5
    expect(canPlayCard(state, p0, p0.hand[1]!).ok).toBe(true);
    // Does not match RED or 5
    expect(canPlayCard(state, p0, p0.hand[2]!)).toMatchObject({ ok: false, error: 'CARD_NOT_PLAYABLE' });
    // Wild & Wild Draw 4 allowed when strictWildDraw4 is false
    expect(canPlayCard(state, p0, p0.hand[3]!).ok).toBe(true);
    expect(canPlayCard(state, p0, p0.hand[4]!).ok).toBe(true);

    expect(getPlayableCards(state, 'p0').map((c) => c.id)).toEqual([
      'RED_7_1',
      'BLUE_5_1',
      'WILD_1',
      'WILD_DRAW_4_1',
    ]);
  });

  test('enforces strictWildDraw4 house rule when player holds activeColor', () => {
    const state = makeState({
      houseRules: { ...DEFAULT_HOUSE_RULES, strictWildDraw4: true },
    });

    const res = validateMove(state, {
      type: 'PLAY_CARD',
      playerId: 'p0',
      cardId: 'WILD_DRAW_4_1',
      chosenColor: 'BLUE',
    });
    expect(res).toMatchObject({ ok: false, error: 'WILD_DRAW_4_NOT_ALLOWED' });

    // Allowed when player has no RED cards
    const noRedState = makeState({
      houseRules: { ...DEFAULT_HOUSE_RULES, strictWildDraw4: true },
      players: [
        makePlayer('p0', 0, [{ id: 'WILD_DRAW_4_1', color: 'WILD', value: 'WILD_DRAW_4' }]),
        makePlayer('p1', 1, [{ id: 'YELLOW_9_1', color: 'YELLOW', value: '9' }]),
      ],
    });
    expect(
      validateMove(noRedState, {
        type: 'PLAY_CARD',
        playerId: 'p0',
        cardId: 'WILD_DRAW_4_1',
        chosenColor: 'GREEN',
      }).ok,
    ).toBe(true);
  });

  test('requires chosenColor when playing a Wild card', () => {
    const state = makeState();
    expect(
      validateMove(state, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'WILD_1' }),
    ).toMatchObject({ ok: false, error: 'MUST_CHOOSE_COLOR' });

    expect(
      validateMove(state, {
        type: 'PLAY_CARD',
        playerId: 'p0',
        cardId: 'WILD_1',
        chosenColor: 'YELLOW',
      }).ok,
    ).toBe(true);
  });

  test('enforces pending Draw 2 stacking rules', () => {
    const state = makeState({
      houseRules: { ...DEFAULT_HOUSE_RULES, stackDraw2: true },
      pendingDrawCount: 2,
      players: [
        makePlayer('p0', 0, [
          { id: 'RED_7_1', color: 'RED', value: '7' },
          { id: 'BLUE_DRAW_2_1', color: 'BLUE', value: 'DRAW_2' },
        ]),
        makePlayer('p1', 1, [{ id: 'YELLOW_9_1', color: 'YELLOW', value: '9' }]),
      ],
    });

    // Cannot play normal card during pending Draw 2
    expect(
      validateMove(state, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_7_1' }),
    ).toMatchObject({ ok: false, error: 'MUST_RESOLVE_PENDING_DRAW' });

    // Can stack another Draw 2 or draw the penalty
    expect(
      validateMove(state, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'BLUE_DRAW_2_1' }).ok,
    ).toBe(true);
    expect(validateMove(state, { type: 'DRAW_CARD', playerId: 'p0' }).ok).toBe(true);
  });

  test('validates turn order, drawnPlayableCardId, Last Card call and catch', () => {
    const state = makeState();

    // Wrong turn
    expect(
      validateMove(state, { type: 'PLAY_CARD', playerId: 'p1', cardId: 'YELLOW_9_1' }),
    ).toMatchObject({ ok: false, error: 'NOT_YOUR_TURN' });

    // Cannot pass without drawing a playable card
    expect(validateMove(state, { type: 'PASS_TURN', playerId: 'p0' })).toMatchObject({
      ok: false,
      error: 'NOTHING_TO_PASS',
    });

    // p1 has 1 card and has not called Last Card -> p1 can call, or p0 can catch p1!
    expect(validateMove(state, { type: 'CALL_LAST_CARD', playerId: 'p1' }).ok).toBe(true);
    expect(
      validateMove(state, { type: 'CATCH_LAST_CARD', playerId: 'p0', targetPlayerId: 'p1' }).ok,
    ).toBe(true);

    // p0 has 5 cards -> cannot call Last Card
    expect(validateMove(state, { type: 'CALL_LAST_CARD', playerId: 'p0' })).toMatchObject({
      ok: false,
      error: 'CANNOT_CALL_LAST_CARD',
    });
  });
});

