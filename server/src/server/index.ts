import { startGameServer } from './wsServer';

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000);
  const running = await startGameServer({ port });

  console.log(`FLIP game server listening on http://localhost:${running.port}`);
  console.log(`  Health:    http://localhost:${running.port}/health`);
  console.log(`  WebSocket: ws://localhost:${running.port}/ws`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`\nReceived ${signal}, shutting down gracefully...`);
    await running.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start FLIP game server:', err);
  process.exit(1);
});

