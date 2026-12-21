import { ServerMessage } from '../../src/server/protocol';
import { FinishedMatchRecord, RoomManager } from '../../src/server/roomManager';

function createHarness(opts: { onMatchFinished?: (m: FinishedMatchRecord) => void } = {}) {
  const inbox: Record<string, ServerMessage[]> = {};
  const manager = new RoomManager({
    sendToPlayer: (playerId, msg) => {
      if (!inbox[playerId]) inbox[playerId] = [];
      inbox[playerId]!.push(msg);
    },
    onMatchFinished: opts.onMatchFinished,
    randomFn: () => 0, // deterministic picture code: "lion-star"
  });

  const lastMessage = (playerId: string): ServerMessage | undefined => {
    const msgs = inbox[playerId];
    return msgs && msgs.length > 0 ? msgs[msgs.length - 1] : undefined;
  };

  return { manager, inbox, lastMessage };
}

describe('RoomManager (lobby, anti-cheat, reconnect, timers)', () => {
  test('creates room with picture code, joins players, starts game, and enforces anti-cheat', () => {
    const { manager, inbox, lastMessage } = createHarness();

    manager.handleMessage({
      type: 'CREATE_ROOM',
      playerId: 'p0',
      playerName: 'Akshay',
    });

    const created = inbox.p0![0]!;
    expect(created).toEqual({ type: 'ROOM_CREATED', roomCode: 'lion-star', playerId: 'p0' });

    manager.handleMessage({
      type: 'JOIN_ROOM',
      roomCode: 'lion-star',
      playerId: 'p1',
      playerName: 'Diya',
    });

    // Non-host cannot start
    manager.handleMessage({ type: 'START_GAME', roomCode: 'lion-star', playerId: 'p1', seed: 42 });
    expect(lastMessage('p1')).toMatchObject({ type: 'ERROR', code: 'ONLY_HOST_CAN_START' });

    // Host starts game
    manager.handleMessage({ type: 'START_GAME', roomCode: 'lion-star', playerId: 'p0', seed: 42 });

    const p0State = lastMessage('p0');
    const p1State = lastMessage('p1');
    expect(p0State?.type).toBe('GAME_STATE');
    expect(p1State?.type).toBe('GAME_STATE');
    if (p0State?.type !== 'GAME_STATE' || p1State?.type !== 'GAME_STATE') return;

    // Anti-cheat: p1 tries to play out of turn -> ERROR sent ONLY to p1
    const p0CountBefore = inbox.p0!.length;
    manager.handleMessage({
      type: 'PLAY_CARD',
      roomCode: 'lion-star',
      playerId: 'p1',
      cardId: p1State.payload.myHand[0]!.id,
    });
    expect(lastMessage('p1')).toMatchObject({ type: 'ERROR', code: 'NOT_YOUR_TURN' });
    expect(inbox.p0!.length).toBe(p0CountBefore);

    manager.dispose();
  });

  test('disconnect keeps seat alive and SYNC_REQUEST catches player up on missed events', () => {
    const { manager, lastMessage } = createHarness();

    manager.handleMessage({ type: 'CREATE_ROOM', playerId: 'p0', playerName: 'Akshay' });
    manager.handleMessage({
      type: 'JOIN_ROOM',
      roomCode: 'lion-star',
      playerId: 'p1',
      playerName: 'Diya',
    });
    manager.handleMessage({ type: 'START_GAME', roomCode: 'lion-star', playerId: 'p0', seed: 42 });

    const initialP1 = lastMessage('p1');
    expect(initialP1?.type).toBe('GAME_STATE');
    if (initialP1?.type !== 'GAME_STATE') return;
    const seqBeforeDrop = initialP1.seq;

    // p1 drops connection
    manager.handleDisconnect('p1');

    // p0 takes a turn while p1 is offline (DRAW_CARD is always valid on turn 1)
    manager.handleMessage({ type: 'DRAW_CARD', roomCode: 'lion-star', playerId: 'p0' });

    // p1 reconnects and sends SYNC_REQUEST with seqBeforeDrop
    manager.handleMessage({
      type: 'SYNC_REQUEST',
      roomCode: 'lion-star',
      playerId: 'p1',
      lastSeq: seqBeforeDrop,
    });

    const synced = lastMessage('p1');
    expect(synced?.type).toBe('GAME_STATE');
    if (synced?.type !== 'GAME_STATE') return;

    expect(synced.seq).toBeGreaterThan(seqBeforeDrop);
    expect(synced.payload.players.find((p) => p.id === 'p1')?.connected).toBe(true);

    manager.dispose();
  });

  test('turn timer auto-draws when a player goes AFK', () => {
    jest.useFakeTimers();
    try {
      const { manager, lastMessage } = createHarness();

      manager.handleMessage({
        type: 'CREATE_ROOM',
        playerId: 'p0',
        playerName: 'Akshay',
        houseRules: { turnTimerSec: 15 },
      });
      manager.handleMessage({
        type: 'JOIN_ROOM',
        roomCode: 'lion-star',
        playerId: 'p1',
        playerName: 'Diya',
      });
      manager.handleMessage({
        type: 'START_GAME',
        roomCode: 'lion-star',
        playerId: 'p0',
        seed: 42,
      });

      const before = lastMessage('p0');
      expect(before?.type).toBe('GAME_STATE');
      if (before?.type !== 'GAME_STATE') return;
      const handBefore = before.payload.myHand.length;

      // Fast-forward 15 seconds -> server auto-draws for p0!
      jest.advanceTimersByTime(15_000);

      const after = lastMessage('p0');
      expect(after?.type).toBe('GAME_STATE');
      if (after?.type !== 'GAME_STATE') return;
      expect(after.payload.myHand.length).toBe(handBefore + 1);

      manager.dispose();
    } finally {
      jest.useRealTimers();
    }
  });
});

