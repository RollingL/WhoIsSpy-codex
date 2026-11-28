import { DurableObject } from 'cloudflare:workers'
import { GameError, isLobby, online, TIMES } from '../game/model'
import type { GameDependencies, RoomState } from '../game/model'
import {
  addMember, advanceRoom, applyRoomAction, chatPermission, checkChat, cleanIdleRoom, matchesWindow,
  nextRoomDeadline, removeMember, setPresence, validateNickname,
} from '../game/room'
import { resultView, snapshot } from '../game/view'
import type { ActionRequest, ChatChannel, ChatMessage, ServerEvent, SessionResponse } from '../shared/protocol'
import { PING, PONG } from '../shared/protocol'
import { cookieToken, digest, equalDigests, errorResponse, json, newToken, readSessionBody, RENEW_WITHIN, SESSION_SECONDS, sessionCookie } from './http'
import { limitValue, WindowLimit } from './limits'
import { exceedsMessageLimit, parseMessage } from './messages'
import { CHAT_CHANNELS, RoomStore } from './store'
import type { SessionRecord } from './store'
import { pickWords, randomFraction } from './words'

export interface Env {
  ROOM: DurableObjectNamespace<GameRoom>
  ACCESS_CODE?: string
  MAX_ONLINE?: string
  MAX_CONNECTIONS?: string
  MAX_SESSIONS?: string
}

interface Attachment {
  id: string
  channel: ChatChannel | null
  openedAt: number
}

const MAX_TABS = 4

export class GameRoom extends DurableObject<Env> {
  protected readonly rules: GameDependencies = {
    timings: TIMES, id: () => crypto.randomUUID(), random: randomFraction, pickWords,
  }
  protected now(): number { return Date.now() }

  private readonly store = new RoomStore(this.ctx.storage)
  private readonly accessStamp = this.env.ACCESS_CODE ? digest(this.env.ACCESS_CODE) : Promise.resolve('')
  private readonly maxOnline = limitValue(this.env.MAX_ONLINE, 32, 8, 64)
  private readonly maxConnections = limitValue(this.env.MAX_CONNECTIONS, 64, this.maxOnline, 128)
  private readonly maxSessions = limitValue(this.env.MAX_SESSIONS, 128, this.maxOnline, 512)
  private readonly creationLimit = new WindowLimit(40, 60_000)
  private readonly globalCreationLimit = new WindowLimit(160, 60_000)
  private readonly passwordLimit = new WindowLimit(10, 60_000)
  private readonly messageLimit = new WindowLimit(24, 10_000)
  private readonly chatLimit = new WindowLimit(2, 1_500)
  private readonly attachments = new WeakMap<WebSocket, Attachment>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation)
    this.queue = next.catch(() => undefined)
    return next
  }

  private attachment(ws: WebSocket): Attachment | null {
    const cached = this.attachments.get(ws)
    if (cached) return cached
    const attached = ws.deserializeAttachment() as Attachment | null
    if (attached) this.attachments.set(ws, attached)
    return attached
  }

  private sockets(): { ws: WebSocket; attachment: Attachment }[] {
    return this.ctx.getWebSockets().flatMap(ws => {
      const attachment = this.attachment(ws)
      return ws.readyState === WebSocket.OPEN && attachment ? [{ ws, attachment }] : []
    })
  }

  private write(room: RoomState, edits?: Parameters<RoomStore['commit']>[2]): Promise<void> {
    let deadline = nextRoomDeadline(room, this.rules.timings)
    for (const session of Object.values(edits?.sessions ?? this.store.sessions)) {
      deadline = deadline === null ? session.expiresAt : Math.min(deadline, session.expiresAt)
    }
    return this.store.commit(room, deadline, edits)
  }

  private send(ws: WebSocket, event: ServerEvent): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false
    try {
      ws.send(JSON.stringify(event))
      return true
    } catch {
      ws.close(1011, 'Send failed')
      return false
    }
  }

  private sendSnapshot(ws: WebSocket, attachment: Attachment, now: number, includeHistory = false): void {
    const state = snapshot(this.store.room, attachment.id, now)
    const channel = state.me.channel
    const changed = channel !== attachment.channel
    const history = includeHistory || changed ? this.store.history(channel) : undefined
    if (this.send(ws, { type: 'snapshot', state, history }) && changed) {
      attachment.channel = channel
      ws.serializeAttachment(attachment)
    }
  }

  private broadcast(now: number): void {
    for (const { ws, attachment } of this.sockets()) {
      if (this.store.sessions[attachment.id]) this.sendSnapshot(ws, attachment, now)
    }
  }

  private async prepare(now: number, exclude?: WebSocket): Promise<void> {
    const stamp = await this.accessStamp
    const before = this.store.room
    const room = structuredClone(before)
    const expired = Object.values(this.store.sessions)
      .filter(session => session.expiresAt <= now || session.accessStamp !== stamp)
      .map(session => session.id)
    const sessions = expired.length ? { ...this.store.sessions } : undefined
    if (sessions) for (const id of expired) delete sessions[id]
    const valid = sessions ?? this.store.sessions
    const connected = new Set<string>()
    for (const { ws, attachment } of this.sockets()) {
      if (!valid[attachment.id]) {
        this.send(ws, { type: 'error', code: 'unauthorized' })
        ws.close(4401, 'Session expired')
      } else if (ws !== exclude) {
        connected.add(attachment.id)
      }
    }
    setPresence(room, connected, now)
    for (const id of expired) removeMember(room, id)
    advanceRoom(room, now, this.rules)
    const clean = cleanIdleRoom(room, now, this.rules.timings)
    const started = room.game && room.game.id !== before.game?.id
    await this.write(room, {
      sessions, expired,
      clear: clean ? CHAT_CHANNELS : started ? ['discussion', 'spectator'] : undefined,
    })
    if (before.revision !== room.revision) this.broadcast(now)
  }

  private findSession(tokenDigest: string | null): SessionRecord | undefined {
    return tokenDigest ? Object.values(this.store.sessions)
      .find(session => equalDigests(tokenDigest, session.tokenDigest)) : undefined
  }

  private validName(session: SessionRecord, now: number): boolean {
    const member = this.store.room.members[session.id]
    if (!member) return false
    try {
      validateNickname(this.store.room, member.nickname, session.id, now, this.rules.timings)
      return true
    } catch (error) {
      if (error instanceof GameError) return false
      throw error
    }
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname
    const token = cookieToken(request)
    const tokenDigest = token ? await digest(token) : null
    const isPost = path === '/api/session' && request.method === 'POST'
    const body = isPost ? await readSessionBody(request) : null
    if (isPost && !body) return errorResponse('malformed', 400)
    try {
      return await this.serialize(async () => {
        const now = this.now()
        await this.prepare(now)
        const session = this.findSession(tokenDigest)
        if (path === '/api/socket') return this.openSocket(session, now)
        if (path !== '/api/session') return errorResponse('malformed', 404)
        if (body) return this.createSession(request, session, body, now)
        return this.readSession(request, session, token, now)
      })
    } catch (error) {
      if (error instanceof GameError) {
        return errorResponse(error.code, error.code === 'nameTaken' ? 409 : 400)
      }
      return errorResponse('unavailable', 503)
    }
  }

  private sessionResponse(session: SessionRecord | undefined, request: Request, token?: string): Response {
    const member = session && this.store.room.members[session.id]
    const result: SessionResponse = {
      session: member ? { id: member.id, nickname: member.nickname } : null,
      passwordRequired: Boolean(this.env.ACCESS_CODE),
    }
    const response = json(result)
    if (token) response.headers.set('Set-Cookie', sessionCookie(request, token))
    return response
  }

  private async readSession(
    request: Request, session: SessionRecord | undefined, token: string | null, now: number,
  ): Promise<Response> {
    if (!session || !token || !this.validName(session, now)) return this.sessionResponse(undefined, request)
    if (session.expiresAt - now > RENEW_WITHIN) return this.sessionResponse(session, request)
    const renewed = { ...session, expiresAt: now + SESSION_SECONDS * 1000 }
    await this.write(this.store.room, { sessions: { ...this.store.sessions, [session.id]: renewed } })
    return this.sessionResponse(renewed, request, token)
  }

  private async createSession(
    request: Request, existing: SessionRecord | undefined, body: { nickname: string; password: string }, now: number,
  ): Promise<Response> {
    const stamp = await this.accessStamp
    const room = structuredClone(this.store.room)
    const network = request.headers.get('CF-Connecting-IP') ?? 'local'
    if (existing) {
      const member = room.members[existing.id]!
      if (member.joined && !isLobby(room.phase) && room.phase !== 'GAME_RESULT') {
        if (!this.validName(existing, now)) return errorResponse('forbidden', 403)
        return this.sessionResponse(existing, request)
      }
      member.nickname = validateNickname(room, body.nickname, member.id, now, this.rules.timings)
      room.revision++
      await this.write(room)
      if (online(member)) this.broadcast(now)
      return this.sessionResponse(existing, request)
    }
    if (!this.globalCreationLimit.allow('all', now) || !this.creationLimit.allow(network, now)) {
      return errorResponse('rate', 429)
    }
    if (stamp && this.passwordLimit.blocked(network, now)) return errorResponse('rate', 429)
    if (stamp && !equalDigests(await digest(body.password), stamp)) {
      this.passwordLimit.allow(network, now)
      return errorResponse('password', 403)
    }
    if (Object.values(room.members).filter(online).length >= this.maxOnline || this.sockets().length >= this.maxConnections) {
      return errorResponse('roomFull', 429)
    }
    const id = crypto.randomUUID()
    const nickname = validateNickname(room, body.nickname, id, now, this.rules.timings)
    const sessions = { ...this.store.sessions }
    const expired: string[] = []
    if (Object.keys(sessions).length >= this.maxSessions) {
      const oldest = Object.values(room.members).filter(member => !member.joined && member.offlineSince !== null &&
        member.offlineSince + this.rules.timings.disconnect <= now)
        .sort((a, b) => a.offlineSince! - b.offlineSince!)[0]
      if (!oldest) return errorResponse('roomFull', 429)
      expired.push(oldest.id)
      delete sessions[oldest.id]
      removeMember(room, oldest.id)
    }
    const token = newToken()
    const session = { id, tokenDigest: await digest(token), accessStamp: stamp, expiresAt: now + SESSION_SECONDS * 1000 }
    sessions[id] = session
    addMember(room, id, nickname, now)
    await this.write(room, { sessions, expired })
    return this.sessionResponse(session, request, token)
  }

  private async openSocket(session: SessionRecord | undefined, now: number): Promise<Response> {
    if (!session) return errorResponse('unauthorized', 401)
    if (!this.validName(session, now)) return errorResponse('nameTaken', 409)
    const sockets = this.sockets()
    const own = sockets.filter(({ attachment }) => attachment.id === session.id)
    if (!own.length && new Set(sockets.map(({ attachment }) => attachment.id)).size >= this.maxOnline) {
      return errorResponse('roomFull', 429)
    }
    if (own.length < MAX_TABS && sockets.length >= this.maxConnections) return errorResponse('roomFull', 429)
    if (own.length >= MAX_TABS) {
      own.sort((a, b) => a.attachment.openedAt - b.attachment.openedAt)[0]!.ws.close(4408, 'Another tab connected')
    }

    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket]
    const attachment: Attachment = { id: session.id, channel: null, openedAt: now }
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(attachment)
    this.attachments.set(server, attachment)
    const before = this.store.room
    const room = structuredClone(before)
    setPresence(room, new Set([...sockets.map(entry => entry.attachment.id), session.id]), now)
    advanceRoom(room, now, this.rules)
    try {
      await this.write(room)
    } catch (error) {
      server.close(1011, 'Storage unavailable')
      throw error
    }
    if (before.revision !== room.revision) this.broadcast(now)
    else this.sendSnapshot(server, attachment, now, true)
    return new Response(null, { status: 101, webSocket: client, headers: { 'Cache-Control': 'no-store' } })
  }

  private async apply(ws: WebSocket, id: string, request: ActionRequest, now: number): Promise<void> {
    const receipt = { id, previous: this.store.receipts(id), requestId: request.id }
    const acknowledge = () => this.send(ws, { type: 'ack', id: request.id, ok: true })
    if (receipt.previous.includes(request.id)) {
      acknowledge()
      return
    }

    const before = this.store.room
    try {
      if (!matchesWindow(before, request)) throw new GameError('stale')
      if (request.action.kind === 'chat') {
        if (!this.chatLimit.allow(id, now)) throw new GameError('rate')
        const { channel, text } = checkChat(before, id, request.action.text)
        const message: ChatMessage = {
          id: crypto.randomUUID(), channel, text, at: now, playerId: id, nickname: before.members[id]!.nickname,
        }
        await this.write(before, { chat: message, receipt })
        for (const target of this.sockets()) {
          if (chatPermission(before, target.attachment.id).channel === channel) {
            this.send(target.ws, { type: 'chat', message })
          }
        }
      } else {
        const room = structuredClone(before)
        applyRoomAction(room, id, request.action, now, this.rules)
        await this.write(room, { receipt })
        if (room.revision !== before.revision) this.broadcast(now)
      }
      acknowledge()
    } catch (error) {
      const attachment = this.attachment(ws)
      if (error instanceof GameError && error.code === 'stale' && attachment) {
        this.sendSnapshot(ws, attachment, now)
      }
      this.send(ws, {
        type: 'ack', id: request.id, ok: false,
        code: error instanceof GameError ? error.code : 'unavailable',
      })
    }
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== 'string') {
      ws.close(1003, 'Text messages only')
      return
    }
    if (exceedsMessageLimit(data)) {
      ws.close(1009, 'Message too large')
      return
    }
    const message = parseMessage(data)
    await this.serialize(async () => {
      if (ws.readyState !== WebSocket.OPEN) return
      const now = this.now()
      const attachment = this.attachment(ws)
      if (!attachment) {
        ws.close(4401, 'Session required')
        return
      }
      if (!this.messageLimit.allow(attachment.id, now)) {
        const event = message?.type === 'action'
          ? { type: 'ack', id: message.id, ok: false, code: 'rate' } as const
          : { type: 'error', code: 'rate' } as const
        this.send(ws, event)
        return
      }
      await this.prepare(now)
      if (!this.store.sessions[attachment.id]) return
      if (!message) this.send(ws, { type: 'error', code: 'malformed' })
      else if (message.type === 'sync') this.sendSnapshot(ws, attachment, now, true)
      else if (message.type === 'previousResult') {
        this.send(ws, { type: 'previousResult', result: isLobby(this.store.room.phase) ? resultView(this.store.room.game) : null })
      } else await this.apply(ws, attachment.id, message, now)
    })
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    if (code !== 1006 && ws.readyState !== WebSocket.CLOSED) ws.close()
    await this.serialize(() => this.prepare(this.now(), ws))
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    ws.close(1011, 'Connection error')
    await this.serialize(() => this.prepare(this.now(), ws))
  }

  async alarm(): Promise<void> {
    await this.serialize(async () => {
      this.store.alarmFired()
      await this.prepare(this.now())
    })
  }
}
