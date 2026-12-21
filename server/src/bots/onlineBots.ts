import WebSocket from 'ws';
import { CARD_COLORS, CardColor } from '../engine';
import { ClientMessage, SanitizedGameView, ServerMessage } from '../server/protocol';
import { FinishedMatchRecord } from '../server/roomManager';
import { startGameServer } from '../server/wsServer';

interface BotSocket {
  readonly id: string;
  ws: WebSocket;
  latestState: SanitizedGameView | null;
  lastSeq: number;
  errorCount: number;
  lastErrorCode: string | null;
  readonly connect: () => Promise<void>;
  readonly send: (msg: ClientMessage) => void;
  readonly close: () => Promise<void>;
  readonly waitForUpdate: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
}

function createBotSocket(id: string, port: number): BotSocket {
  let waiters: Array<() => void> = [];

  const notify = () => {
    const pending = waiters;
    waiters = [];
    for (const fn of pending) fn();
  };

  const bot: BotSocket = {
    id,
    ws: null as unknown as WebSocket,
    latestState: null,
    lastSeq: 0,
    errorCount: 0,
    lastErrorCode: null,

    async connect() {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      bot.ws = ws;
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as ServerMessage;
        if (msg.type === 'GAME_STATE') {
          bot.latestState = msg.payload;
          bot.lastSeq = Math.max(bot.lastSeq, msg.seq);
        } else if (msg.type === 'ERROR') {
          bot.errorCount += 1;
          bot.lastErrorCode = msg.code;
        } else if (msg.type === 'ROOM_CREATED') {
          (bot as { roomCode?: string }).roomCode = msg.roomCode;
        }
        notify();
      });
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
    },

    send(msg) {
      bot.ws.send(JSON.stringify(msg));
    },

    close() {
      return new Promise<void>((resolve) => {
        if (!bot.ws || bot.ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        bot.ws.once('close', () => resolve());
        bot.ws.close();
      });
    },

    waitForUpdate(predicate, timeoutMs = 5000) {
      if (predicate()) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Bot ${bot.id} timed out waiting for server update`));
        }, timeoutMs);

        const check = () => {
          if (predicate()) {
            clearTimeout(timer);
            resolve();
          } else {
            waiters.push(check);
          }
        };
        waiters.push(check);
      });
    },
  };

  return bot;
}

function pickBestColor(hand: readonly { color: string }[], turn: number): CardColor {
  const counts: Record<CardColor, number> = { RED: 0, BLUE: 0, GREEN: 0, YELLOW: 0 };
  for (const card of hand) {
    if (card.color === 'RED' || card.color === 'BLUE' || card.color === 'GREEN' || card.color === 'YELLOW') {
      counts[card.color]++;
    }
  }
  let best: CardColor = CARD_COLORS[turn % CARD_COLORS.length]!;
  let bestCount = -1;
  for (const color of CARD_COLORS) {
    if (counts[color] > bestCount) {
      bestCount = counts[color];
      best = color;
    }
  }
  return best;
}

export interface OnlineBotRunSummary {
  readonly gamesFinished: number;
  readonly totalTurns: number;
  readonly reconnectsVerified: number;
  readonly cheatsRejected: number;
  readonly elapsedMs: number;
}

/**
 * Plays `gameCount` full 4-player games over REAL WebSockets.
 * Each bot only sees its own sanitized `GAME_STATE` (no access to server state).
 * Also verifies mid-game disconnect/reconnect and illegal move rejection.
 */
export async function runOnlineBotGames(gameCount: number): Promise<OnlineBotRunSummary> {
  const start = Date.now();
  const finishedMatches: FinishedMatchRecord[] = [];
  let reconnectsVerified = 0;
  let cheatsRejected = 0;

  const server = await startGameServer({
    host: '127.0.0.1',
    port: 0,
    onMatchFinished: (match) => {
      finishedMatches.push(match);
    },
  });

  try {
    for (let g = 0; g < gameCount; g++) {
      const bots = [0, 1, 2, 3].map((seat) => createBotSocket(`g${g}_p${seat}`, server.port));
      await Promise.all(bots.map((b) => b.connect()));

      const host = bots[0]!;
      let roomCode = '';
      const createdPromise = host.waitForUpdate(() => {
        roomCode = (host as { roomCode?: string }).roomCode ?? '';
        return roomCode.length > 0;
      });
      host.send({
        type: 'CREATE_ROOM',
        playerId: host.id,
        playerName: 'Bot 0',
        mode: g % 4 === 0 ? 'TEAM_2V2' : 'CLASSIC',
        houseRules: { stackDraw2: g % 2 === 0, strictWildDraw4: g % 3 === 0 },
      });
      await createdPromise;

      for (const b of bots.slice(1)) {
        b.send({ type: 'JOIN_ROOM', roomCode, playerId: b.id, playerName: b.id });
      }
      await Promise.all(bots.map((b) => b.waitForUpdate(() => true)));

      host.send({ type: 'START_GAME', roomCode, playerId: host.id, seed: g + 1 });
      await Promise.all(bots.map((b) => b.waitForUpdate(() => b.latestState !== null)));

      let didCheatTest = false;
      let didReconnectTest = false;
      let moves = 0;

      while (bots.every((b) => b.latestState?.status !== 'FINISHED') && moves < 1500) {
        const activeBot = bots.find(
          (b) => b.latestState?.currentTurnPlayerId === b.id,
        );
        if (!activeBot || !activeBot.latestState) {
          throw new Error(`No active bot found in game ${g}`);
        }

        // Exercise anti-cheat: non-turn bot tries to play a card illegally
        if (!didCheatTest && moves === 1) {
          didCheatTest = true;
          const cheater = bots.find((b) => b.id !== activeBot.id)!;
          const errBefore = cheater.errorCount;
          cheater.send({
            type: 'PLAY_CARD',
            roomCode,
            playerId: cheater.id,
            cardId: cheater.latestState!.myHand[0]!.id,
          });
          await cheater.waitForUpdate(() => cheater.errorCount > errBefore);
          if (cheater.lastErrorCode !== 'NOT_YOUR_TURN') {
            throw new Error(`Expected NOT_YOUR_TURN cheat rejection, got ${cheater.lastErrorCode}`);
          }
          cheatsRejected += 1;
        }

        // Exercise real WebSocket disconnect + SYNC_REQUEST reconnect mid-game
        if (!didReconnectTest && moves === 3) {
          didReconnectTest = true;
          const dropper = bots.find((b) => b.id !== activeBot.id)!;
          const savedSeq = dropper.lastSeq;
          await dropper.close();
          await activeBot.waitForUpdate(
            () => activeBot.latestState?.players.find((p) => p.id === dropper.id)?.connected === false,
          );

          await dropper.connect();
          dropper.send({
            type: 'SYNC_REQUEST',
            roomCode,
            playerId: dropper.id,
            lastSeq: savedSeq,
          });
          await dropper.waitForUpdate(
            () =>
              dropper.lastSeq > savedSeq &&
              dropper.latestState?.players.find((p) => p.id === dropper.id)?.connected === true,
          );
          reconnectsVerified += 1;
        }

        const state = activeBot.latestState;
        const prevSeq = activeBot.lastSeq;

        if (state.playableCardIds.length > 0) {
          const cardId =
            state.drawnPlayableCardId ??
            state.playableCardIds[state.turnCount % state.playableCardIds.length]!;
          const card = state.myHand.find((c) => c.id === cardId)!;
          activeBot.send({
            type: 'PLAY_CARD',
            roomCode,
            playerId: activeBot.id,
            cardId,
            ...(card.color === 'WILD'
              ? { chosenColor: pickBestColor(state.myHand, state.turnCount) }
              : {}),
          });
        } else {
          activeBot.send({ type: 'DRAW_CARD', roomCode, playerId: activeBot.id });
        }

        // Wait until all 4 bots receive the updated state seq
        await Promise.all(bots.map((b) => b.waitForUpdate(() => b.lastSeq > prevSeq)));
        moves += 1;
      }

      if (bots[0]!.latestState?.status !== 'FINISHED') {
        throw new Error(`Game ${g} did not finish within 1500 moves`);
      }

      await Promise.all(bots.map((b) => b.close()));
    }
  } finally {
    await server.close();
  }

  const totalTurns = finishedMatches.reduce((sum, m) => sum + m.totalTurns, 0);
  return {
    gamesFinished: finishedMatches.length,
    totalTurns,
    reconnectsVerified,
    cheatsRejected,
    elapsedMs: Date.now() - start,
  };
}

if (require.main === module) {
  const count = Number(process.argv[2] ?? 1000);
  console.log(`Running ${count.toLocaleString()} live 4-bot WebSocket games...`);
  runOnlineBotGames(count)
    .then((summary) => {
      console.log(
        `Done! ${summary.gamesFinished.toLocaleString()} games finished, ` +
          `${summary.totalTurns.toLocaleString()} turns, ` +
          `${summary.reconnectsVerified.toLocaleString()} reconnects verified, ` +
          `${summary.cheatsRejected.toLocaleString()} cheats rejected ` +
          `in ${(summary.elapsedMs / 1000).toFixed(2)}s.`,
      );
    })
    .catch((err) => {
      console.error('Online bot test failed:', err);
      process.exit(1);
    });
}

