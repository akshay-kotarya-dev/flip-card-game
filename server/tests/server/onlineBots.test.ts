import { runOnlineBotGames } from '../../src/bots/onlineBots';

describe('4-bot live WebSocket integration', () => {
  test('4 bots finish 25 full games over WebSockets with reconnects and cheat rejections', async () => {
    const summary = await runOnlineBotGames(25);
    expect(summary.gamesFinished).toBe(25);
    expect(summary.reconnectsVerified).toBe(25);
    expect(summary.cheatsRejected).toBe(25);
    expect(summary.totalTurns).toBeGreaterThan(25);
  }, 30_000);
});

