import { Check, CircleDot, Eye, LogIn, LogOut, Users } from 'lucide-react'
import type { Action, Snapshot } from '../shared/protocol'
import { PLAYER_LIMIT } from '../shared/protocol'
import { Avatar, ROLE_LABEL } from './ui'

export function isLobbyPhase(phase: Snapshot['phase']): boolean {
  return phase === 'LOBBY' || phase === 'COUNTDOWN'
}

export function roomCounts(state: Snapshot) {
  const online = state.members.filter(member => member.online).length
  const joined = state.members.filter(member => member.joined).length
  const spectators = state.members.filter(member => member.online && !member.joined).length
  return { online, joined, spectators }
}

export function LobbyControls({ state, enabled, pending, send }: {
  state: Snapshot; enabled: boolean; pending: boolean; send(action: Action): void
}) {
  const me = state.members.find(member => member.id === state.me.id)
  if (!isLobbyPhase(state.phase)) return null
  if (!me?.joined) {
    const full = roomCounts(state).joined >= PLAYER_LIMIT
    return <button className="button primary" disabled={!enabled || pending || full} onClick={() => send({ kind: 'join' })}>
      <LogIn size={18} />{full ? '席位已满' : '加入游戏'}
    </button>
  }
  return <div className="lobby-actions">
    <button className={`button ${me.ready ? 'secondary' : 'primary'}`} disabled={!enabled || pending}
      onClick={() => send({ kind: 'ready', value: !me.ready })}>
      {me.ready ? '取消准备' : <><Check size={19} />准备</>}
    </button>
    <button className="button quiet" disabled={!enabled || pending} onClick={() => send({ kind: 'leave' })}>
      <LogOut size={17} />转为旁观
    </button>
  </div>
}

export function Roster({ state }: { state: Snapshot }) {
  const lobby = isLobbyPhase(state.phase)
  const { joined, online, spectators } = roomCounts(state)
  const watchers = state.members.filter(member => !member.joined && member.online)
  const players = lobby
    ? state.members.filter(member => member.joined).map(member => ({
      ...member, badge: !member.online ? '离线' : member.ready ? '已准备' : '未准备', tone: member.ready && member.online ? 'green' : '',
    }))
    : state.players.map(player => ({
      ...player,
      badge: player.id === state.turn ? '发言中' : player.status === 'voted_out' ? `出局 · ${ROLE_LABEL[player.role!]}`
        : player.status === 'forfeit' ? player.departure === 'quit' ? '已退出' : '断线离场'
          : !player.online ? '离线' : player.role ? ROLE_LABEL[player.role] : '存活',
      tone: player.id === state.turn ? 'purple' : player.status === 'alive' && player.online ? 'green' : '',
    }))
  return <div className="roster-content">
    <div className="roster-stats">
      <div><strong>{online}</strong><span>在线</span></div>
      <div><strong>{joined}<small> / 8</small></strong><span>参赛</span></div>
      <div><strong>{spectators}</strong><span>旁观</span></div>
    </div>
    <div className="roster-lists">
      <div className="list-caption"><Users size={17} />玩家<span>{players.length}</span></div>
      {players.length ? <ul className="roster-list">
        {players.map(player => <li key={player.id} className={`player-row ${player.id === state.turn ? 'is-speaking' : ''}`}>
          <Avatar id={player.id} nickname={player.nickname} />
          <div className="player-name">
            <strong>{player.nickname}</strong>
            {player.id === state.me.id && <small className="self-label">你</small>}
            {!player.online && <span className="offline-label">离线</span>}
          </div>
          <span className={`badge ${player.tone}`}>{player.badge}</span>
        </li>)}
      </ul> : <div className="roster-empty"><CircleDot size={19} />等待玩家加入</div>}
      <div className="list-caption watchers-caption"><Eye size={17} />旁观者<span>{watchers.length}</span></div>
      {watchers.length ? <ul className="watchers">
        {watchers.map(member => <li key={member.id}>
          <Avatar id={member.id} nickname={member.nickname} size="small" />
          <span>{member.nickname}</span>{member.id === state.me.id && <small className="self-label">你</small>}
        </li>)}
      </ul> : <div className="roster-empty">暂无旁观者</div>}
    </div>
  </div>
}
