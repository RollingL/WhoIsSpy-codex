import { useEffect, useRef, useState } from 'react'
import type { Action, ChatMessage, GameResult, Snapshot } from '../shared/protocol'
import { ERRORS } from '../shared/protocol'
import { RoomConnection } from './connection'
import type { ConnectionStatus } from './connection'
import { remember } from './session'

interface Frame {
  state: Snapshot
  receivedAt: number
  history: ChatMessage[]
}

export function useRoom(expired: () => void) {
  const [frame, setFrame] = useState<Frame | null>(null)
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const [fault, setFault] = useState('')
  const [previous, setPrevious] = useState<GameResult | null>(null)
  const connection = useRef<RoomConnection | null>(null)

  useEffect(() => {
    const client = new RoomConnection({
      status: setStatus,
      expired,
      event(event) {
        if (event.type === 'snapshot') {
          const receivedAt = performance.now()
          const nickname = event.state.members.find(member => member.id === event.state.me.id)?.nickname
          if (nickname) remember('undercover-nickname', nickname)
          setFrame(current => ({
            state: event.state,
            receivedAt,
            history: event.history ?? (current?.state.me.channel === event.state.me.channel ? current.history : []),
          }))
        } else if (event.type === 'chat') {
          setFrame(current => {
            if (!current || current.state.me.channel !== event.message.channel ||
                current.history.some(message => message.id === event.message.id)) return current
            return { ...current, history: [...current.history, event.message].slice(-100) }
          })
        } else if (event.type === 'previousResult') {
          setPrevious(event.result)
          if (!event.result) setFault('上一局记录已清理。')
        } else if (event.type === 'error') setFault(ERRORS[event.code])
      },
    })
    connection.current = client
    return () => { client.dispose(); connection.current = null }
  }, [expired])

  return {
    frame, status, fault, clearFault: () => setFault(''),
    previous, closePrevious: () => setPrevious(null),
    retry: () => connection.current?.retry(),
    send(action: Action): Promise<string | undefined> {
      return frame && connection.current ? connection.current.send(action, frame.state)
        : Promise.resolve('连接恢复后再试。')
    },
    requestPrevious: () => connection.current?.previousResult(),
  }
}
