import { CHAT_LIMIT, PLAYER_LIMIT } from '../shared/protocol'
import type { Action, ActionWindow, ChatChannel } from '../shared/protocol'
import { nicknameValue, textValue } from '../shared/text'
import { changePhase, GameError, isLobby, liveGame, online } from './model'
import type { GameDependencies, Member, RoomState, Timings } from './model'
import { advanceGame, applyGameAction, startGame } from './rules'

export function actionWindow(room: RoomState): ActionWindow {
  const game = isLobby(room.phase) ? null : room.game
  return { version: room.version, gameId: game?.id ?? null, round: game?.round ?? 0 }
}

export function matchesWindow(room: RoomState, request: ActionWindow): boolean {
  const expected = actionWindow(room)
  return expected.version === request.version && expected.gameId === request.gameId && expected.round === request.round
}

export function validateNickname(room: RoomState, raw: string, id: string, now: number, timings: Timings): string {
  const nickname = nicknameValue(raw)
  if (!nickname) throw new GameError('nickname')
  const claimed = Object.values(room.members).some(member =>
    member.id !== id && member.nickname.toLowerCase() === nickname.toLowerCase() &&
    (member.offlineSince === null || now < member.offlineSince + timings.disconnect),
  )
  if (claimed) throw new GameError('nameTaken')
  return nickname
}

export function addMember(room: RoomState, id: string, nickname: string, now: number): Member {
  const member = { id, nickname, joined: false, ready: false, offlineSince: now }
  room.members[id] = member
  room.revision++
  return member
}

export function setPresence(room: RoomState, ids: ReadonlySet<string>, now: number): void {
  const members = Object.values(room.members)
  const wasOccupied = members.some(online)
  let changed = false
  for (const member of members) {
    const connected = ids.has(member.id)
    if (connected === online(member)) continue
    member.offlineSince = connected ? null : now
    if (!connected) member.ready = false
    changed = true
  }
  const occupied = members.some(online)
  if (occupied) room.emptySince = null
  else if (wasOccupied) room.emptySince = now
  if (changed) room.revision++
}

function forfeit(room: RoomState, member: Member, departure: 'quit' | 'disconnect'): void {
  member.joined = false
  member.ready = false
  const player = liveGame(room)?.players.find(candidate => candidate.id === member.id)
  if (player?.status === 'alive') {
    player.departure = departure
    player.status = 'forfeit'
  }
  room.revision++
}

export function expireSeats(room: RoomState, now: number, timings: Timings): void {
  for (const member of Object.values(room.members)) {
    if (member.joined && member.offlineSince !== null && now >= member.offlineSince + timings.disconnect) {
      forfeit(room, member, 'disconnect')
    }
  }
}

export function removeMember(room: RoomState, id: string): void {
  const member = room.members[id]
  if (!member) return
  if (member.joined) forfeit(room, member, 'disconnect')
  delete room.members[id]
  room.revision++
}

export function advanceRoom(room: RoomState, now: number, deps: GameDependencies): void {
  expireSeats(room, now, deps.timings)
  if (isLobby(room.phase)) {
    const roster = Object.values(room.members).filter(member => member.joined)
    const canStart = roster.length >= 3 && roster.length <= PLAYER_LIMIT &&
      roster.every(member => member.ready && online(member))
    if (!canStart && room.phase === 'COUNTDOWN') changePhase(room, 'LOBBY', null)
    if (canStart && room.phase === 'LOBBY') changePhase(room, 'COUNTDOWN', now + deps.timings.countdown)
    if (canStart && room.deadline !== null && room.deadline <= now) startGame(room, now, deps)
    return
  }
  const game = liveGame(room)
  if (!game) return
  while (liveGame(room) && advanceGame(room, game, now, deps.timings)) {
    // A transition can produce an empty tie window or immediately satisfy an action quorum.
  }
}

export function cleanIdleRoom(room: RoomState, now: number, timings: Timings): boolean {
  if (room.emptySince === null || now < room.emptySince + timings.idle || liveGame(room)) return false
  room.emptySince = null
  room.game = null
  room.recentWords = []
  changePhase(room, 'LOBBY', null)
  return true
}

export function nextRoomDeadline(room: RoomState, timings: Timings): number | null {
  const deadlines: number[] = []
  if (room.deadline !== null) deadlines.push(room.deadline)
  if (room.emptySince !== null && !liveGame(room)) deadlines.push(room.emptySince + timings.idle)
  for (const member of Object.values(room.members)) {
    if (member.joined && member.offlineSince !== null) deadlines.push(member.offlineSince + timings.disconnect)
  }
  return deadlines.length ? Math.min(...deadlines) : null
}

export function canRename(room: RoomState, id: string): boolean {
  return !(room.members[id]?.joined && liveGame(room)?.players.some(player => player.id === id))
}

export function chatPermission(room: RoomState, id: string): { channel: ChatChannel; canChat: boolean } {
  const game = liveGame(room)
  if (!game) return { channel: 'public', canChat: true }
  if (game.players.some(player => player.id === id && player.status === 'alive')) {
    return { channel: 'discussion', canChat: room.phase === 'DISCUSSING' }
  }
  return { channel: 'spectator', canChat: true }
}

export function checkChat(room: RoomState, id: string, raw: string): { channel: ChatChannel; text: string } {
  if (!online(room.members[id])) throw new GameError('unauthorized')
  const { channel, canChat } = chatPermission(room, id)
  if (!canChat) throw new GameError('forbidden')
  const text = textValue(raw, CHAT_LIMIT)
  if (!text) throw new GameError('chat')
  return { channel, text }
}

export function applyRoomAction(
  room: RoomState, id: string, action: Exclude<Action, { kind: 'chat' }>, now: number, deps: GameDependencies,
): void {
  const member = room.members[id]
  if (!member || !online(member)) throw new GameError('unauthorized')
  const game = liveGame(room)
  switch (action.kind) {
    case 'join':
      if (!isLobby(room.phase)) throw new GameError('phase')
      if (member.joined) throw new GameError('duplicate')
      if (Object.values(room.members).filter(candidate => candidate.joined).length >= PLAYER_LIMIT) {
        throw new GameError('seatsFull')
      }
      member.joined = true
      break
    case 'leave':
      if (game) throw new GameError('phase')
      if (!member.joined) throw new GameError('forbidden')
      member.joined = false
      member.ready = false
      break
    case 'ready':
      if (!isLobby(room.phase)) throw new GameError('phase')
      if (!member.joined) throw new GameError('forbidden')
      if (member.ready === action.value) throw new GameError('duplicate')
      member.ready = action.value
      break
    case 'rename':
      if (!canRename(room, id)) throw new GameError('forbidden')
      member.nickname = validateNickname(room, action.nickname, id, now, deps.timings)
      break
    case 'forfeit':
      if (!game) throw new GameError('phase')
      if (!member.joined || !action.confirm) throw new GameError('forbidden')
      forfeit(room, member, 'quit')
      break
    case 'reset':
      if (room.phase !== 'GAME_RESULT') throw new GameError('phase')
      for (const candidate of Object.values(room.members)) candidate.ready = false
      changePhase(room, 'LOBBY', null)
      break
    default:
      if (!game) throw new GameError('phase')
      applyGameAction(room, game, id, action, now, deps.timings)
      break
  }
  room.revision++
  advanceRoom(room, now, deps)
}
