import fs from 'fs';
import path from 'path';
import { applyMove, CardColor, GameState, GameStatus, Move, MoveErrorCode, TeamId } from '../../src/engine';

interface ContractExpectation {
  ok: boolean;
  error?: MoveErrorCode;
  status?: GameStatus;
  currentPlayerIndex?: number;
  direction?: 1 | -1;
  activeColor?: CardColor;
  pendingDrawCount?: number;
  topCardId?: string;
  winnerId?: string | null;
  winningTeam?: TeamId | null;
  handCounts?: Record<string, number>;
}

interface ContractCase {
  name: string;
  state: GameState;
  move: Move;
  expect: ContractExpectation;
}

interface ContractFile {
  version: string;
  cases: ContractCase[];
}

const vectorsPath = path.resolve(__dirname, '../../../shared-tests/rules-vectors.json');
const contractFile = JSON.parse(fs.readFileSync(vectorsPath, 'utf-8')) as ContractFile;

describe(`shared JSON contract tests (v${contractFile.version})`, () => {
  test.each(contractFile.cases)('$name', ({ state, move, expect: expected }) => {
    const result = applyMove(state, move);
    expect(result.ok).toBe(expected.ok);

    if (!expected.ok) {
      if (!result.ok && expected.error !== undefined) {
        expect(result.error).toBe(expected.error);
      }
      return;
    }

    if (!result.ok) {
      throw new Error(`Expected ok=true, got error=${result.error}: ${result.message}`);
    }

    const next = result.state;
    if (expected.status !== undefined) expect(next.status).toBe(expected.status);
    if (expected.currentPlayerIndex !== undefined) {
      expect(next.currentPlayerIndex).toBe(expected.currentPlayerIndex);
    }
    if (expected.direction !== undefined) expect(next.direction).toBe(expected.direction);
    if (expected.activeColor !== undefined) expect(next.activeColor).toBe(expected.activeColor);
    if (expected.pendingDrawCount !== undefined) {
      expect(next.pendingDrawCount).toBe(expected.pendingDrawCount);
    }
    if (expected.topCardId !== undefined) {
      expect(next.discardPile[next.discardPile.length - 1]!.id).toBe(expected.topCardId);
    }
    if (expected.winnerId !== undefined) expect(next.winnerId).toBe(expected.winnerId);
    if (expected.winningTeam !== undefined) expect(next.winningTeam).toBe(expected.winningTeam);
    if (expected.handCounts !== undefined) {
      for (const [playerId, count] of Object.entries(expected.handCounts)) {
        const player = next.players.find((p) => p.id === playerId);
        expect(player?.hand.length).toBe(count);
      }
    }
  });
});

