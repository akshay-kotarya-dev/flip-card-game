import {
  applyMove,
  createGame,
  DEFAULT_HOUSE_RULES,
  GameEvent,
  GameMode,
  GameState,
  HouseRules,
  Move,
  TeamId,
} from '../engine';
import {
  ClientMessage,
  generatePictureCode,
  LobbyPlayerView,
  ServerErrorCode,
  ServerMessage,
} from './protocol';
import { sanitizeGameStateForPlayer } from './sanitizer';

export interface LobbyPlayerRecord {
  readonly id: string;
  readonly name: string;
  readonly avatarId: string;
  connected: boolean;
}

export interface SequencedEvents {
  readonly seq: number;
  readonly events: readonly GameEvent[];
}

export interface RoomRecord {
  readonly roomCode: string;
  readonly hostId: string;
  readonly mode: GameMode;
  readonly houseRules: HouseRules;
  status: 'WAITING' | 'PLAYING' | 'FINISHED';
  readonly lobbyPlayers: LobbyPlayerRecord[];
  gameState: GameState | null;
  seq: number;
  readonly eventHistory: SequencedEvents[];
  startedAt: number | null;
  turnEndsAt: number | null;
}

export interface FinishedMatchRecord {
  readonly roomCode: string;
  readonly mode: GameMode;
  readonly winnerId: string;
  readonly winningTeam: TeamId | null;
  readonly totalTurns: number;
  readonly durationSec: number;
  readonly finishedAt: number;
  readonly players: readonly {
    readonly playerId: string;
    readonly name: string;
    readonly seat: number;
    readonly team: TeamId | null;
    readonly score: number;
  }[];
}

export type MessageSender = (playerId: string, message: ServerMessage) => void;

export interface RoomManagerOptions {
  readonly sendToPlayer: MessageSender;
  readonly onRoomUpdated?: (room: RoomRecord) => void | Promise<void>;
  readonly onMatchFinished?: (match: FinishedMatchRecord) => void | Promise<void>;
  readonly randomFn?: () => number;
  readonly nowFn?: () => number;
}

const MAX_PLAYERS = 4;
const MAX_EVENT_HISTORY = 100;

/**
 * Authoritative Online Referee for FLIP.
 * Manages rooms, picture codes, moves (via Level 1 rules engine),
 * turn timers, disconnects, and seq-based reconnect catch-up.
 *
 * Transport-agnostic: talks to players via `sendToPlayer`, so it works
 * cleanly with WebSockets (wsServer.ts) and instant unit tests.
 */
export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly playerRoom = new Map<string, string>();
  private readonly turnTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private readonly sendToPlayer: MessageSender;
  private readonly onRoomUpdated?: (room: RoomRecord) => void | Promise<void>;
  private readonly onMatchFinished?: (match: FinishedMatchRecord) => void | Promise<void>;
  private readonly randomFn: () => number;
  private readonly nowFn: () => number;

  constructor(options: RoomManagerOptions) {
    this.sendToPlayer = options.sendToPlayer;
    this.onRoomUpdated = options.onRoomUpdated;
    this.onMatchFinished = options.onMatchFinished;
    this.randomFn = options.randomFn ?? Math.random;
    this.nowFn = options.nowFn ?? Date.now;
  }

  public getRoom(roomCode: string): RoomRecord | undefined {
    return this.rooms.get(roomCode.toLowerCase());
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }

  public dispose(): void {
    for (const timer of this.turnTimers.values()) {
      clearTimeout(timer);
    }
    this.turnTimers.clear();
  }

  public handleMessage(msg: ClientMessage): void {
    switch (msg.type) {
      case 'PING':
        return;
      case 'CREATE_ROOM':
        this.handleCreateRoom(msg);
        return;
      case 'JOIN_ROOM':
        this.handleJoinRoom(msg);
        return;
      case 'START_GAME':
        this.handleStartGame(msg);
        return;
      case 'SYNC_REQUEST':
        this.handleSyncRequest(msg);
        return;
      case 'PLAY_CARD':
      case 'DRAW_CARD':
      case 'PASS_TURN':
      case 'CALL_LAST_CARD':
      case 'CATCH_LAST_CARD':
        this.handleGameMove(msg);
        return;
    }
  }

  public handleDisconnect(playerId: string): void {
    const roomCode = this.playerRoom.get(playerId);
    if (!roomCode) return;

    const room = this.rooms.get(roomCode);
    if (!room) return;

    const player = room.lobbyPlayers.find((p) => p.id === playerId);
    if (!player || !player.connected) return;

    player.connected = false;
    room.seq += 1;

    if (room.status === 'WAITING') {
      this.broadcastLobby(room);
    } else if (room.gameState) {
      this.broadcastGameState(room, []);
    }
    void this.onRoomUpdated?.(room);
  }

  private sendError(playerId: string, code: ServerErrorCode, message: string): void {
    this.sendToPlayer(playerId, { type: 'ERROR', code, message });
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      const code = generatePictureCode(this.randomFn);
      if (!this.rooms.has(code)) return code;
    }
    // Fallback if all base picture combinations are occupied
    let suffix = Math.floor(this.randomFn() * 900 + 100);
    for (let attempt = 0; attempt < 10_000; attempt++) {
      const code = `${generatePictureCode(this.randomFn)}-${suffix}`;
      if (!this.rooms.has(code)) return code;
      suffix += 1;
    }
    return `room-${Date.now()}-${this.rooms.size}`;
  }

  private handleCreateRoom(msg: Extract<ClientMessage, { type: 'CREATE_ROOM' }>): void {
    const roomCode = this.generateUniqueRoomCode();
    const mode: GameMode = msg.mode ?? 'CLASSIC';
    const houseRules: HouseRules = { ...DEFAULT_HOUSE_RULES, ...msg.houseRules };

    const room: RoomRecord = {
      roomCode,
      hostId: msg.playerId,
      mode,
      houseRules,
      status: 'WAITING',
      lobbyPlayers: [
        {
          id: msg.playerId,
          name: msg.playerName,
          avatarId: msg.avatarId ?? 'lion',
          connected: true,
        },
      ],
      gameState: null,
      seq: 1,
      eventHistory: [],
      startedAt: null,
      turnEndsAt: null,
    };

    this.rooms.set(roomCode, room);
    this.playerRoom.set(msg.playerId, roomCode);

    this.sendToPlayer(msg.playerId, {
      type: 'ROOM_CREATED',
      roomCode,
      playerId: msg.playerId,
    });
    this.broadcastLobby(room);
    void this.onRoomUpdated?.(room);
  }

  private handleJoinRoom(msg: Extract<ClientMessage, { type: 'JOIN_ROOM' }>): void {
    const code = msg.roomCode.toLowerCase();
    const room = this.rooms.get(code);
    if (!room) {
      this.sendError(msg.playerId, 'ROOM_NOT_FOUND', `Room "${msg.roomCode}" does not exist`);
      return;
    }

    // Rejoining an existing seat cleanly restores connection
    const existing = room.lobbyPlayers.find((p) => p.id === msg.playerId);
    if (existing) {
      existing.connected = true;
      this.playerRoom.set(msg.playerId, code);
      room.seq += 1;
      if (room.status === 'WAITING') {
        this.broadcastLobby(room);
      } else if (room.gameState) {
        this.broadcastGameState(room, []);
      }
      void this.onRoomUpdated?.(room);
      return;
    }

    if (room.status !== 'WAITING') {
      this.sendError(msg.playerId, 'ROOM_ALREADY_STARTED', 'Game has already started');
      return;
    }

    if (room.lobbyPlayers.length >= MAX_PLAYERS) {
      this.sendError(msg.playerId, 'ROOM_FULL', 'Room is full (max 4 players)');
      return;
    }

    room.lobbyPlayers.push({
      id: msg.playerId,
      name: msg.playerName,
      avatarId: msg.avatarId ?? 'panda',
      connected: true,
    });
    this.playerRoom.set(msg.playerId, code);
    room.seq += 1;

    this.broadcastLobby(room);
    void this.onRoomUpdated?.(room);
  }

  private handleStartGame(msg: Extract<ClientMessage, { type: 'START_GAME' }>): void {
    const room = this.rooms.get(msg.roomCode.toLowerCase());
    if (!room) {
      this.sendError(msg.playerId, 'ROOM_NOT_FOUND', `Room "${msg.roomCode}" does not exist`);
      return;
    }

    if (room.hostId !== msg.playerId) {
      this.sendError(msg.playerId, 'ONLY_HOST_CAN_START', 'Only the room host can start the game');
      return;
    }

    if (room.status !== 'WAITING') {
      this.sendError(msg.playerId, 'ROOM_ALREADY_STARTED', 'Game has already started');
      return;
    }

    if (room.lobbyPlayers.length < 2) {
      this.sendError(msg.playerId, 'NOT_ENOUGH_PLAYERS', 'Need at least 2 players to start');
      return;
    }

    if (room.mode === 'TEAM_2V2' && room.lobbyPlayers.length !== 4) {
      this.sendError(
        msg.playerId,
        'INVALID_PLAYER_COUNT',
        'TEAM_2V2 mode requires exactly 4 players',
      );
      return;
    }

    const seed = msg.seed ?? Math.floor(this.randomFn() * 0xffffffff);
    room.gameState = createGame({
      players: room.lobbyPlayers.map((p) => ({ id: p.id, name: p.name })),
      seed,
      mode: room.mode,
      houseRules: room.houseRules,
    });
    room.status = 'PLAYING';
    room.startedAt = this.nowFn();
    room.seq += 1;

    this.scheduleTurnTimer(room);
    this.broadcastGameState(room, []);
    void this.onRoomUpdated?.(room);
  }

  private handleGameMove(
    msg: Extract<
      ClientMessage,
      { type: 'PLAY_CARD' | 'DRAW_CARD' | 'PASS_TURN' | 'CALL_LAST_CARD' | 'CATCH_LAST_CARD' }
    >,
  ): void {
    const room = this.rooms.get(msg.roomCode.toLowerCase());
    if (!room || !room.gameState) {
      this.sendError(msg.playerId, 'ROOM_NOT_FOUND', `Active game "${msg.roomCode}" not found`);
      return;
    }

    const move = this.toEngineMove(msg);
    const result = applyMove(room.gameState, move);
    if (!result.ok) {
      // Anti-cheat: illegal moves get rejected with ERROR sent ONLY to the offending player
      this.sendError(msg.playerId, result.error, result.message);
      return;
    }

    this.commitEngineResult(room, result.state, result.events);
  }

  private handleSyncRequest(msg: Extract<ClientMessage, { type: 'SYNC_REQUEST' }>): void {
    const room = this.rooms.get(msg.roomCode.toLowerCase());
    if (!room) {
      this.sendError(msg.playerId, 'ROOM_NOT_FOUND', `Room "${msg.roomCode}" does not exist`);
      return;
    }

    const player = room.lobbyPlayers.find((p) => p.id === msg.playerId);
    if (!player) {
      this.sendError(msg.playerId, 'PLAYER_NOT_FOUND', 'You are not a member of this room');
      return;
    }

    // Re-mark player as connected on sync
    const wasDisconnected = !player.connected;
    player.connected = true;
    this.playerRoom.set(msg.playerId, room.roomCode);

    if (room.status === 'WAITING' || !room.gameState) {
      this.broadcastLobby(room);
      return;
    }

    // Collect any events missed since msg.lastSeq so client can catch up cleanly
    const missedEvents = room.eventHistory
      .filter((entry) => entry.seq > msg.lastSeq)
      .flatMap((entry) => entry.events);

    const connectedMap = this.getConnectedMap(room);
    this.sendToPlayer(msg.playerId, {
      type: 'GAME_STATE',
      seq: room.seq,
      roomCode: room.roomCode,
      payload: sanitizeGameStateForPlayer(
        room.gameState,
        msg.playerId,
        connectedMap,
        room.turnEndsAt,
      ),
      events: missedEvents,
    });

    // Notify other players that this player is back online
    if (wasDisconnected) {
      room.seq += 1;
      this.broadcastGameState(room, []);
      void this.onRoomUpdated?.(room);
    }
  }

  private commitEngineResult(
    room: RoomRecord,
    newState: GameState,
    events: readonly GameEvent[],
  ): void {
    room.gameState = newState;
    room.seq += 1;
    room.eventHistory.push({ seq: room.seq, events });
    if (room.eventHistory.length > MAX_EVENT_HISTORY) {
      room.eventHistory.shift();
    }

    if (newState.status === 'FINISHED') {
      room.status = 'FINISHED';
      this.clearTurnTimer(room.roomCode);
      room.turnEndsAt = null;
      this.broadcastGameState(room, events);
      void this.onRoomUpdated?.(room);

      if (newState.winnerId) {
        const now = this.nowFn();
        const durationSec = room.startedAt ? Math.max(0, Math.round((now - room.startedAt) / 1000)) : 0;
        void this.onMatchFinished?.({
          roomCode: room.roomCode,
          mode: newState.mode,
          winnerId: newState.winnerId,
          winningTeam: newState.winningTeam,
          totalTurns: newState.turnCount,
          durationSec,
          finishedAt: now,
          players: newState.players.map((p) => ({
            playerId: p.id,
            name: p.name,
            seat: p.seat,
            team: p.team,
            score: newState.roundScores[p.id] ?? 0,
          })),
        });
      }
      return;
    }

    this.scheduleTurnTimer(room);
    this.broadcastGameState(room, events);
    void this.onRoomUpdated?.(room);
  }

  private scheduleTurnTimer(room: RoomRecord): void {
    this.clearTurnTimer(room.roomCode);

    const timerSec = room.houseRules.turnTimerSec;
    if (timerSec <= 0 || room.status !== 'PLAYING' || !room.gameState) {
      room.turnEndsAt = null;
      return;
    }

    const expectedSeq = room.seq;
    room.turnEndsAt = this.nowFn() + timerSec * 1000;

    const timer = setTimeout(() => {
      if (room.status !== 'PLAYING' || !room.gameState || room.seq !== expectedSeq) return;
      const current = room.gameState.players[room.gameState.currentPlayerIndex];
      if (!current) return;

      const autoMove: Move =
        room.gameState.drawnPlayableCardId !== null
          ? { type: 'PASS_TURN', playerId: current.id }
          : { type: 'DRAW_CARD', playerId: current.id };

      const res = applyMove(room.gameState, autoMove);
      if (res.ok) {
        this.commitEngineResult(room, res.state, res.events);
      }
    }, timerSec * 1000);

    this.turnTimers.set(room.roomCode, timer);
  }

  private clearTurnTimer(roomCode: string): void {
    const existing = this.turnTimers.get(roomCode);
    if (existing) {
      clearTimeout(existing);
      this.turnTimers.delete(roomCode);
    }
  }

  private getConnectedMap(room: RoomRecord): Record<string, boolean> {
    const map: Record<string, boolean> = {};
    for (const p of room.lobbyPlayers) {
      map[p.id] = p.connected;
    }
    return map;
  }

  private broadcastLobby(room: RoomRecord): void {
    const players: LobbyPlayerView[] = room.lobbyPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      avatarId: p.avatarId,
      isHost: p.id === room.hostId,
      connected: p.connected,
    }));

    const message: ServerMessage = {
      type: 'LOBBY_STATE',
      seq: room.seq,
      payload: {
        roomCode: room.roomCode,
        hostId: room.hostId,
        mode: room.mode,
        houseRules: room.houseRules,
        status: room.status,
        players,
      },
    };

    for (const p of room.lobbyPlayers) {
      if (p.connected) {
        this.sendToPlayer(p.id, message);
      }
    }
  }

  private broadcastGameState(room: RoomRecord, events: readonly GameEvent[]): void {
    if (!room.gameState) return;
    const connectedMap = this.getConnectedMap(room);

    for (const p of room.lobbyPlayers) {
      if (!p.connected) continue;
      this.sendToPlayer(p.id, {
        type: 'GAME_STATE',
        seq: room.seq,
        roomCode: room.roomCode,
        payload: sanitizeGameStateForPlayer(room.gameState, p.id, connectedMap, room.turnEndsAt),
        events,
      });
    }
  }

  private toEngineMove(
    msg: Extract<
      ClientMessage,
      { type: 'PLAY_CARD' | 'DRAW_CARD' | 'PASS_TURN' | 'CALL_LAST_CARD' | 'CATCH_LAST_CARD' }
    >,
  ): Move {
    switch (msg.type) {
      case 'PLAY_CARD':
        return {
          type: 'PLAY_CARD',
          playerId: msg.playerId,
          cardId: msg.cardId,
          ...(msg.chosenColor !== undefined ? { chosenColor: msg.chosenColor } : {}),
        };
      case 'DRAW_CARD':
        return { type: 'DRAW_CARD', playerId: msg.playerId };
      case 'PASS_TURN':
        return { type: 'PASS_TURN', playerId: msg.playerId };
      case 'CALL_LAST_CARD':
        return { type: 'CALL_LAST_CARD', playerId: msg.playerId };
      case 'CATCH_LAST_CARD':
        return {
          type: 'CATCH_LAST_CARD',
          playerId: msg.playerId,
          targetPlayerId: msg.targetPlayerId,
        };
    }
  }
}

