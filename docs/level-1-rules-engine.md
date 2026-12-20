# Level 1 Design Notes — FLIP Rules Engine

Short, interview-ready summary of the engineering decisions made in **Level 1**.

## 1. Pure State Machine (`(state, move) -> { state, events }`)
- The entire rules engine lives in `server/src/engine/` with **zero dependencies** on WebSockets, Redis, databases, or UI.
- `applyMove(state, move)` never mutates the input `state`. It returns either:
  - `{ ok: true, state, events }` — new immutable state + structured events (`CARD_PLAYED`, `DIRECTION_REVERSED`, `DECK_RESHUFFLED`, etc.) that will drive Unity animations in Level 3.
  - `{ ok: false, error, message }` — typed error codes instead of throwing exceptions on invalid player input.

## 2. Deterministic Seeded Shuffle (`Mulberry32` + Integer Modulo)
- Instead of `Math.random()`, we store a 32-bit `rngState` directly inside `GameState` and step it via `Mulberry32` + `raw % (i + 1)` Fisher-Yates.
- **Why:**
  1. Replays any game (including mid-game discard-pile reshuffles!) identically from a single integer seed.
  2. Uses pure 32-bit integer math with zero floating-point rounding, so the **C# port in Level 3** produces bit-for-bit identical shuffles.

## 3. Cross-Language Contract Tests (`shared-tests/rules-vectors.json`)
- Because online mode runs TypeScript on the server and offline mode runs C# on the host phone, `shared-tests/rules-vectors.json` defines language-neutral test scenarios executed by both **Jest (TS)** and **NUnit (C#)** in CI to prevent rule drift.

## 4. Invariant Fuzz Testing (100,000 Bot-vs-Bot Games)
- Unit tests check known cases; fuzz testing finds edge cases you never thought of (e.g., exhausting the draw pile mid-Draw-4, Draw 2 stacking chains, 2-player Reverse loops, Last Card catch timing).
- `server/src/bots/simulator.ts` runs **100,000 full games** across 2/3/4 players, Classic & 2v2 Team Mode, and house-rule combinations, asserting on **every single move** that `totalCards === 108` and every card ID remains unique.

