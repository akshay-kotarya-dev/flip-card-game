# Level 2 Design Notes — Authoritative Online Game Server

Short, interview-ready summary of the engineering decisions made in **Level 2**.

## 1. Authoritative Server & Transport Decoupling
- `RoomManager` (`server/src/server/roomManager.ts`) holds all room, lobby, turn-timer, and reconnect logic **without depending on raw WebSockets**.
- `wsServer.ts` is a thin HTTP + WebSocket adapter (`/health`, `/api/rooms/:roomCode`, `WS /ws`).
- **Why:** Unit tests execute `RoomManager` in milliseconds, and the exact same JSON protocol (`protocol.ts`) will be reused in **Level 4 offline mode** over Google Nearby Connections.

## 2. Anti-Cheat State Projection (`sanitizer.ts`)
- Clients never broadcast moves directly to peers. Every move goes through **Level 1's pure `applyMove()`**; illegal moves return `ERROR` **only** to the sender.
- Before broadcasting `GAME_STATE`, `sanitizeGameStateForPlayer()` strips out:
  - Opponents' cards (replaces with `cardCount` only)
  - Draw pile contents (replaces with `drawPileCount` only)
  - `rngState` (prevents predicting future shuffles)
- Remaining hands are attached as `revealedHand` **only** once `status === 'FINISHED'` for the End-of-Round reveal animation.

## 3. Sequence-Numbered Reconnect (`seq` + `SYNC_REQUEST`)
- Every room state change increments a monotonic `seq` integer and logs `{ seq, events }` (bounded ring buffer).
- When a player drops: their seat stays reserved (`connected: false`).
- On reconnect: the client opens a fresh WebSocket and sends `SYNC_REQUEST` with its `lastSeq`; the server rebinds the new socket (preventing stale close events from marking them offline), sends the latest sanitized snapshot + missed events, and notifies the table.

## 4. Redis vs. PostgreSQL (Why Both?)
- **Redis (`roomStore.ts`):** Hot, short-lived state (`room:{code}` JSON with 2-hour TTL). Sub-millisecond RAM writes for fast turns.
- **PostgreSQL (`matchStore.ts`):** Permanent, relational history (`players`, `matches`, `match_players`). Finished matches are written inside an atomic SQL transaction (`BEGIN` / `COMMIT` / `ROLLBACK`).
- Both hide behind clean interfaces (`RoomStore`, `MatchStore`) with in-memory fallbacks so local development and CI work with zero external dependencies.

## 5. Turn Timers (Stale-Seq Guard)
- Each turn timer captures `expectedSeq = room.seq` before calling `setTimeout`. If a player moves in time, the timer is cancelled—and checking `room.seq !== expectedSeq` guarantees a late timer callback can never auto-draw on the wrong turn.

