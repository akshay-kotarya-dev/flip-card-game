import { createGame, GameState } from '../../src/engine';
import { generatePictureCode, PICTURE_ANIMALS, PICTURE_SYMBOLS } from '../../src/server/protocol';
import { sanitizeGameStateForPlayer } from '../../src/server/sanitizer';

const PLAYERS = [
  { id: 'p0', name: 'Akshay' },
  { id: 'p1', name: 'Diya' },
  { id: 'p2', name: 'Rahul' },
  { id: 'p3', name: 'Sara' },
];

describe('anti-cheat state sanitizer & protocol helpers', () => {
  test('never leaks opponents hands, drawPile cards, or rngState while PLAYING', () => {
    const state = createGame({ players: PLAYERS, seed: 42 });
    const viewForP0 = sanitizeGameStateForPlayer(state, 'p0', {
      p0: true,
      p1: true,
      p2: false,
      p3: true,
    });

    // Viewer sees their own exact 7 cards
    expect(viewForP0.myPlayerId).toBe('p0');
    expect(viewForP0.myHand).toEqual(state.players[0]!.hand);
    expect(viewForP0.drawPileCount).toBe(state.drawPile.length);
    expect(viewForP0.players.find((p) => p.id === 'p2')?.connected).toBe(false);

    // Serialize the entire payload sent over the wire and verify ZERO secret card IDs exist
    const wireJson = JSON.stringify(viewForP0);
    expect(wireJson).not.toContain('rngState');
    expect(wireJson).not.toContain('revealedHand');

    // No opponent card ID may appear anywhere in p0's payload
    for (const opponent of state.players.slice(1)) {
      for (const card of opponent.hand) {
        expect(wireJson).not.toContain(`"${card.id}"`);
      }
    }

    // No drawPile card ID may appear anywhere in p0's payload
    for (const card of state.drawPile) {
      expect(wireJson).not.toContain(`"${card.id}"`);
    }
  });

  test('computes playableCardIds only for the active turn player', () => {
    const state = createGame({ players: PLAYERS, seed: 42 });
    const viewP0 = sanitizeGameStateForPlayer(state, 'p0', {});
    const viewP1 = sanitizeGameStateForPlayer(state, 'p1', {});

    // It is p0's turn -> p1 gets empty playableCardIds
    expect(viewP0.currentTurnPlayerId).toBe('p0');
    expect(viewP1.playableCardIds).toEqual([]);
  });

  test('reveals all remaining hands once status === FINISHED', () => {
    const base = createGame({ players: PLAYERS, seed: 42 });
    const finished: GameState = {
      ...base,
      status: 'FINISHED',
      winnerId: 'p0',
      players: base.players.map((p, idx) => (idx === 0 ? { ...p, hand: [] } : p)),
    };

    const view = sanitizeGameStateForPlayer(finished, 'p0', {});
    expect(view.players[0]!.revealedHand).toEqual([]);
    expect(view.players[1]!.revealedHand).toEqual(base.players[1]!.hand);
  });

  test('generatePictureCode returns a kid-friendly animal-symbol code', () => {
    const code = generatePictureCode(() => 0);
    expect(code).toBe(`${PICTURE_ANIMALS[0]}-${PICTURE_SYMBOLS[0]}`);
  });
});

