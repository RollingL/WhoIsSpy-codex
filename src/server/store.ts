import type { RoomState } from '../game/model'
import { createRoom } from '../game/model'
import type { ChatChannel, ChatMessage } from '../shared/protocol'

export const CHAT_CHANNELS: ChatChannel[] = ['public', 'discussion', 'spectator']

export interface SessionRecord {
  id: string
  tokenDigest: string
  accessStamp: string
  expiresAt: number
}

interface Edits {
  sessions?: Record<string, SessionRecord>
  chat?: ChatMessage
  receipt?: { id: string; previous: string[]; requestId: string }
  expired?: string[]
  clear?: ChatChannel[]
}

export class RoomStore {
  room: RoomState
  sessions: Record<string, SessionRecord>
  private readonly histories: Record<ChatChannel, ChatMessage[]>
  private scheduled: number | null | undefined

  constructor(private readonly storage: DurableObjectStorage) {
    this.room = storage.kv.get<RoomState>('room') ?? createRoom()
    this.sessions = storage.kv.get<Record<string, SessionRecord>>('sessions') ?? {}
    this.histories = {
      public: storage.kv.get<ChatMessage[]>('chat:public') ?? [],
      discussion: storage.kv.get<ChatMessage[]>('chat:discussion') ?? [],
      spectator: storage.kv.get<ChatMessage[]>('chat:spectator') ?? [],
    }
  }

  history(channel: ChatChannel): ChatMessage[] {
    return this.histories[channel]
  }

  receipts(id: string): string[] {
    return this.storage.kv.get<string[]>(`receipt:${id}`) ?? []
  }

  alarmFired(): void {
    this.scheduled = null
  }

  async commit(room: RoomState, alarm: number | null, edits: Edits = {}): Promise<void> {
    if (this.scheduled === undefined) this.scheduled = await this.storage.getAlarm()
    const { sessions, chat, receipt, expired, clear } = edits
    const roomChanged = room.revision !== this.room.revision
    if (!roomChanged && !sessions && !chat && !receipt && !expired?.length && !clear?.length && alarm === this.scheduled) return
    const chatHistory = chat ? [...this.histories[chat.channel], chat].slice(-100) : null

    // SQLite coalesces the writes and the alarm into one atomic batch.
    const kv = this.storage.kv
    const writes: Promise<unknown>[] = []
    if (roomChanged) kv.put('room', room)
    if (sessions) kv.put('sessions', sessions)
    if (receipt) kv.put(`receipt:${receipt.id}`, [...receipt.previous.slice(-95), receipt.requestId])
    if (expired) for (const id of expired) kv.delete(`receipt:${id}`)
    if (clear) for (const channel of clear) if (this.histories[channel].length) kv.delete(`chat:${channel}`)
    if (chat && chatHistory) kv.put(`chat:${chat.channel}`, chatHistory)
    if (alarm !== this.scheduled) {
      writes.push(alarm === null ? this.storage.deleteAlarm() : this.storage.setAlarm(alarm))
    }
    await Promise.all(writes)
    await this.storage.sync()

    this.room = room
    if (sessions) this.sessions = sessions
    if (clear) for (const channel of clear) this.histories[channel] = []
    if (chat && chatHistory) this.histories[chat.channel] = chatHistory
    this.scheduled = alarm
  }
}
