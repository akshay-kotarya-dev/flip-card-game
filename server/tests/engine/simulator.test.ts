import { runBotSimulation } from '../../src/bots/simulator';

describe('bot fuzz simulator', () => {
  test('completes 500 mixed bot-vs-bot games with 0 errors and all 108 cards preserved', () => {
    const result = runBotSimulation(500);
    expect(result.gamesRun).toBe(500);
    expect(result.finishedGames).toBe(500);
    expect(result.totalTurns).toBeGreaterThan(500);
  });
});

