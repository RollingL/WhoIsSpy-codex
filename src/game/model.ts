import type { Ballot, Description, ErrorCode, Outcome, Phase, Role, RoundResult } from '../shared/protocol'

export const TIMES = {
  countdown: 5_000,
  reveal: 15_000,
  describe: 30_000,
  discuss: 30_000,
  vote: 30_000,
  roundResult: 4_000,
  disconnect: 120_000,
  idle: 86_400_000,
}

export type Timings = { [K in keyof typeof TIMES]: number }

export const ROLE_COUNTS = {
  3: { civilian: 2, undercover: 1 },
  4: { civilian: 3, undercover: 1 },
  5: { civilian: 4, undercover: 1 },
  6: { civilian: 5, undercover: 1 },
  7: { civilian: 5, undercover: 2 },
  8: { civilian: 6, undercover: 2 },
} as const

export interface GameDependencies {
  timings: Timings
  random(): number
  id(): string
  pickWords(recent: readonly string[]): { key: string; words: readonly [string, string] }
}

export interface Member {
  id: string
  nickname: string
  joined: boolean
  ready: boolean
  offlineSince: number | null
}

export interface GamePlayer {
  id: string
  nickname: string
  role: Role
  status: 'alive' | 'voted_out' | 'forfeit'
  departure?: 'quit' | 'disconnect'
}

export interface Game {
  id: string
  startedAt: number
  endedAt: number | null
  round: number
  players: GamePlayer[]
  words: Record<Role, string>
  order: string[]
  queue: string[]
  seen: string[]
  endedDiscussion: string[]
  votes: Record<string, string>
  candidates: string[]
  voters: string[]
  descriptions: Description[]
  ballots: Ballot[]
  eliminations: string[]
  roundResult: RoundResult | null
  noEliminationRounds: number
  outcome: Outcome | null
}

export interface RoomState {
  schema: 1
  phase: Phase
  version: number
  revision: number
  deadline: number | null
  emptySince: number | null
  members: Record<string, Member>
  game: Game | null
  recentWords: string[]
}

export function createRoom(): RoomState {
  return {
    schema: 1, phase: 'LOBBY', version: 1, revision: 0, deadline: null,
    emptySince: null, members: {}, game: null, recentWords: [],
  }
}

export class GameError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code)
  }
}

export function isLobby(phase: Phase): boolean {
  return phase === 'LOBBY' || phase === 'COUNTDOWN'
}

export function liveGame(room: RoomState): Game | null {
  return isLobby(room.phase) || room.phase === 'GAME_RESULT' ? null : room.game
}

export function online(member: Member | undefined): boolean {
  return member?.offlineSince === null
}

export function living(game: Game): GamePlayer[] {
  return game.players.filter(player => player.status === 'alive')
}

export function changePhase(room: RoomState, phase: Phase, deadline: number | null): void {
  room.phase = phase
  room.deadline = deadline
  room.version++
  room.revision++
}
