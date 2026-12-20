import { createGame } from '../../src/engine/setup';

const FOUR_PLAYERS = [
  { id: 'p0', name: 'Akshay' },
  { id: 'p1', name: 'Diya' },
  { id: 'p2', name: 'Rahul' },
  { id: 'p3', name: 'Sara' },
];

describe('createGame (setup & dealing)', () => {
  test('deals 7 cards to each of 4 players and preserves all 108 unique cards', () => {
    const state = createGame({ players: FOUR_PLAYERS, seed: 42 });

    expect(state.status).toBe('PLAYING');
    expect(state.mode).toBe('CLASSIC');
    expect(state.currentPlayerIndex).toBe(0);
    expect(state.direction).toBe(1);
    expect(state.players).toHaveLength(4);

    for (const player of state.players) {
      expect(player.hand).toHaveLength(7);
      expect(player.team).toBeNull();
      expect(player.calledLastCard).toBe(false);
    }

    // 28 dealt + 1 discard + 79 drawPile = 108 total cards
    expect(state.discardPile).toHaveLength(1);
    expect(state.drawPile).toHaveLength(79);

    const startingCard = state.discardPile[0]!;
    expect(startingCard.color).not.toBe('WILD');
    expect(state.activeColor).toBe(startingCard.color);
    expect(Number(startingCard.value)).toBeGreaterThanOrEqual(0);
    expect(Number(startingCard.value)).toBeLessThanOrEqual(9);

    const allIds = [
      ...state.players.flatMap((p) => p.hand.map((c) => c.id)),
      ...state.discardPile.map((c) => c.id),
      ...state.drawPile.map((c) => c.id),
    ];
    expect(allIds).toHaveLength(108);
    expect(new Set(allIds).size).toBe(108);
  });

  test('assigns opposite seats to same team in TEAM_2V2 mode', () => {
    const state = createGame({
      players: FOUR_PLAYERS,
      seed: 99,
      mode: 'TEAM_2V2',
      houseRules: { stackDraw2: true, turnTimerSec: 15 },
    });

    expect(state.mode).toBe('TEAM_2V2');
    expect(state.players[0]!.team).toBe(0);
    expect(state.players[2]!.team).toBe(0);
    expect(state.players[1]!.team).toBe(1);
    expect(state.players[3]!.team).toBe(1);
    expect(state.houseRules.stackDraw2).toBe(true);
    expect(state.houseRules.turnTimerSec).toBe(15);
  });

  test('is 100% deterministic for the same seed', () => {
    const a = createGame({ players: FOUR_PLAYERS, seed: 777 });
    const b = createGame({ players: FOUR_PLAYERS, seed: 777 });
    expect(a).toEqual(b);
  });

  test('validates player count and unique player IDs', () => {
    expect(() => createGame({ players: [{ id: 'p0', name: 'Solo' }], seed: 1 })).toThrow(
      '2 to 4 players',
    );
    expect(() =>
      createGame({
        players: [...FOUR_PLAYERS, { id: 'p4', name: 'Extra' }],
        seed: 1,
      }),
    ).toThrow('2 to 4 players');
    expect(() =>
      createGame({
        players: FOUR_PLAYERS.slice(0, 2),
        seed: 1,
        mode: 'TEAM_2V2',
      }),
    ).toThrow('exactly 4 players');
    expect(() =>
      createGame({
        players: [
          { id: 'dup', name: 'A' },
          { id: 'dup', name: 'B' },
        ],
        seed: 1,
      }),
    ).toThrow('unique');
  });
});

