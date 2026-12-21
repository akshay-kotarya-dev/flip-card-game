import { DEFAULT_HOUSE_RULES } from '../../src/engine';
import { FinishedMatchRecord, RoomRecord } from '../../src/server/roomManager';
import {
  InMemoryMatchStore,
  PgClientLike,
  PgPoolLike,
  PostgresMatchStore,
} from '../../src/server/storage/matchStore';
import {
  InMemoryRoomStore,
  RedisLike,
  RedisRoomStore,
} from '../../src/server/storage/roomStore';

const SAMPLE_ROOM: RoomRecord = {
  roomCode: 'lion-star',
  hostId: 'p0',
  mode: 'CLASSIC',
  houseRules: DEFAULT_HOUSE_RULES,
  status: 'WAITING',
  lobbyPlayers: [{ id: 'p0', name: 'Akshay', avatarId: 'lion', connected: true }],
  gameState: null,
  seq: 1,
  eventHistory: [],
  startedAt: null,
  turnEndsAt: null,
};

const SAMPLE_MATCH: FinishedMatchRecord = {
  roomCode: 'lion-star',
  mode: 'TEAM_2V2',
  winnerId: 'p0',
  winningTeam: 0,
  totalTurns: 24,
  durationSec: 120,
  finishedAt: 1734220000000,
  players: [
    { playerId: 'p0', name: 'Akshay', seat: 0, team: 0, score: 0 },
    { playerId: 'p1', name: 'Diya', seat: 1, team: 1, score: 25 },
  ],
};

describe('RoomStore & MatchStore', () => {
  test('InMemoryRoomStore saves, loads, and deletes rooms', async () => {
    const store = new InMemoryRoomStore();
    await store.saveRoom(SAMPLE_ROOM);

    const loaded = await store.loadRoom('LION-STAR');
    expect(loaded).toEqual(SAMPLE_ROOM);

    await store.deleteRoom('lion-star');
    expect(await store.loadRoom('lion-star')).toBeNull();
    await store.close();
  });

  test('RedisRoomStore stores JSON under room:{code} with 2-hour TTL', async () => {
    const calls: unknown[][] = [];
    const data = new Map<string, string>();
    const fakeRedis: RedisLike = {
      set: async (key, value, mode, ttl) => {
        calls.push(['SET', key, mode, ttl]);
        data.set(key, value);
        return 'OK';
      },
      get: async (key) => data.get(key) ?? null,
      del: async (key) => (data.delete(key) ? 1 : 0),
      quit: async () => 'OK',
    };

    const store = new RedisRoomStore(fakeRedis);
    await store.saveRoom(SAMPLE_ROOM);
    expect(calls[0]).toEqual(['SET', 'room:lion-star', 'EX', 7200]);
    expect(await store.loadRoom('lion-star')).toEqual(SAMPLE_ROOM);

    await store.deleteRoom('lion-star');
    expect(await store.loadRoom('lion-star')).toBeNull();
    await store.close();
  });

  test('InMemoryMatchStore stores finished matches in newest-first order', async () => {
    const store = new InMemoryMatchStore();
    await store.init();
    await store.saveMatch(SAMPLE_MATCH);

    const recent = await store.getRecentMatches(5);
    expect(recent).toEqual([SAMPLE_MATCH]);
    await store.close();
  });

  test('PostgresMatchStore creates schema and saves match + players atomically in a transaction', async () => {
    const queries: string[] = [];
    let released = false;

    const fakeClient: PgClientLike = {
      query: async (sql) => {
        queries.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
        if (sql.includes('RETURNING id')) {
          return { rows: [{ id: 42 }] };
        }
        return { rows: [] };
      },
      release: () => {
        released = true;
      },
    };

    const fakePool: PgPoolLike = {
      query: async (sql) => {
        queries.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
        return { rows: [] };
      },
      connect: async () => fakeClient,
      end: async () => {},
    };

    const store = new PostgresMatchStore(fakePool);
    await store.init();
    await store.saveMatch(SAMPLE_MATCH);
    await store.close();

    expect(queries[0]).toBe('CREATE TABLE IF');
    expect(queries).toContain('BEGIN');
    expect(queries).toContain('INSERT INTO matches');
    expect(queries).toContain('INSERT INTO players');
    expect(queries).toContain('INSERT INTO match_players');
    expect(queries).toContain('COMMIT');
    expect(released).toBe(true);
  });

  test('PostgresMatchStore rolls back transaction if an insert fails', async () => {
    const queries: string[] = [];
    let released = false;

    const fakeClient: PgClientLike = {
      query: async (sql) => {
        queries.push(sql.trim());
        if (sql.includes('INSERT INTO match_players')) {
          throw new Error('DB write error');
        }
        if (sql.includes('RETURNING id')) {
          return { rows: [{ id: 7 }] };
        }
        return { rows: [] };
      },
      release: () => {
        released = true;
      },
    };

    const fakePool: PgPoolLike = {
      query: async () => ({ rows: [] }),
      connect: async () => fakeClient,
      end: async () => {},
    };

    const store = new PostgresMatchStore(fakePool);
    await expect(store.saveMatch(SAMPLE_MATCH)).rejects.toThrow('DB write error');
    expect(queries).toContain('ROLLBACK');
    expect(released).toBe(true);
  });
});

