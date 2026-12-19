import { WebSocketServer, WebSocket } from 'ws';
import type { AddressInfo } from 'net';

export function startPingServer(): Promise<{ wss: WebSocketServer; port: number }> {
  return new Promise((resolve) => {
    // port: 0 asks your OS to pick any free port automatically (prevents port conflicts in tests!)
    const wss = new WebSocketServer({ port: 0 });

    wss.on('connection', (socket: WebSocket) => {
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string };
        if (msg.type === 'PING') {
          socket.send(JSON.stringify({ type: 'PONG' }));
        }
      });
    });

    wss.on('listening', () => {
      const address = wss.address() as AddressInfo;
      resolve({ wss, port: address.port });
    });
  });
}
