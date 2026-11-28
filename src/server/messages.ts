import type { Action, ActionRequest } from '../shared/protocol'
import { MAX_MESSAGE_BYTES } from '../shared/protocol'
import { record } from './http'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const encoder = new TextEncoder()

export type ClientMessage = ActionRequest | { type: 'sync' } | { type: 'previousResult' }

export function exceedsMessageLimit(message: string): boolean {
  return message.length > MAX_MESSAGE_BYTES || encoder.encode(message).byteLength > MAX_MESSAGE_BYTES
}

function parseAction(value: unknown): Action | null {
  const action = record(value)
  switch (action?.kind) {
    case 'join': return { kind: 'join' }
    case 'leave': return { kind: 'leave' }
    case 'seen': return { kind: 'seen' }
    case 'endDiscussion': return { kind: 'endDiscussion' }
    case 'reset': return { kind: 'reset' }
    case 'ready': return typeof action.value === 'boolean' ? { kind: 'ready', value: action.value } : null
    case 'forfeit': return action.confirm === true ? { kind: 'forfeit', confirm: true } : null
    case 'rename': return typeof action.nickname === 'string' ? { kind: 'rename', nickname: action.nickname } : null
    case 'describe': return typeof action.text === 'string' ? { kind: 'describe', text: action.text } : null
    case 'chat': return typeof action.text === 'string' ? { kind: 'chat', text: action.text } : null
    case 'vote': return typeof action.target === 'string' && uuid.test(action.target) ? { kind: 'vote', target: action.target } : null
    default: return null
  }
}

export function parseMessage(raw: string): ClientMessage | null {
  try {
    const value = record(JSON.parse(raw))
    if (value?.type === 'sync') return { type: 'sync' }
    if (value?.type === 'previousResult') return { type: 'previousResult' }
    if (value?.type !== 'action') return null
    const { id, gameId, round, version } = value
    const action = parseAction(value.action)
    if (!action || typeof id !== 'string' || !uuid.test(id) ||
        (gameId !== null && (typeof gameId !== 'string' || !uuid.test(gameId))) ||
        typeof round !== 'number' || !Number.isSafeInteger(round) || round < 0 ||
        typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null
    return { type: 'action', id, gameId, round, version, action }
  } catch {
    return null
  }
}
