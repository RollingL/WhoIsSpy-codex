import { buildSync } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import type { WebSocket as TestSocket } from 'miniflare'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Action, ActionRequest, ServerEvent, Snapshot } from '../../src/shared/protocol'

const ORIGIN = 'http://localhost'
function bundle(path: string): string {
  return buildSync({
    entryPoints: [path], bundle: true, write: false, format: 'esm',
    external: ['cloudflare:workers'], target: 'es2022',
  }).outputFiles[0]!.text
}

const entry = bundle('tests/integration/entry.ts')

function runtime(bindings: Record<string, string> = {}, script = entry) {
  return new Miniflare(convertV4MiniflareOptions({
    name: 'undercover-tests',
    modules: true,
    script,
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

async function startPlayers(peers: Peer[]): Promise<void> {
  await Promise.all(peers.map(peer => peer.act({ kind: 'join' })))
  await Promise.all(peers.map(peer => peer.act({ kind: 'ready', value: true })))
  await Promise.all(peers.map(peer => peer.waitFor(state => state.phase === 'WORD_REVEAL')))
}

async function throughDescriptions(peers: Peer[]): Promise<void> {
  await Promise.all(peers.map(peer => peer.act({ kind: 'seen' })))
  for (let index = 0; index < peers.length; index++) {
    const state = await peers[0]!.waitFor(s => s.phase === 'DESCRIBING' && s.descriptions.length === index)
    const speaker = peers.find(peer => peer.state?.me.id === state.turn)!
    await speaker.waitFor(s => s.version === state.version)
    await speaker.act({ kind: 'describe', text: `公开线索 ${index + 1}` })
  }
  await Promise.all(peers.map(peer => peer.waitFor(state => state.phase === 'DISCUSSING')))
}

it('休眠保留 WS 附件，冷重启后恢复词语、描述、票和去重记录', async () => {
  const users = await Promise.all(['玩家甲', '玩家乙', '玩家丙'].map(name => credentials(name)))
  const peers = await Promise.all(users.map(user => connect(user.cookie)))
  await startPlayers(peers)
  await throughDescriptions(peers)
  await Promise.all(peers.map(peer => peer.act({ kind: 'endDiscussion' })))
  await Promise.all(peers.map(peer => peer.waitFor(state => state.phase === 'VOTING')))
  const player = peers[0]!
  const original = player.state!
  const request = player.envelope({ kind: 'vote', target: users[1]!.id })
  const rejected = player.envelope({ kind: 'vote', target: users[2]!.id })
  const [accepted, duplicate] = await Promise.all([player.send(request), player.send(rejected)])
  expect(accepted).toMatchObject({ ok: true })
  expect(duplicate).toMatchObject({ ok: false, code: 'duplicate' })

  await mf.unsafeEvictDurableObject('undercover-tests', 'GameRoom', { name: 'public-room-v1', webSockets: 'hibernate' })
  const eventCount = player.events.length
  player.socket.send('{"type":"ping"}')
  await expect.poll(() => player.events.slice(eventCount).some(event => event.type === 'pong')).toBe(true)
  expect(await player.send(request)).toMatchObject({ ok: true })
  expect(player.state?.me.id).toBe(original.me.id)

  await mf.unsafeEvictDurableObject('undercover-tests', 'GameRoom', { name: 'public-room-v1', webSockets: 'close' })
  const resumed = await connect(users[0]!.cookie)
  expect(resumed.state?.gameId).toBe(original.gameId)
  expect(resumed.state?.me).toMatchObject({ id: original.me.id, word: original.me.word, voted: true })
  expect(resumed.state?.descriptions).toEqual(original.descriptions)
  expect(resumed.state?.voteCount).toEqual({ eligible: 3, received: 1 })
  expect(await resumed.send(request)).toMatchObject({ ok: true })
})

it('拒绝过期上下文、错误请求及超长的 WS 数据', async () => {
  const user = await credentials('状态检验')
  const peer = await connect(user.cookie)
  const action = peer.envelope({ kind: 'join' })
  expect(await peer.send({ ...action, version: action.version + 1 })).toMatchObject({ code: 'stale', ok: false })
  expect(await peer.send({ ...action, gameId: crypto.randomUUID() })).toMatchObject({ code: 'stale', ok: false })
  expect(await peer.send({ ...action, round: action.round + 1 })).toMatchObject({ code: 'stale', ok: false })
  peer.socket.send(JSON.stringify({ ...action, id: 'bad-format' }))
  await expect.poll(() => peer.events.some(event => event.type === 'error' && event.code === 'malformed')).toBe(true)
  expect(peer.state?.members[0]?.joined).toBe(false)
  const closed = new Promise<number>(resolve =>
    peer.socket.addEventListener('close', event => resolve(event.code), { once: true }))
  peer.socket.send('长'.repeat(1400))
  expect(await closed).toBe(1009)
})

it('默认同时接入 8 名玩家和 24 名旁观者，达到连接边界时保护已入场者', async () => {
  const users = await Promise.all(Array.from({ length: 32 }, (_, index) => credentials(`好友${index + 1}`)))
  const peers = await Promise.all(users.map(user => connect(user.cookie)))
  expect((await signup('候补观众')).status).toBe(429)
  const players = peers.slice(0, 8)
  const watchers = peers.slice(8)
  await startPlayers(players)
  await Promise.all(watchers.map(peer => peer.waitFor(state =>
    state.phase === 'WORD_REVEAL' && state.me.word === null &&
    state.members.filter(member => member.joined).length === 8 && state.members.length === 32)))
  await throughDescriptions(players)
  await watchers[0]!.act({ kind: 'chat', text: '旁观频道验证' })
  await expect.poll(() => watchers.every(peer => peer.events.some(event =>
    event.type === 'chat' && event.message.text === '旁观频道验证'))).toBe(true)
  expect(players.every(peer => peer.events.every(event => event.type !== 'chat'))).toBe(true)
})

it('生产入口可直接由 workerd 加载，并访问同一 SQLite 房间', async () => {
  await mf.dispose()
  mf = runtime({}, bundle('src/server/index.ts'))
  const member = await credentials('生产入口验证')
  const peer = await connect(member.cookie)
  await peer.act({ kind: 'join' })
  expect(peer.state?.members.find(candidate => candidate.id === member.id)?.joined).toBe(true)
})

it('HTTPS 使用受保护的主机 Cookie，昵称和公开玩家 ID 无法替代凭证', async () => {
  const secureOrigin = 'https://undercover.example'
  const response = await mf.dispatchFetch(secureOrigin + '/api/session', {
    method: 'POST', headers: { Origin: secureOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: '安全会话' }),
  })
  expect(response.status).toBe(200)
  const cookie = response.headers.get('set-cookie') ?? ''
  expect(cookie.startsWith('__Host-undercover=')).toBe(true)
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) {
    expect(cookie.includes(attribute)).toBe(true)
  }
  const { session } = await response.json() as { session: { id: string; nickname: string } }
  expect(Object.keys(session).sort()).toEqual(['id', 'nickname'])
  const spoof = await mf.dispatchFetch(secureOrigin + '/api/socket', {
    headers: { Origin: secureOrigin, Upgrade: 'websocket', Cookie: '__Host-undercover=' + session.id },
  })
  expect(spoof.status).toBe(401)
})

it('不同会话提交相同请求 ID 时，服务端仍分配不同聊天消息 ID', async () => {
  const users = await Promise.all(['消息甲', '消息乙'].map(name => credentials(name)))
  const [first, second] = await Promise.all(users.map(user => connect(user.cookie))) as [Peer, Peer]
  const request = first.envelope({ kind: 'chat', text: '消息甲内容' })
  expect(await first.send(request)).toMatchObject({ ok: true })
  expect(await second.send({ ...request, action: { kind: 'chat', text: '消息乙内容' } })).toMatchObject({ ok: true })
  const messages = second.events.flatMap(event => event.type === 'chat' ? [event.message] : [])
  expect(messages).toHaveLength(2)
  expect(messages[0]?.id).not.toBe(messages[1]?.id)
  expect(messages.map(message => message.playerId)).toEqual(users.map(user => user.id))
})
