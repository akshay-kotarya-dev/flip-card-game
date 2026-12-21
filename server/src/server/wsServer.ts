import http, { IncomingMessage, ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { WebSocket, WebSocketServer } from 'ws';
import { ClientMessage, ServerMessage } from './protocol';
import { FinishedMatchRecord, RoomManager, RoomRecord } from './roomManager';

export interface GameServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly onRoomUpdated?: (room: RoomRecord) => void | Promise<void>;
  readonly onMatchFinished?: (match: FinishedMatchRecord) => void | Promise<void>;
  readonly randomFn?: () => number;
  readonly nowFn?: () => number;
}

export interface RunningGameServer {
  readonly server: http.Server;
  readonly wss: WebSocketServer;
  readonly port: number;
  readonly roomManager: RoomManager;
  readonly close: () => Promise<void>;
}

const VALID_CLIENT_TYPES = new Set<ClientMessage['type']>([
  'CREATE_ROOM',
  'JOIN_ROOM',
  'START_GAME',
  'PLAY_CARD',
  'DRAW_CARD',
  'PASS_TURN',
  'CALL_LAST_CARD',
  'CATCH_LAST_CARD',
  'SYNC_REQUEST',
  'PING',
]);

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sendWs(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const candidate = parsed as { type?: unknown };
    if (typeof candidate.type !== 'string') return null;
    if (!VALID_CLIENT_TYPES.has(candidate.type as ClientMessage['type'])) return null;
    return parsed as ClientMessage;
  } catch {
    return null;
  }
}

function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  roomManager: RoomManager,
): void {
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  const pathname = new URL(rawUrl, 'http://localhost').pathname;

  if (method === 'GET' && pathname === '/health') {
    sendJson(res, 200, {
      status: 'ok',
      activeRooms: roomManager.getActiveRoomCount(),
    });
    return;
  }

  if (method === 'GET' && pathname.startsWith('/api/rooms/')) {
    const code = decodeURIComponent(pathname.slice('/api/rooms/'.length)).trim();
    if (!code) {
      sendJson(res, 400, { error: 'ROOM_CODE_REQUIRED' });
      return;
    }

    const room = roomManager.getRoom(code);
    if (!room) {
      sendJson(res, 404, { exists: false });
      return;
    }

    sendJson(res, 200, {
      exists: true,
      roomCode: room.roomCode,
      mode: room.mode,
      players: room.lobbyPlayers.length,
      maxPlayers: 4,
      status: room.status,
    });
    return;
  }

  sendJson(res, 404, { error: 'NOT_FOUND' });
}

/**
 * Starts the combined HTTP + WebSocket game server for FLIP.
 *
 * Endpoints:
 * - GET /health                 -> server health & active room count
 * - GET /api/rooms/:roomCode    -> check room existence & status
 * - WS  /ws                     -> real-time JSON gameplay protocol
 */
export function startGameServer(options: GameServerOptions = {}): Promise<RunningGameServer> {
  const port = options.port ?? 0;
  const host = options.host ?? '0.0.0.0';

  const socketByPlayer = new Map<string, WebSocket>();
  const playerBySocket = new Map<WebSocket, string>();

  const roomManager = new RoomManager({
    sendToPlayer: (playerId, message) => {
      const socket = socketByPlayer.get(playerId);
      if (socket) {
        sendWs(socket, message);
      }
    },
    onRoomUpdated: options.onRoomUpdated,
    onMatchFinished: options.onMatchFinished,
    randomFn: options.randomFn,
    nowFn: options.nowFn,
  });

  const server = http.createServer((req, res) => {
    handleHttpRequest(req, res, roomManager);
  });

  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (socket: WebSocket) => {
    socket.on('message', (raw) => {
      const msg = parseClientMessage(raw.toString());
      if (!msg) {
        sendWs(socket, {
          type: 'ERROR',
          code: 'INVALID_MESSAGE',
          message: 'Message must be valid JSON with a supported "type" field',
        });
        return;
      }

      if (msg.type === 'PING') {
        sendWs(socket, { type: 'PONG' });
        return;
      }

      // Bind this live socket to the player on room entry or reconnect
      if (
        msg.type === 'CREATE_ROOM' ||
        msg.type === 'JOIN_ROOM' ||
        msg.type === 'SYNC_REQUEST'
      ) {
        if (typeof msg.playerId !== 'string' || msg.playerId.trim().length === 0) {
          sendWs(socket, {
            type: 'ERROR',
            code: 'INVALID_MESSAGE',
            message: 'Missing required "playerId"',
          });
          return;
        }
        const prevSocket = socketByPlayer.get(msg.playerId);
        if (prevSocket && prevSocket !== socket) {
          playerBySocket.delete(prevSocket);
        }
        socketByPlayer.set(msg.playerId, socket);
        playerBySocket.set(socket, msg.playerId);
      }

      roomManager.handleMessage(msg);
    });

    socket.on('close', () => {
      const playerId = playerBySocket.get(socket);
      if (!playerId) return;
      playerBySocket.delete(socket);
      // Only mark disconnected if this is still the player's active socket
      if (socketByPlayer.get(playerId) === socket) {
        socketByPlayer.delete(playerId);
        roomManager.handleDisconnect(playerId);
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address() as AddressInfo;
      const close = (): Promise<void> =>
        new Promise((done) => {
          roomManager.dispose();
          for (const client of wss.clients) {
            client.terminate();
          }
          wss.close(() => {
            server.close(() => done());
          });
        });

      resolve({
        server,
        wss,
        port: address.port,
        roomManager,
        close,
      });
    });
  });
}

