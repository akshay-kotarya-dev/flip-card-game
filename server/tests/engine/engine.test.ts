import { applyMove, Card, DEFAULT_HOUSE_RULES, GameState, PlayerState } from '../../src/engine';

function makePlayer(
  id: string,
  seat: number,
  hand: Card[],
  opts: { team?: 0 | 1 | null; calledLastCard?: boolean } = {},
): PlayerState {
  return {
    id,
    name: id,
    seat,
    team: opts.team ?? null,
    hand,
    calledLastCard: opts.calledLastCard ?? false,
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    mode: 'CLASSIC',
    houseRules: DEFAULT_HOUSE_RULES,
    status: 'PLAYING',
    players: [
      makePlayer('p0', 0, [
        { id: 'RED_7_1', color: 'RED', value: '7' },
        { id: 'GREEN_3_1', color: 'GREEN', value: '3' },
      ]),
      makePlayer('p1', 1, [
        { id: 'RED_SKIP_1', color: 'RED', value: 'SKIP' },
        { id: 'BLUE_2_1', color: 'BLUE', value: '2' },
      ]),
      makePlayer('p2', 2, [
        { id: 'YELLOW_9_1', color: 'YELLOW', value: '9' },
        { id: 'GREEN_8_1', color: 'GREEN', value: '8' },
      ]),
      makePlayer('p3', 3, [
        { id: 'BLUE_4_1', color: 'BLUE', value: '4' },
        { id: 'RED_1_1', color: 'RED', value: '1' },
      ]),
    ],
    currentPlayerIndex: 0,
    direction: 1,
    drawPile: [
      { id: 'YELLOW_1_1', color: 'YELLOW', value: '1' },
      { id: 'YELLOW_2_1', color: 'YELLOW', value: '2' },
      { id: 'YELLOW_3_1', color: 'YELLOW', value: '3' },
      { id: 'YELLOW_4_1', color: 'YELLOW', value: '4' },
      { id: 'RED_9_1', color: 'RED', value: '9' },
    ],
    discardPile: [{ id: 'RED_5_1', color: 'RED', value: '5' }],
    activeColor: 'RED',
    pendingDrawCount: 0,
    drawnPlayableCardId: null,
    rngState: 12345,
    turnCount: 0,
    winnerId: null,
    winningTeam: null,
    roundScores: {},
    ...overrides,
  };
}

describe('applyMove (core state machine)', () => {
  test('plays a matching number card, advances turn, and does not mutate input state', () => {
    const initial = makeState();
    const res = applyMove(initial, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_7_1' });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Input state untouched
    expect(initial.players[0]!.hand).toHaveLength(2);
    expect(initial.currentPlayerIndex).toBe(0);

    // New state updated
    expect(res.state.players[0]!.hand.map((c) => c.id)).toEqual(['GREEN_3_1']);
    expect(res.state.discardPile[res.state.discardPile.length - 1]!.id).toBe('RED_7_1');
    expect(res.state.currentPlayerIndex).toBe(1);
    expect(res.state.turnCount).toBe(1);
    expect(res.events).toContainEqual({
      type: 'CARD_PLAYED',
      playerId: 'p0',
      card: { id: 'RED_7_1', color: 'RED', value: '7' },
    });
  });

  test('Skip skips the next player', () => {
    const state = makeState({ currentPlayerIndex: 1 });
    const res = applyMove(state, { type: 'PLAY_CARD', playerId: 'p1', cardId: 'RED_SKIP_1' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // p1 -> skips p2 -> lands on p3
    expect(res.state.currentPlayerIndex).toBe(3);
    expect(res.events).toContainEqual({ type: 'PLAYER_SKIPPED', playerId: 'p2' });
  });

  test('Reverse flips direction in 4-player game and acts like Skip in 2-player game', () => {
    // 4-player Reverse
    const s4 = makeState({
      players: [
        makePlayer('p0', 0, [
          { id: 'RED_REVERSE_1', color: 'RED', value: 'REVERSE' },
          { id: 'BLUE_1_1', color: 'BLUE', value: '1' },
        ]),
        makePlayer('p1', 1, [{ id: 'BLUE_2_1', color: 'BLUE', value: '2' }]),
        makePlayer('p2', 2, [{ id: 'BLUE_3_1', color: 'BLUE', value: '3' }]),
        makePlayer('p3', 3, [{ id: 'BLUE_4_1', color: 'BLUE', value: '4' }]),
      ],
    });
    const r4 = applyMove(s4, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_REVERSE_1' });
    expect(r4.ok).toBe(true);
    if (!r4.ok) return;
    expect(r4.state.direction).toBe(-1);
    expect(r4.state.currentPlayerIndex).toBe(3); // wraps backward to p3

    // 2-player Reverse acts like Skip
    const s2 = makeState({
      players: [
        makePlayer('p0', 0, [
          { id: 'RED_REVERSE_1', color: 'RED', value: 'REVERSE' },
          { id: 'BLUE_1_1', color: 'BLUE', value: '1' },
        ]),
        makePlayer('p1', 1, [{ id: 'BLUE_2_1', color: 'BLUE', value: '2' }]),
      ],
    });
    const r2 = applyMove(s2, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_REVERSE_1' });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.state.direction).toBe(-1);
    expect(r2.state.currentPlayerIndex).toBe(0); // p0 goes again!
    expect(r2.events).toContainEqual({ type: 'PLAYER_SKIPPED', playerId: 'p1' });
  });

  test('Draw 2 (normal mode) makes next player draw 2 and lose turn', () => {
    const state = makeState({
      players: [
        makePlayer('p0', 0, [
          { id: 'RED_DRAW_2_1', color: 'RED', value: 'DRAW_2' },
          { id: 'GREEN_1_1', color: 'GREEN', value: '1' },
        ]),
        makePlayer('p1', 1, [{ id: 'BLUE_2_1', color: 'BLUE', value: '2' }]),
        makePlayer('p2', 2, [{ id: 'BLUE_3_1', color: 'BLUE', value: '3' }]),
      ],
    });

    const res = applyMove(state, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_DRAW_2_1' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.players[1]!.hand).toHaveLength(3); // 1 + 2 drawn
    expect(res.state.currentPlayerIndex).toBe(2); // p1 skipped
  });

  test('Draw 2 stacking accumulates penalty and resolves on DRAW_CARD', () => {
    const state = makeState({
      houseRules: { ...DEFAULT_HOUSE_RULES, stackDraw2: true },
      players: [
        makePlayer('p0', 0, [
          { id: 'RED_DRAW_2_1', color: 'RED', value: 'DRAW_2' },
          { id: 'GREEN_1_1', color: 'GREEN', value: '1' },
        ]),
        makePlayer('p1', 1, [
          { id: 'BLUE_DRAW_2_1', color: 'BLUE', value: 'DRAW_2' },
          { id: 'GREEN_2_1', color: 'GREEN', value: '2' },
        ]),
        makePlayer('p2', 2, [{ id: 'YELLOW_9_1', color: 'YELLOW', value: '9' }]),
      ],
    });

    // p0 plays Draw 2 -> pending = 2, turn -> p1
    const step1 = applyMove(state, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_DRAW_2_1' });
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    expect(step1.state.pendingDrawCount).toBe(2);
    expect(step1.state.currentPlayerIndex).toBe(1);

    // p1 stacks Draw 2 -> pending = 4, turn -> p2
    const step2 = applyMove(step1.state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardId: 'BLUE_DRAW_2_1',
    });
    expect(step2.ok).toBe(true);
    if (!step2.ok) return;
    expect(step2.state.pendingDrawCount).toBe(4);
    expect(step2.state.currentPlayerIndex).toBe(2);

    // p2 accepts penalty via DRAW_CARD -> draws 4, pending resets to 0, turn -> p0
    const step3 = applyMove(step2.state, { type: 'DRAW_CARD', playerId: 'p2' });
    expect(step3.ok).toBe(true);
    if (!step3.ok) return;
    expect(step3.state.players[2]!.hand).toHaveLength(5); // 1 + 4
    expect(step3.state.pendingDrawCount).toBe(0);
    expect(step3.state.currentPlayerIndex).toBe(0);
  });

  test('Wild and Wild Draw 4 update activeColor and penalize next player', () => {
    const state = makeState({
      players: [
        makePlayer('p0', 0, [
          { id: 'WILD_DRAW_4_1', color: 'WILD', value: 'WILD_DRAW_4' },
          { id: 'GREEN_1_1', color: 'GREEN', value: '1' },
        ]),
        makePlayer('p1', 1, [{ id: 'BLUE_2_1', color: 'BLUE', value: '2' }]),
        makePlayer('p2', 2, [{ id: 'BLUE_3_1', color: 'BLUE', value: '3' }]),
      ],
    });

    const res = applyMove(state, {
      type: 'PLAY_CARD',
      playerId: 'p0',
      cardId: 'WILD_DRAW_4_1',
      chosenColor: 'GREEN',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.activeColor).toBe('GREEN');
    expect(res.state.players[1]!.hand).toHaveLength(5); // 1 + 4
    expect(res.state.currentPlayerIndex).toBe(2); // p1 skipped
  });

  test('voluntary DRAW_CARD allows immediate play or PASS_TURN when drawn card is playable', () => {
    // Top of drawPile is RED_9_1 (playable on RED_5_1)
    const state = makeState({
      drawPile: [{ id: 'RED_9_1', color: 'RED', value: '9' }],
    });

    const drawRes = applyMove(state, { type: 'DRAW_CARD', playerId: 'p0' });
    expect(drawRes.ok).toBe(true);
    if (!drawRes.ok) return;

    // Turn stays on p0 with drawnPlayableCardId set
    expect(drawRes.state.currentPlayerIndex).toBe(0);
    expect(drawRes.state.drawnPlayableCardId).toBe('RED_9_1');

    // Option A: Pass turn
    const passRes = applyMove(drawRes.state, { type: 'PASS_TURN', playerId: 'p0' });
    expect(passRes.ok).toBe(true);
    if (!passRes.ok) return;
    expect(passRes.state.currentPlayerIndex).toBe(1);
    expect(passRes.state.drawnPlayableCardId).toBeNull();

    // Option B: Play the drawn card immediately
    const playRes = applyMove(drawRes.state, {
      type: 'PLAY_CARD',
      playerId: 'p0',
      cardId: 'RED_9_1',
    });
    expect(playRes.ok).toBe(true);
    if (!playRes.ok) return;
    expect(playRes.state.currentPlayerIndex).toBe(1);
    expect(playRes.state.drawnPlayableCardId).toBeNull();
  });

  test('auto-reshuffles discard pile when draw pile is empty', () => {
    const state = makeState({
      drawPile: [],
      discardPile: [
        { id: 'YELLOW_1_1', color: 'YELLOW', value: '1' },
        { id: 'YELLOW_2_1', color: 'YELLOW', value: '2' },
        { id: 'RED_5_1', color: 'RED', value: '5' },
      ],
    });

    const res = applyMove(state, { type: 'DRAW_CARD', playerId: 'p0' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.events).toContainEqual({ type: 'DECK_RESHUFFLED', cardCount: 2 });
    expect(res.state.discardPile).toEqual([{ id: 'RED_5_1', color: 'RED', value: '5' }]);
    expect(res.state.drawPile).toHaveLength(1);
    expect(res.state.players[0]!.hand).toHaveLength(3);
  });

  test('Last Card call protects player; Catch gives +2 penalty if not called', () => {
    const state = makeState({
      players: [
        makePlayer('p0', 0, [{ id: 'RED_7_1', color: 'RED', value: '7' }]),
        makePlayer('p1', 1, [
          { id: 'BLUE_2_1', color: 'BLUE', value: '2' },
          { id: 'GREEN_2_1', color: 'GREEN', value: '2' },
        ]),
      ],
    });

    // If p1 catches p0 before p0 calls -> p0 draws 2!
    const caught = applyMove(state, {
      type: 'CATCH_LAST_CARD',
      playerId: 'p1',
      targetPlayerId: 'p0',
    });
    expect(caught.ok).toBe(true);
    if (!caught.ok) return;
    expect(caught.state.players[0]!.hand).toHaveLength(3);
    expect(caught.events).toContainEqual({
      type: 'LAST_CARD_CAUGHT',
      catcherId: 'p1',
      targetPlayerId: 'p0',
    });

    // If p0 calls first -> p1 can no longer catch p0
    const called = applyMove(state, { type: 'CALL_LAST_CARD', playerId: 'p0' });
    expect(called.ok).toBe(true);
    if (!called.ok) return;
    expect(called.state.players[0]!.calledLastCard).toBe(true);

    const lateCatch = applyMove(called.state, {
      type: 'CATCH_LAST_CARD',
      playerId: 'p1',
      targetPlayerId: 'p0',
    });
    expect(lateCatch).toMatchObject({ ok: false, error: 'CANNOT_CATCH_PLAYER' });
  });

  test('2v2 Team Mode declares winningTeam when either partner empties their hand', () => {
    const state = makeState({
      mode: 'TEAM_2V2',
      players: [
        makePlayer('p0', 0, [{ id: 'RED_7_1', color: 'RED', value: '7' }], { team: 0 }),
        makePlayer('p1', 1, [{ id: 'WILD_1', color: 'WILD', value: 'WILD' }], { team: 1 }),
        makePlayer('p2', 2, [{ id: 'GREEN_3_1', color: 'GREEN', value: '3' }], { team: 0 }),
        makePlayer('p3', 3, [{ id: 'BLUE_SKIP_1', color: 'BLUE', value: 'SKIP' }], { team: 1 }),
      ],
    });

    const res = applyMove(state, { type: 'PLAY_CARD', playerId: 'p0', cardId: 'RED_7_1' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.status).toBe('FINISHED');
    expect(res.state.winnerId).toBe('p0');
    expect(res.state.winningTeam).toBe(0);
    expect(res.state.roundScores).toEqual({
      p0: 0,
      p1: 50,
      p2: 3,
      p3: 20,
    });
    expect(res.events).toContainEqual({ type: 'GAME_WON', winnerId: 'p0', winningTeam: 0 });
  });
});

