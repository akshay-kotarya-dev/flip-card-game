import http from 'http';
import WebSocket from 'ws';
import { ClientMessage, ServerMessage } from '../../src/server/protocol';
import { RunningGameServer, startGameServer } from '../../src/server/wsServer';

function httpGetJson(url: string): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: JSON.parse(data) as Record<string, unknown>,
          });
        });
      })
      .on('error', reject);
  });
}

interface TestClient {
  readonly ws: WebSocket;
  readonly send: (msg: ClientMessage | string) => void;
  readonly nextMessage: <T extends ServerMessage['type']>(
    expectedType: T,
  ) => Promise<Extract<ServerMessage, { type: T }>>;
  readonly close: () => Promise<void>;
}

async function connectClient(port: number): Promise<TestClient> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const queue: ServerMessage[] = [];
  const waiters: Array<{
    type: ServerMessage['type'];
    resolve: (msg: ServerMessage) => void;
  }> = [];

  ws.on('message', (raw) => {
    const parsed = JSON.parse(raw.toString()) as ServerMessage;
    const waiterIdx = waiters.findIndex((w) => w.type === parsed.type);
    if (waiterIdx !== -1) {
      const [waiter] = waiters.splice(waiterIdx, 1);
      waiter!.resolve(parsed);
      return;
    }
    queue.push(parsed);
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  return {
    ws,
    send: (msg) => {
      ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    },
    nextMessage: <T extends ServerMessage['type']>(expectedType: T) => {
      const queuedIdx = queue.findIndex((m) => m.type === expectedType);
      if (queuedIdx !== -1) {
        const [found] = queue.splice(queuedIdx, 1);
        return Promise.resolve(found as Extract<ServerMessage, { type: T }>);
      }
      return new Promise<Extract<ServerMessage, { type: T }>>((resolve) => {
        waiters.push({
          type: expectedType,
          resolve: (m) => resolve(m as Extract<ServerMessage, { type: T }>),
        });
      });
    },
    close: () =>
      new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        ws.once('close', () => resolve());
        ws.close();
      }),
  };
}

describe('wsServer (HTTP + live WebSockets)', () => {
  let server: RunningGameServer;

  beforeEach(async () => {
    server = await startGameServer({
      host: '127.0.0.1',
      port: 0,
      randomFn: () => 0,
    });
  });

  afterEach(async () => {
    await server.close();
  });

  test('serves GET /health and GET /api/rooms/:roomCode', async () => {
    const health = await httpGetJson(`http://127.0.0.1:${server.port}/health`);
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', activeRooms: 0 });

    const missing = await httpGetJson(`http://127.0.0.1:${server.port}/api/rooms/lion-star`);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ exists: false });

    const c0 = await connectClient(server.port);
    c0.send({ type: 'CREATE_ROOM', playerId: 'p0', playerName: 'Akshay' });
    const created = await c0.nextMessage('ROOM_CREATED');
    expect(created.roomCode).toBe('lion-star');

    const exists = await httpGetJson(`http://127.0.0.1:${server.port}/api/rooms/lion-star`);
    expect(exists.status).toBe(200);
    expect(exists.body).toEqual({
      exists: true,
      roomCode: 'lion-star',
      mode: 'CLASSIC',
      players: 1,
      maxPlayers: 4,
      status: 'WAITING',
    });

    await c0.close();
  });

  test('handles PING/PONG and rejects malformed JSON safely', async () => {
    const c = await connectClient(server.port);

    c.send('{not valid json');
    const err = await c.nextMessage('ERROR');
    expect(err.code).toBe('INVALID_MESSAGE');

    c.send({ type: 'PING' });
    const pong = await c.nextMessage('PONG');
    expect(pong).toEqual({ type: 'PONG' });

    await c.close();
  });

  test('runs live 2-player game, rejects illegal move, and reconnects cleanly via SYNC_REQUEST', async () => {
    const p0 = await connectClient(server.port);
    const p1 = await connectClient(server.port);

    p0.send({ type: 'CREATE_ROOM', playerId: 'p0', playerName: 'Akshay' });
    const created = await p0.nextMessage('ROOM_CREATED');
    await p0.nextMessage('LOBBY_STATE');

    p1.send({
      type: 'JOIN_ROOM',
      roomCode: created.roomCode,
      playerId: 'p1',
      playerName: 'Diya',
    });
    await p0.nextMessage('LOBBY_STATE');
    await p1.nextMessage('LOBBY_STATE');

    p0.send({ type: 'START_GAME', roomCode: created.roomCode, playerId: 'p0', seed: 42 });
    const start0 = await p0.nextMessage('GAME_STATE');
    const start1 = await p1.nextMessage('GAME_STATE');
    expect(start0.payload.myHand).toHaveLength(7);
    expect(start1.payload.myHand).toHaveLength(7);

    // p1 tries to play out of turn -> rejected
    p1.send({
      type: 'PLAY_CARD',
      roomCode: created.roomCode,
      playerId: 'p1',
      cardId: start1.payload.myHand[0]!.id,
    });
    const cheatErr = await p1.nextMessage('ERROR');
    expect(cheatErr.code).toBe('NOT_YOUR_TURN');

    // p1 disconnects mid-game
    await p1.close();
    const afterDrop = await p0.nextMessage('GAME_STATE');
    expect(afterDrop.payload.players.find((p) => p.id === 'p1')?.connected).toBe(false);

    // p0 takes a turn while p1 is away
    p0.send({ type: 'DRAW_CARD', roomCode: created.roomCode, playerId: 'p0' });
    await p0.nextMessage('GAME_STATE');

    // p1 reconnects on a fresh socket and syncs from start1.seq
    const p1Reconnected = await connectClient(server.port);
    p1Reconnected.send({
      type: 'SYNC_REQUEST',
      roomCode: created.roomCode,
      playerId: 'p1',
      lastSeq: start1.seq,
    });
    const synced = await p1Reconnected.nextMessage('GAME_STATE');
    expect(synced.seq).toBeGreaterThan(start1.seq);
    expect(synced.payload.players.find((p) => p.id === 'p1')?.connected).toBe(true);
    expect(synced.payload.myHand).toHaveLength(7);

    await p0.close();
    await p1Reconnected.close();
  });
});

