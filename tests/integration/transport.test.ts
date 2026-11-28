import { buildSync } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import type { WebSocket as TestSocket } from 'miniflare'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Action, ActionRequest, ServerEvent, Snapshot } from '../../src/shared/protocol'

const ORIGIN = 'http://localhost'
const entry = buildSync({
  entryPoints: ['tests/integration/entry.ts'], bundle: true, write: false, format: 'esm',
  external: ['cloudflare:workers'], target: 'es2022',
}).outputFiles[0]!.text

function runtime(bindings: Record<string, string> = {}) {
  return new Miniflare(convertV4MiniflareOptions({
    name: 'undercover-tests',
    modules: true,
    script: entry,
    compatibilityDate: '2026-11-18',
    durableObjects: { ROOM: { className: 'GameRoom', useSQLite: true } },
    unsafeInspectDurableObjects: true,
    bindings,
  }))
}

class Peer {
  readonly events: ServerEvent[] = []
  state: Snapshot | null = null

  constructor(readonly socket: TestSocket) {
    socket.addEventListener('message', event => {
      const item = JSON.parse(String(event.data)) as ServerEvent
      this.events.push(item)
      if (item.type === 'snapshot') this.state = item.state
    })
    socket.accept()
  }

  async waitFor(test: (state: Snapshot) => boolean): Promise<Snapshot> {
    await expect.poll(() => this.state && test(this.state), { interval: 20 }).toBe(true)
    return this.state!
  }

  envelope(action: Action): ActionRequest {
    const { gameId, version, round } = this.state!
    return { type: 'action', id: crypto.randomUUID(), action, gameId, version, round }
  }

  async send(request: ActionRequest) {
    const after = this.events.length
    this.socket.send(JSON.stringify(request))
    const ack = () => this.events.slice(after).find(event => event.type === 'ack' && event.id === request.id)
    await expect.poll(() => !!ack(), { interval: 20 }).toBe(true)
    return ack()
  }

  async act(action: Action): Promise<void> {
    expect(await this.send(this.envelope(action))).toMatchObject({ ok: true })
  }
}

let mf: Miniflare
beforeEach(() => { mf = runtime() })
afterEach(async () => { await mf.dispose() })

async function signup(nickname: string, password?: string) {
  return mf.dispatchFetch(`${ORIGIN}/api/session`, {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, password }),
  })
}

async function credentials(nickname: string, password?: string) {
  const response = await signup(nickname, password)
  expect(response.status).toBe(200)
  const cookie = response.headers.get('set-cookie')!
  expect(cookie).toMatch(/HttpOnly; SameSite=Strict/)
  const { session } = await response.json() as { session: { id: string } }
  return { id: session.id, cookie: cookie.split(';')[0]! }
}

async function connect(cookie: string): Promise<Peer> {
  const response = await mf.dispatchFetch(`${ORIGIN}/api/socket`, {
    headers: { Upgrade: 'websocket', Origin: ORIGIN, Cookie: cookie },
  })
  expect(response.status).toBe(101)
  const peer = new Peer(response.webSocket!)
  await peer.waitFor(state => state.members.some(member => member.id === state.me.id && member.online))
  return peer
}

describe('Worker 和 SQLite Durable Object', () => {
  it('建立匿名会话，拒绝重复昵称、跨源 WS 和无 Cookie 连接', async () => {
    const user = await credentials('小王')
    expect((await signup('小王')).status).toBe(409)
    const unauthenticated = await mf.dispatchFetch(`${ORIGIN}/api/socket`, {
      headers: { Upgrade: 'websocket', Origin: ORIGIN },
    })
    expect(unauthenticated.status).toBe(401)
    const remote = await mf.dispatchFetch(`${ORIGIN}/api/socket`, {
      headers: { Upgrade: 'websocket', Origin: 'https://foreign.example', Cookie: user.cookie },
    })
    expect(remote.status).toBe(403)
    const restore = await mf.dispatchFetch(`${ORIGIN}/api/session`, { headers: { Cookie: user.cookie } })
    expect(restore.headers.get('cache-control')).toBe('no-store')
    expect(await restore.json()).toMatchObject({ session: { id: user.id, nickname: '小王' } })
    expect((await connect(user.cookie)).state?.me.id).toBe(user.id)
  })

  it('多标签并发共用一个席位，重放相同请求只发送一条聊天', async () => {
    const user = await credentials('小陈')
    const [first, second] = await Promise.all([connect(user.cookie), connect(user.cookie)])
    const join = first.envelope({ kind: 'join' })
    const [a, b] = await Promise.all([first.send(join), second.send(second.envelope({ kind: 'join' }))])
    expect([a, b].filter(reply => reply?.type === 'ack' && reply.ok)).toHaveLength(1)
    await second.waitFor(state => state.members.find(member => member.id === user.id)?.joined === true)
    const message = first.envelope({ kind: 'chat', text: '同一条消息' })
    expect(await first.send(message)).toMatchObject({ ok: true })
    expect(await second.send(message)).toMatchObject({ ok: true })
    expect(second.events.filter(event => event.type === 'chat')).toHaveLength(1)
    first.socket.close()
    second.socket.send('invalid JSON')
    await expect.poll(() => second.events.some(event => event.type === 'error' && event.code === 'malformed')).toBe(true)
    expect(second.state?.members).toHaveLength(1)
    expect(second.state?.members[0]?.online).toBe(true)
  })

  it('由 Alarm 开局，并给各连接发送各自快照和隔离频道事件', async () => {
    const users = await Promise.all(['甲号', '乙号', '丙号', '第四人'].map(name => credentials(name)))
    const [first, second, third, observer] = await Promise.all(users.map(user => connect(user.cookie))) as [Peer, Peer, Peer, Peer]
    const players = [first, second, third]
    await Promise.all(players.map(peer => peer.act({ kind: 'join' })))
    await Promise.all(players.map(peer => peer.act({ kind: 'ready', value: true })))
    const countdown = await observer.waitFor(state => state.phase === 'COUNTDOWN')
    await observer.waitFor(state => state.phase === 'WORD_REVEAL')
    expect(observer.state?.version).toBeGreaterThan(countdown.version)
    expect(JSON.stringify(observer.state)).not.toMatch(/纸飞机|风筝|civilian|undercover/)
    await Promise.all(players.map(async peer => {
      const state = await peer.waitFor(s => s.phase === 'WORD_REVEAL')
      expect(['纸飞机', '风筝']).toContain(state.me.word)
      await peer.act({ kind: 'seen' })
    }))
    for (let index = 0; index < 3; index++) {
      const state = await observer.waitFor(s => s.phase === 'DESCRIBING' && s.descriptions.length === index)
      const speaker = players.find(peer => peer.state?.me.id === state.turn)!
      await speaker.waitFor(s => s.version === state.version)
      await speaker.act({ kind: 'describe', text: '公园里比较常见' })
    }
    await observer.waitFor(state => state.phase === 'DISCUSSING')
    await observer.act({ kind: 'chat', text: '旁观反馈' })
    await first.waitFor(state => state.phase === 'DISCUSSING')
    const snapshots = first.events.filter(event => event.type === 'snapshot').length
    await first.act({ kind: 'chat', text: '仅存活玩家讨论' })
    await expect.poll(() => second.events.some(event => event.type === 'chat' && event.message.text === '仅存活玩家讨论')).toBe(true)
    expect(first.events.filter(event => event.type === 'snapshot')).toHaveLength(snapshots)
    expect(first.events.some(event => event.type === 'chat' && event.message.channel === 'spectator')).toBe(false)
    expect(observer.events.some(event => event.type === 'chat' && event.message.channel === 'discussion')).toBe(false)
  })

  it('可选口令默认关闭，启用后会话凭证无需重传口令', async () => {
    await mf.dispose()
    mf = runtime({ ACCESS_CODE: 'fixture password' })
    expect((await signup('访客')).status).toBe(403)
    const registered = await credentials('访客', 'fixture password')
    expect((await connect(registered.cookie)).state?.me.id).toBe(registered.id)
  })
})
