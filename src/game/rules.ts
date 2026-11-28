import { DESCRIPTION_LIMIT } from '../shared/protocol'
import type { Action, Outcome } from '../shared/protocol'
import { containsWord, textValue } from '../shared/text'
import { changePhase, GameError, living, online, ROLE_COUNTS } from './model'
import type { Game, GameDependencies, RoomState, Timings } from './model'

function shuffle<T>(values: readonly T[], random: () => number): T[] {
  const shuffled = [...values]
  for (let index = shuffled.length - 1; index > 0; index--) {
    const pick = Math.floor(random() * (index + 1))
    const value = shuffled[index]!
    shuffled[index] = shuffled[pick]!
    shuffled[pick] = value
  }
  return shuffled
}

export function startGame(room: RoomState, now: number, deps: GameDependencies): void {
  const roster = Object.values(room.members).filter(member => member.joined)
  const counts = ROLE_COUNTS[roster.length as keyof typeof ROLE_COUNTS]
  if (!counts) throw new Error('Invalid game size')

  const shuffled = shuffle(roster, deps.random)
  const pair = deps.pickWords(room.recentWords)
  const [civilian, undercover] = deps.random() < 0.5 ? pair.words : [pair.words[1], pair.words[0]]
  room.recentWords = [...room.recentWords, pair.key].slice(-30)
  room.game = {
    id: deps.id(), startedAt: now, endedAt: null, round: 1,
    players: shuffled.map((member, index) => ({
      id: member.id, nickname: member.nickname,
      role: index < counts.undercover ? 'undercover' : 'civilian', status: 'alive',
    })),
    order: shuffle(roster.map(member => member.id), deps.random),
    words: { civilian, undercover }, queue: [], candidates: [], voters: [], votes: {},
    seen: [], endedDiscussion: [], descriptions: [], ballots: [], eliminations: [],
    noEliminationRounds: 0, roundResult: null, outcome: null,
  }
  for (const member of roster) member.ready = false
  changePhase(room, 'WORD_REVEAL', now + deps.timings.reveal)
}

export function victory(game: Game, reason: 'elimination' | 'departure'): Outcome | null {
  const active = living(game)
  if (!active.length) return { winner: 'aborted', reason: 'all_left' }
  const undercover = active.filter(player => player.role === 'undercover').length
  if (!undercover) return { winner: 'civilian', reason }
  if (undercover >= active.length - undercover) return { winner: 'undercover', reason }
  return null
}

function finish(room: RoomState, game: Game, now: number, outcome: Outcome): void {
  game.outcome = outcome
  game.endedAt = now
  changePhase(room, 'GAME_RESULT', null)
}

function finishAfterDeparture(room: RoomState, game: Game, now: number): boolean {
  if (!game.players.some(player => player.status === 'forfeit')) return false
  const active = living(game)
  // Give everyone their full recovery window when every remaining player is disconnected.
  if (active.length && !active.some(player => online(room.members[player.id]))) return false
  const outcome = victory(game, 'departure')
  if (!outcome) return false
  finishForExit(room, game, now, outcome)
  return true
}

function startDescription(room: RoomState, game: Game, now: number, timings: Timings, tie = false): void {
  const ids = living(game).map(player => player.id)
  game.queue = game.order.filter(id => ids.includes(id) && (!tie || game.candidates.includes(id)))
  changePhase(room, tie ? 'TIE_DESCRIBING' : 'DESCRIBING', now + timings.describe)
}

function startVoting(room: RoomState, game: Game, now: number, timings: Timings, tie: boolean): void {
  if (!tie) game.candidates = living(game).map(player => player.id)
  game.voters = living(game).map(player => player.id)
  game.votes = {}
  changePhase(room, tie ? 'TIE_VOTING' : 'VOTING', now + timings.vote)
}

export function voteTargets(game: Game, id: string): string[] {
  const active = living(game)
  if (!active.some(player => player.id === id)) return []
  return active.map(player => player.id).filter(target => target !== id && game.candidates.includes(target))
}

export function voteProgress(game: Game): { received: number; eligible: number } {
  const eligible = living(game).filter(player => voteTargets(game, player.id).length > 0)
  return { eligible: eligible.length, received: eligible.filter(player => game.votes[player.id]).length }
}

function recordVote(game: Game, tie: boolean, interrupted = false) {
  const counts = new Map<string, number>()
  const votes = (game.voters ?? living(game).map(player => player.id)).map(id => {
    const choice = game.votes[id]
    const targetId = choice && voteTargets(game, id).includes(choice) ? choice : null
    if (targetId) counts.set(targetId, (counts.get(targetId) ?? 0) + 1)
    return { voterId: id, targetId }
  })
  const highest = Math.max(0, ...counts.values())
  const leaders = game.order.filter(id => counts.get(id) === highest)
  const eliminatedId = !interrupted && leaders.length === 1 ? leaders[0]! : null
  game.ballots.push({
    round: game.round, attempt: tie ? 2 : 1, candidates: [...game.candidates], votes,
    tied: !interrupted && leaders.length > 1 ? leaders : [], eliminatedId,
    ...(interrupted ? { interrupted: true } : {}),
  })
  game.votes = {}
  return { highest, leaders, eliminatedId }
}

function finishForExit(room: RoomState, game: Game, now: number, outcome: Outcome): void {
  if (room.phase === 'VOTING' || room.phase === 'TIE_VOTING') {
    recordVote(game, room.phase === 'TIE_VOTING', true)
  }
  finish(room, game, now, outcome)
}

function settleVote(room: RoomState, game: Game, now: number, timings: Timings, tie: boolean): void {
  const { highest, leaders, eliminatedId } = recordVote(game, tie)

  if (leaders.length > 1 && !tie) {
    game.candidates = leaders
    startDescription(room, game, now, timings, true)
    return
  }

  game.roundResult = {
    round: game.round, eliminatedId,
    reason: eliminatedId ? 'eliminated' : highest === 0 ? 'abstentions' : 'tie',
  }
  if (eliminatedId) {
    game.players.find(player => player.id === eliminatedId)!.status = 'voted_out'
    game.eliminations.push(eliminatedId)
    game.noEliminationRounds = 0
    game.outcome = victory(game, 'elimination')
  } else if (++game.noEliminationRounds >= 3) {
    game.outcome = { winner: 'draw', reason: 'no_elimination' }
  }
  changePhase(room, 'ROUND_RESULT', now + timings.roundResult)
}

function nextDescription(room: RoomState, game: Game, now: number, timings: Timings): void {
  const tie = room.phase === 'TIE_DESCRIBING'
  const active = living(game)
  game.queue = game.queue.slice(1).filter(id => active.some(player => player.id === id))
  if (finishAfterDeparture(room, game, now)) return
  if (game.queue.length) {
    changePhase(room, room.phase, now + timings.describe)
  } else if (tie) {
    startVoting(room, game, now, timings, true)
  } else {
    game.endedDiscussion = []
    changePhase(room, 'DISCUSSING', now + timings.discuss)
  }
}

export function advanceGame(room: RoomState, game: Game, now: number, timings: Timings): boolean {
  const active = living(game)
  const expired = room.deadline !== null && room.deadline <= now
  if (!active.length && room.phase !== 'ROUND_RESULT') {
    finishForExit(room, game, now, { winner: 'aborted', reason: 'all_left' })
    return true
  }
  switch (room.phase) {
    case 'WORD_REVEAL':
      if (!expired && !active.every(player => game.seen.includes(player.id))) return false
      if (!finishAfterDeparture(room, game, now)) startDescription(room, game, now, timings)
      return true
    case 'DESCRIBING':
    case 'TIE_DESCRIBING': {
      const speaker = game.queue[0]
      const eligible = active.some(player => player.id === speaker)
      if (eligible && !expired) return false
      if (eligible && speaker) {
        game.descriptions.push({
          round: game.round, attempt: room.phase === 'DESCRIBING' ? 1 : 2,
          playerId: speaker, at: now, text: null,
        })
      }
      nextDescription(room, game, now, timings)
      return true
    }
    case 'DISCUSSING':
      if (!expired && !active.every(player => game.endedDiscussion.includes(player.id))) return false
      if (!finishAfterDeparture(room, game, now)) startVoting(room, game, now, timings, false)
      return true
    case 'VOTING':
    case 'TIE_VOTING': {
      const { eligible, received } = voteProgress(game)
      if (!expired && received < eligible) return false
      if (!finishAfterDeparture(room, game, now)) {
        settleVote(room, game, now, timings, room.phase === 'TIE_VOTING')
      }
      return true
    }
    case 'ROUND_RESULT':
      if (!expired) return false
      if (game.outcome) {
        finish(room, game, now, game.outcome)
      } else if (!finishAfterDeparture(room, game, now)) {
        game.round++
        game.roundResult = null
        game.candidates = []
        startDescription(room, game, now, timings)
      }
      return true
    default:
      return false
  }
}

export type GameAction = Extract<Action, { kind: 'seen' | 'endDiscussion' | 'vote' | 'describe' }>

export function applyGameAction(
  room: RoomState, game: Game, id: string, action: GameAction, now: number, timings: Timings,
): void {
  const player = game.players.find(candidate => candidate.id === id && candidate.status === 'alive')
  if (!player) throw new GameError('forbidden')

  switch (action.kind) {
    case 'seen':
      if (room.phase !== 'WORD_REVEAL') throw new GameError('phase')
      if (game.seen.includes(id)) throw new GameError('duplicate')
      game.seen.push(id)
      break
    case 'endDiscussion':
      if (room.phase !== 'DISCUSSING') throw new GameError('phase')
      if (game.endedDiscussion.includes(id)) throw new GameError('duplicate')
      game.endedDiscussion.push(id)
      break
    case 'describe': {
      if (room.phase !== 'DESCRIBING' && room.phase !== 'TIE_DESCRIBING') throw new GameError('phase')
      if (game.queue[0] !== id) throw new GameError('forbidden')
      const description = textValue(action.text, DESCRIPTION_LIMIT)
      if (!description) throw new GameError('description')
      if (containsWord(description, game.words[player.role])) throw new GameError('revealsWord')
      game.descriptions.push({
        round: game.round, attempt: room.phase === 'DESCRIBING' ? 1 : 2,
        playerId: id, at: now, text: description,
      })
      nextDescription(room, game, now, timings)
      break
    }
    case 'vote':
      if (room.phase !== 'VOTING' && room.phase !== 'TIE_VOTING') throw new GameError('phase')
      if (game.votes[id]) throw new GameError('duplicate')
      if (!voteTargets(game, id).includes(action.target)) throw new GameError('invalidTarget')
      game.votes[id] = action.target
      break
  }
  room.revision++
}
