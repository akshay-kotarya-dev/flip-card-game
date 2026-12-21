import Redis from 'ioredis';
import { RoomRecord } from '../roomManager';

const ROOM_TTL_SECONDS = 2 * 60 * 60; // 2 hours
const ROOM_KEY_PREFIX = 'room:';

export interface RoomStore {
  saveRoom(room: RoomRecord): Promise<void>;
  loadRoom(roomCode: string): Promise<RoomRecord | null>;
  deleteRoom(roomCode: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Minimal Redis client contract so RedisRoomStore can be unit-tested cleanly
 * without requiring a live Redis container.
 */
export interface RedisLike {
  set(key: string, value: string, expiryMode: 'EX', time: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
  quit(): Promise<unknown>;
}

export class InMemoryRoomStore implements RoomStore {
  private readonly store = new Map<string, string>();

  async saveRoom(room: RoomRecord): Promise<void> {
    this.store.set(room.roomCode.toLowerCase(), JSON.stringify(room));
  }

  async loadRoom(roomCode: string): Promise<RoomRecord | null> {
    const raw = this.store.get(roomCode.toLowerCase());
    return raw ? (JSON.parse(raw) as RoomRecord) : null;
  }

  async deleteRoom(roomCode: string): Promise<void> {
    this.store.delete(roomCode.toLowerCase());
  }

  async close(): Promise<void> {
    this.store.clear();
  }
}

/**
 * Redis-backed store for live game rooms (`room:{code}` JSON with 2-hour TTL).
 * Keeps hot game state in RAM for sub-millisecond reads/writes.
 */
export class RedisRoomStore implements RoomStore {
  private readonly client: RedisLike;

  constructor(redisUrlOrClient: string | RedisLike) {
    this.client =
      typeof redisUrlOrClient === 'string'
        ? new Redis(redisUrlOrClient)
        : redisUrlOrClient;
  }

  private key(roomCode: string): string {
    return `${ROOM_KEY_PREFIX}${roomCode.toLowerCase()}`;
  }

  async saveRoom(room: RoomRecord): Promise<void> {
    await this.client.set(this.key(room.roomCode), JSON.stringify(room), 'EX', ROOM_TTL_SECONDS);
  }

  async loadRoom(roomCode: string): Promise<RoomRecord | null> {
    const raw = await this.client.get(this.key(roomCode));
    return raw ? (JSON.parse(raw) as RoomRecord) : null;
  }

  async deleteRoom(roomCode: string): Promise<void> {
    await this.client.del(this.key(roomCode));
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}

