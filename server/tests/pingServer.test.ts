import WebSocket from 'ws';
import { startPingServer } from '../src/server/pingServer';

describe('WebSocket warm-up', () => {
  test('replies PONG when client sends PING', async () => {
    const { wss, port } = await startPingServer();

    const reply = await new Promise<string>((resolve, reject) => {
      const client = new WebSocket(`ws://localhost:${port}`);
      client.on('open', () => {
        client.send(JSON.stringify({ type: 'PING' }));
      });
      client.on('message', (raw) => {
        client.close();
        resolve(raw.toString());
      });
      client.on('error', reject);
    });

    await new Promise<void>((resolve) => wss.close(() => resolve()));
    expect(JSON.parse(reply)).toEqual({ type: 'PONG' });
  });
});
