import { Pool, PoolClient } from 'pg';
import { FinishedMatchRecord } from '../roomManager';

export interface MatchStore {
  init(): Promise<void>;
  saveMatch(match: FinishedMatchRecord): Promise<void>;
  getRecentMatches(limit?: number): Promise<FinishedMatchRecord[]>;
  close(): Promise<void>;
}

/**
 * Minimal Postgres pool contract so PostgresMatchStore can be unit-tested
 * cleanly without requiring a live Postgres container.
 */
export interface PgClientLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

export class InMemoryMatchStore implements MatchStore {
  private readonly matches: FinishedMatchRecord[] = [];

  async init(): Promise<void> {
    // No schema needed for in-memory store
  }

  async saveMatch(match: FinishedMatchRecord): Promise<void> {
    this.matches.unshift(match);
  }

  async getRecentMatches(limit = 20): Promise<FinishedMatchRecord[]> {
    return this.matches.slice(0, limit);
  }

  async close(): Promise<void> {
    this.matches.length = 0;
  }
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id BIGSERIAL PRIMARY KEY,
  room_code TEXT NOT NULL,
  mode TEXT NOT NULL,
  winner_id TEXT NOT NULL,
  winning_team SMALLINT NULL,
  total_turns INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id),
  seat SMALLINT NOT NULL,
  team SMALLINT NULL,
  score INTEGER NOT NULL,
  PRIMARY KEY (match_id, player_id)
);
`;

/**
 * PostgreSQL-backed permanent history store for finished FLIP matches.
 * Uses a SQL transaction so `matches`, `players`, and `match_players` stay atomic.
 */
export class PostgresMatchStore implements MatchStore {
  private readonly pool: PgPoolLike;

  constructor(databaseUrlOrPool: string | PgPoolLike) {
    this.pool =
      typeof databaseUrlOrPool === 'string'
        ? (new Pool({ connectionString: databaseUrlOrPool }) as unknown as PgPoolLike)
        : databaseUrlOrPool;
  }

  async init(): Promise<void> {
    await this.pool.query(SCHEMA_SQL);
  }

  async saveMatch(match: FinishedMatchRecord): Promise<void> {
    const client: PoolClient | PgClientLike = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const insertMatch = await client.query(
        `INSERT INTO matches (room_code, mode, winner_id, winning_team, total_turns, duration_sec, finished_at)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0))
         RETURNING id`,
        [
          match.roomCode,
          match.mode,
          match.winnerId,
          match.winningTeam,
          match.totalTurns,
          match.durationSec,
          match.finishedAt,
        ],
      );
      const matchId = insertMatch.rows[0]?.id;

      for (const p of match.players) {
        await client.query(
          `INSERT INTO players (id, name, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
          [p.playerId, p.name],
        );

        await client.query(
          `INSERT INTO match_players (match_id, player_id, seat, team, score)
           VALUES ($1, $2, $3, $4, $5)`,
          [matchId, p.playerId, p.seat, p.team, p.score],
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getRecentMatches(limit = 20): Promise<FinishedMatchRecord[]> {
    const res = await this.pool.query(
      `SELECT room_code, mode, winner_id, winning_team, total_turns, duration_sec,
              EXTRACT(EPOCH FROM finished_at) * 1000 AS finished_at_ms
       FROM matches
       ORDER BY finished_at DESC
       LIMIT $1`,
      [limit],
    );

    return res.rows.map((row) => ({
      roomCode: String(row.room_code),
      mode: row.mode as FinishedMatchRecord['mode'],
      winnerId: String(row.winner_id),
      winningTeam: row.winning_team === null ? null : (Number(row.winning_team) as 0 | 1),
      totalTurns: Number(row.total_turns),
      durationSec: Number(row.duration_sec),
      finishedAt: Math.round(Number(row.finished_at_ms)),
      players: [],
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

