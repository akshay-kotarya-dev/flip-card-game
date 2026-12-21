import { GameState, getPlayableCards, getTopDiscard } from '../engine';
import { PublicPlayerView, SanitizedGameView } from './protocol';

/**
 * Anti-cheat state projection:
 * Builds a personalized GameState view for a single player (`viewerPlayerId`).
 *
 * Security invariants while status === 'PLAYING':
 * - Viewer receives ONLY their own `myHand`.
 * - Opponents expose ONLY `cardCount` (never their card IDs/values).
 * - `drawPile` cards and `rngState` are NEVER sent (only `drawPileCount`).
 *
 * Once status === 'FINISHED', `revealedHand` is included for End-of-Round animations.
 */
export function sanitizeGameStateForPlayer(
  state: GameState,
  viewerPlayerId: string,
  connectedByPlayerId: Readonly<Record<string, boolean>>,
  turnEndsAt: number | null = null,
): SanitizedGameView {
  const viewer = state.players.find((p) => p.id === viewerPlayerId);
  if (!viewer) {
    throw new Error(`Cannot sanitize state: viewer "${viewerPlayerId}" is not in the game`);
  }

  const currentTurnPlayer = state.players[state.currentPlayerIndex]!;
  const isFinished = state.status === 'FINISHED';

  const players: PublicPlayerView[] = state.players.map((p) => ({
    id: p.id,
    name: p.name,
    seat: p.seat,
    team: p.team,
    cardCount: p.hand.length,
    calledLastCard: p.calledLastCard,
    connected: connectedByPlayerId[p.id] ?? true,
    ...(isFinished ? { revealedHand: [...p.hand] } : {}),
  }));

  const playableCardIds =
    !isFinished && currentTurnPlayer.id === viewerPlayerId
      ? getPlayableCards(state, viewerPlayerId).map((c) => c.id)
      : [];

  return {
    mode: state.mode,
    houseRules: state.houseRules,
    status: state.status,
    myPlayerId: viewerPlayerId,
    myHand: [...viewer.hand],
    playableCardIds,
    players,
    currentTurnPlayerId: currentTurnPlayer.id,
    direction: state.direction,
    topCard: getTopDiscard(state),
    drawPileCount: state.drawPile.length,
    discardPileCount: state.discardPile.length,
    activeColor: state.activeColor,
    pendingDrawCount: state.pendingDrawCount,
    drawnPlayableCardId: currentTurnPlayer.id === viewerPlayerId ? state.drawnPlayableCardId : null,
    turnCount: state.turnCount,
    turnEndsAt,
    winnerId: state.winnerId,
    winningTeam: state.winningTeam,
    roundScores: state.roundScores,
  };
}

