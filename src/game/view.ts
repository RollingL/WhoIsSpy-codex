import type { GamePlayerView, GameResult, Snapshot } from '../shared/protocol'
import { isLobby, online } from './model'
import type { Game, GamePlayer, RoomState } from './model'
import { actionWindow, canRename, chatPermission } from './room'
import { voteProgress, voteTargets } from './rules'

function publicPlayer(player: GamePlayer, room: RoomState): GamePlayerView {
  const { id, nickname, status, departure } = player
  return {
    id, nickname, status, departure, online: online(room.members[id]),
    ...(status === 'voted_out' || room.phase === 'GAME_RESULT' ? { role: player.role } : {}),
  }
}

export function resultView(game: Game | null): GameResult | null {
  if (!game?.outcome || game.endedAt === null) return null
  return {
    id: game.id, outcome: game.outcome, startedAt: game.startedAt, endedAt: game.endedAt,
    words: game.words, descriptions: game.descriptions, ballots: game.ballots,
    eliminations: game.eliminations,
    players: game.players.map(({ id, nickname, status, role, departure }) => ({ id, nickname, status, role, departure })),
  }
}

export function snapshot(room: RoomState, id: string, now: number): Snapshot {
  const game = isLobby(room.phase) ? null : room.game
  const player = game?.players.find(candidate => candidate.id === id)
  const voting = room.phase === 'VOTING' || room.phase === 'TIE_VOTING'
  const resultsVisible = room.phase === 'ROUND_RESULT' || room.phase === 'GAME_RESULT'
  return {
    ...actionWindow(room),
    revision: room.revision, phase: room.phase, deadline: room.deadline, serverTime: now,
    members: Object.values(room.members).filter(member => online(member) || member.joined).map(member => ({
      id: member.id, nickname: member.nickname, online: online(member), joined: member.joined, ready: member.ready,
    })),
    players: game?.players.map(candidate => publicPlayer(candidate, room)) ?? [],
    turn: room.phase === 'DESCRIBING' || room.phase === 'TIE_DESCRIBING' ? game?.queue[0] ?? null : null,
    descriptions: game?.descriptions ?? [],
    ballots: game?.ballots.filter(ballot => resultsVisible || ballot.round < game.round) ?? [],
    roundResult: resultsVisible ? game?.roundResult ?? null : null,
    result: room.phase === 'GAME_RESULT' ? resultView(game) : null,
    hasPreviousResult: isLobby(room.phase) && !!room.game?.outcome,
    voteCount: voting && game ? voteProgress(game) : null,
    tied: room.phase === 'TIE_DESCRIBING' || room.phase === 'TIE_VOTING' ? game?.candidates ?? [] : [],
    me: {
      id, word: player && player.status !== 'forfeit' && game ? game.words[player.role] : null,
      seen: game?.seen.includes(id) ?? false,
      endedDiscussion: game?.endedDiscussion.includes(id) ?? false,
      voted: Boolean(game?.votes[id]),
      targets: voting && game ? voteTargets(game, id) : [],
      canRename: canRename(room, id),
      ...chatPermission(room, id),
    },
  }
}
