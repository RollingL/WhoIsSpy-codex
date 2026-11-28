import { ERRORS, PING } from '../shared/protocol'
import type { Action, ActionWindow, ServerEvent } from '../shared/protocol'
import { requestSession } from './session'

export type ConnectionStatus = 'connecting' | 'online' | 'reconnecting' | 'offline' | 'superseded'

interface Pending {
  wire: string
  resolve: (message?: string) => void
  timeout: number
}

interface Observer {
  status(next: ConnectionStatus): void
  event(event: ServerEvent): void
  expired(): void
}

const SEND_TIMEOUT = 12_000
const PING_INTERVAL = 26_000
const PING_TIMEOUT = 5_000

export class RoomConnection {
  private socket: WebSocket | null = null
  private ready = false
  private disposed = false
  private suspended = false
  private superseded = false
  private tries = 0
  private reconnectTimer = 0
  private healthTimer = 0
  private heartbeat = 0
  private pending = new Map<string, Pending>()

  constructor(private readonly observer: Observer) {
    window.addEventListener('online', this.wake)
    window.addEventListener('offline', this.offline)
    window.addEventListener('pagehide', this.hide)
    window.addEventListener('pageshow', this.wake)
    document.addEventListener('visibilitychange', this.visibility)
    this.heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible' && this.ready) this.probe(false)
    }, PING_INTERVAL)
    this.connect()
  }

  private connect = (): void => {
    window.clearTimeout(this.reconnectTimer)
    if (this.disposed || this.suspended || this.superseded || this.socket) return
    if (!navigator.onLine) {
      this.offline()
      return
    }
    this.observer.status(this.tries ? 'reconnecting' : 'connecting')
    const url = new URL('/api/socket', location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    this.socket = socket
    this.healthTimer = window.setTimeout(() => this.lose(socket), 8_000)
    socket.addEventListener('message', message => {
      if (this.socket !== socket || this.disposed || typeof message.data !== 'string') return
      let event: ServerEvent
      try { event = JSON.parse(message.data) as ServerEvent } catch { return }
      if (this.ready || event.type === 'snapshot') window.clearTimeout(this.healthTimer)
      if (event.type === 'ack') {
        this.finish(event.id, event.ok ? undefined : ERRORS[event.code])
        return
      }
      if (event.type === 'error' && event.code === 'unauthorized') {
        this.expire()
        return
      }
      this.observer.event(event)
      if (event.type === 'snapshot' && !this.ready) {
        this.ready = true
        this.tries = 0
        this.observer.status('online')
        for (const item of this.pending.values()) {
          if (!this.transmit(item.wire)) break
        }
      }
    })
    socket.addEventListener('close', event => {
      if (this.socket !== socket) return
      if (event.code === 4401) {
        this.expire()
      } else if (event.code === 4408) {
        this.detach()
        this.superseded = true
        this.observer.status('superseded')
      } else {
        this.lose(socket)
      }
    })
  }

  private finish(id: string, message?: string): void {
    const item = this.pending.get(id)
    if (!item) return
    window.clearTimeout(item.timeout)
    this.pending.delete(id)
    item.resolve(message)
  }

  private detach(): void {
    const socket = this.socket
    this.socket = null
    this.ready = false
    window.clearTimeout(this.healthTimer)
    window.clearTimeout(this.reconnectTimer)
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000)
  }

  private expire(): void {
    this.dispose()
    this.observer.expired()
  }

  private lose(socket: WebSocket): void {
    if (this.socket !== socket) return
    this.detach()
    if (this.disposed || this.suspended) return
    if (!navigator.onLine) { this.offline(); return }

    this.tries++
    const attempt = this.tries
    this.observer.status('reconnecting')
    if (attempt % 3 === 2) {
      void requestSession().then(data => {
        if (!this.disposed && this.tries === attempt && !data.session) this.expire()
      }).catch(() => undefined)
    }
    const backoff = Math.min(18_000, 500 * 2 ** Math.min(attempt, 6))
    const delay = backoff * (0.55 + Math.random() * 0.55)
    this.reconnectTimer = window.setTimeout(this.connect, delay)
  }

  private probe(resync: boolean): void {
    const socket = this.socket
    if (!socket || !this.ready || socket.readyState !== WebSocket.OPEN) return
    window.clearTimeout(this.healthTimer)
    this.healthTimer = window.setTimeout(() => this.lose(socket), PING_TIMEOUT)
    if (this.transmit(PING) && resync) this.transmit('{"type":"sync"}')
  }

  private transmit(wire: string): boolean {
    const socket = this.socket
    if (socket?.readyState !== WebSocket.OPEN) return false
    try {
      socket.send(wire)
      return true
    } catch {
      this.lose(socket)
      return false
    }
  }

  private offline = (): void => {
    if (this.disposed) return
    this.detach()
    this.observer.status('offline')
  }

  private hide = (): void => {
    this.suspended = true
    this.detach()
  }

  private wake = (): void => {
    if (this.disposed || this.superseded) return
    this.suspended = false
    if (!navigator.onLine) { this.offline(); return }
    if (this.ready) this.probe(true)
    else if (!this.socket) this.connect()
  }

  private visibility = (): void => {
    if (document.visibilityState === 'visible') this.wake()
  }

  retry(): void {
    this.superseded = false
    this.detach()
    this.wake()
  }

  send(action: Action, context: ActionWindow): Promise<string | undefined> {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return Promise.resolve('连接恢复后再试。')
    if (this.pending.size >= 6) return Promise.resolve('请等待上一项操作完成。')
    const id = crypto.randomUUID()
    const { gameId, round, version } = context
    const wire = JSON.stringify({ type: 'action', id, gameId, round, version, action })
    return new Promise(resolve => {
      const timeout = window.setTimeout(() => this.finish(id, '暂未收到确认，请查看最新状态后再试。'), SEND_TIMEOUT)
      this.pending.set(id, { wire, timeout, resolve })
      this.transmit(wire)
    })
  }

  previousResult(): void {
    if (this.ready) this.transmit('{"type":"previousResult"}')
  }

  dispose(): void {
    this.disposed = true
    this.detach()
    window.clearInterval(this.heartbeat)
    window.removeEventListener('online', this.wake)
    window.removeEventListener('offline', this.offline)
    window.removeEventListener('pagehide', this.hide)
    window.removeEventListener('pageshow', this.wake)
    document.removeEventListener('visibilitychange', this.visibility)
    for (const id of this.pending.keys()) this.finish(id, '连接已关闭。')
  }
}
