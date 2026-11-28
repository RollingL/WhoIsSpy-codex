import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, Fingerprint, MessageCircle, Send } from 'lucide-react'
import type { Action, ChatMessage, Snapshot } from '../shared/protocol'
import { CHAT_LIMIT, DESCRIPTION_LIMIT } from '../shared/protocol'
import { textValue, visibleLength } from '../shared/text'
import { Avatar } from './ui'

interface Item {
  id: string
  playerId?: string
  nickname?: string
  at: number
  text: string
  caption?: string
}

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function Composer({ mode, enabled, send }: {
  mode: 'chat' | 'describe' | 'paused'; enabled: boolean; send(action: Action): Promise<string | undefined>
}) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [fault, setFault] = useState('')
  const describe = mode === 'describe'
  const paused = mode === 'paused'
  const limit = describe ? DESCRIPTION_LIMIT : CHAT_LIMIT
  const count = visibleLength(input)
  const permitted = !!textValue(input, limit)
  const label = describe ? '正式描述' : '聊天消息'
  return <form className="composer" onSubmit={async event => {
    event.preventDefault()
    if (!enabled || paused || !permitted || busy) return
    const current = input
    setBusy(true)
    setFault('')
    const error = await send({ kind: describe ? 'describe' : 'chat', text: current })
    setBusy(false)
    if (error) setFault(error)
    else setInput(value => value === current ? '' : value)
  }}>
    {fault && <div className="composer-error" role="alert">{fault}</div>}
    <div className="composer-row">
      <div className="composer-field">
        <input aria-label={label} type="text" autoComplete="off" maxLength={limit * 12} value={input}
          enterKeyHint="send" disabled={paused}
          onChange={event => setInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault()
          }}
          placeholder={paused ? '当前阶段暂停聊天' : describe ? '描述你的词语…' : '输入消息…'} />
        {!paused && (describe || count > limit - 30) && <span className={count > limit ? 'limit-over' : ''}>{count}/{limit}</span>}
      </div>
      <button type="submit" className="send-button" aria-label={describe ? '提交描述' : '发送消息'}
        disabled={!enabled || paused || !permitted || busy}><Send size={19} /></button>
    </div>
  </form>
}

export function Feed({ state, history, enabled, send }: {
  state: Snapshot; history: ChatMessage[]; enabled: boolean; send(action: Action): Promise<string | undefined>
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const last = useRef(new Set<string>())
  const channelRef = useRef('')
  const [unread, setUnread] = useState(0)
  const channel = state.me.channel
  const items = useMemo(() => {
    const names = new Map(state.players.map(player => [player.id, player.nickname]))
    const events: Item[] = history.map(message => ({
      id: message.id, playerId: message.playerId, nickname: message.nickname, at: message.at, text: message.text,
    }))
    for (const description of state.descriptions) {
      const nickname = names.get(description.playerId) ?? '离场玩家'
      events.push({
        id: `d:${state.gameId}:${description.round}:${description.attempt}:${description.playerId}`,
        at: description.at,
        ...(description.text === null ? { text: `${nickname} 超时跳过了描述` } : {
          playerId: description.playerId, nickname, text: description.text,
          caption: `第 ${description.round} 轮 · ${description.attempt === 1 ? '描述' : '补充描述'}`,
        }),
      })
    }
    return events.sort((a, b) => a.at - b.at)
  }, [history, state.descriptions, state.gameId, state.players])

  useLayoutEffect(() => {
    const list = scroller.current
    if (!list) return
    if (channel !== channelRef.current) {
      channelRef.current = channel
      atBottom.current = true
    }
    if (atBottom.current) {
      list.scrollTop = list.scrollHeight
      setUnread(0)
    } else {
      const count = items.filter(item => !last.current.has(item.id)).length
      if (count) setUnread(value => value + count)
    }
    last.current = new Set(items.map(item => item.id))
  }, [items, channel])

  const label = channel === 'public' ? '公共聊天' : channel === 'spectator' ? '旁观聊天' : '对局讨论'
  const mine = state.turn === state.me.id && (state.phase === 'DESCRIBING' || state.phase === 'TIE_DESCRIBING')
  const mode = mine ? 'describe' : state.me.canChat ? 'chat' : 'paused'

  return <section className="feed panel" aria-labelledby="feed-heading">
    <header className="feed-head">
      <div className="feed-icon"><MessageCircle size={19} /></div>
      <div><h2 id="feed-heading">{label}</h2>
        {channel === 'spectator' && <p>仅旁观者和出局玩家可见</p>}
      </div>
      {channel === 'public' && <span className="feed-channel">所有人</span>}
    </header>
    <div className="feed-body">
      <div className="feed-scroll" ref={scroller} role="log" aria-label="聊天和正式描述"
        onScroll={event => {
          const list = event.currentTarget
          atBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48
          if (atBottom.current) setUnread(0)
        }}>
        {items.length ? <ul className="messages">
          {items.map(item => item.playerId ? <li key={item.id} className="message">
            <Avatar id={item.playerId} nickname={item.nickname ?? ''} size="small" />
            <div>
              <div className="message-meta">
                <strong>{item.nickname}</strong>
                {item.playerId === state.me.id && <small className="self-label">你</small>}
                <time dateTime={new Date(item.at).toISOString()}>{clock.format(item.at)}</time>
                {item.caption && <span className="message-caption">{item.caption}</span>}
              </div>
              <div className={`bubble ${item.caption ? 'bubble-description' : ''}`}>{item.text}</div>
            </div>
          </li> : <li key={item.id} className="system-message"><Fingerprint size={15} />{item.text}</li>)}
        </ul> : <div className="feed-empty">
          <div><MessageCircle size={28} strokeWidth={1.65} /></div>
          <strong>{channel === 'discussion' ? '等待第一条线索' : '还没有消息'}</strong>
          <span>{state.me.canChat ? '打个招呼，开始聊天。' : '正式描述会显示在这里。'}</span>
        </div>}
      </div>
      {unread > 0 && <button className="unread button secondary" onClick={() => {
        atBottom.current = true
        if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
        setUnread(0)
      }}><ArrowDown size={16} />{unread} 条新消息</button>}
    </div>
    <Composer key={mode === 'describe' ? `describe:${state.version}` : channel} mode={mode} enabled={enabled} send={send} />
  </section>
}
