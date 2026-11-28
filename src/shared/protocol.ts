export const PHASES = [
  'LOBBY', 'COUNTDOWN', 'WORD_REVEAL', 'DESCRIBING', 'DISCUSSING', 'VOTING',
  'TIE_DESCRIBING', 'TIE_VOTING', 'ROUND_RESULT', 'GAME_RESULT',
] as const

export type Phase = typeof PHASES[number]
export type Role = 'civilian' | 'undercover'
export type ChatChannel = 'public' | 'discussion' | 'spectator'
export type Outcome =
  | { winner: Role; reason: 'elimination' | 'departure' }
  | { winner: 'draw'; reason: 'no_elimination' }
  | { winner: 'aborted'; reason: 'all_left' }

export type Action =
  | { kind: 'join' }
  | { kind: 'leave' }
  | { kind: 'seen' }
  | { kind: 'endDiscussion' }
  | { kind: 'reset' }
  | { kind: 'ready'; value: boolean }
  | { kind: 'forfeit'; confirm: true }
  | { kind: 'rename'; nickname: string }
  | { kind: 'describe'; text: string }
  | { kind: 'chat'; text: string }
  | { kind: 'vote'; target: string }

export interface ActionWindow {
  version: number
  gameId: string | null
  round: number
}

export interface ActionRequest extends ActionWindow {
  type: 'action'
  id: string
  action: Action
}

export const ERRORS = {
  malformed: '消息格式无效。',
  stale: '游戏状态已变化，请根据当前界面重新操作。',
  unauthorized: '会话已过期，请重新进入。',
  password: '访问口令不正确。',
  nickname: '昵称需要 1～12 个可见字符，可使用文字、数字和内部空格。',
  nameTaken: '这位玩家的昵称已被使用，请试试其他昵称。',
  roomFull: '房间连接数已满，请稍后再试。',
  seatsFull: '本局席位已满，请先旁观。',
  phase: '当前阶段不能执行这项操作。',
  forbidden: '当前身份没有这项操作的权限。',
  duplicate: '你已经提交过了。',
  invalidTarget: '请选择其他可投票的存活玩家。',
  description: '请填写 1～100 个可见字符的描述。',
  revealsWord: '描述中包含你的完整词语，请换一种说法。',
  chat: '请填写 1～200 个可见字符的消息。',
  rate: '操作太快了，请稍候再试。',
  unavailable: '房间暂时不可用，请重试。',
} as const

export type ErrorCode = keyof typeof ERRORS

export interface MemberView {
  id: string
  nickname: string
  online: boolean
  joined: boolean
  ready: boolean
}

export interface GamePlayerView {
  id: string
  nickname: string
  status: 'alive' | 'voted_out' | 'forfeit'
  online: boolean
  role?: Role
  departure?: 'quit' | 'disconnect'
}

export interface Description {
  round: number
  attempt: 1 | 2
  playerId: string
  at: number
  text: string | null
}

export interface Ballot {
  round: number
  attempt: 1 | 2
  candidates: string[]
  votes: { voterId: string; targetId: string | null }[]
  tied: string[]
  eliminatedId: string | null
  interrupted?: boolean
}

export interface RoundResult {
  round: number
  eliminatedId: string | null
  reason: 'eliminated' | 'tie' | 'abstentions'
}

export interface GameResult {
  id: string
  outcome: Outcome
  startedAt: number
  endedAt: number
  words: Record<Role, string>
  players: (Omit<GamePlayerView, 'online' | 'role'> & { role: Role })[]
  descriptions: Description[]
  ballots: Ballot[]
  eliminations: string[]
}

export interface Snapshot extends ActionWindow {
  revision: number
  phase: Phase
  deadline: number | null
  serverTime: number
  members: MemberView[]
  players: GamePlayerView[]
  turn: string | null
  descriptions: Description[]
  ballots: Ballot[]
  roundResult: RoundResult | null
  result: GameResult | null
  hasPreviousResult: boolean
  voteCount: { received: number; eligible: number } | null
  tied: string[]
  me: {
    id: string
    word: string | null
    seen: boolean
    endedDiscussion: boolean
    voted: boolean
    targets: string[]
    canRename: boolean
    channel: ChatChannel
    canChat: boolean
  }
}

export interface ChatMessage {
  id: string
  channel: ChatChannel
  playerId: string
  nickname: string
  text: string
  at: number
}

export type ServerEvent =
  | { type: 'snapshot'; state: Snapshot; history?: ChatMessage[] }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'ack'; id: string; ok: true }
  | { type: 'ack'; id: string; ok: false; code: ErrorCode }
  | { type: 'error'; code: ErrorCode }
  | { type: 'pong' }
  | { type: 'previousResult'; result: GameResult | null }

export interface SessionInfo { id: string; nickname: string }
export type SessionResponse =
  | { session: SessionInfo | null; passwordRequired: boolean }
  | { code: ErrorCode }

export const PING = '{"type":"ping"}'
export const PONG = '{"type":"pong"}'
export const MAX_MESSAGE_BYTES = 4096
export const PLAYER_LIMIT = 8
export const CHAT_LIMIT = 200
export const DESCRIPTION_LIMIT = 100
