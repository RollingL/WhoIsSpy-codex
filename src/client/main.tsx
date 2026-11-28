import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpen, ChevronRight, Download, Fingerprint, LogOut, Radio, Users, X } from 'lucide-react'
import type { Action, SessionInfo, Snapshot } from '../shared/protocol'
import { nicknameValue } from '../shared/text'
import { Feed } from './feed'
import { useAppUpdate, useTheme, useViewport } from './pwa'
import type { Theme } from './pwa'
import { Records, resultTitle } from './results'
import { isLobbyPhase, LobbyControls, Roster, roomCounts } from './roster'
import { requestSession, remember, storedValue } from './session'
import { Stage } from './stage'
import { Brand, ConnectionNotice, HelpButtons, InstallGuide, Rules, Sheet, ThemeControl, UpdateNotice } from './ui'
import { useRoom } from './use-room'
import './styles.css'

type HelpPanel = 'settings' | 'rules' | 'install'
type RoomPanel = HelpPanel | 'roster' | 'forfeit' | 'records'

interface Appearance {
  theme: Theme
  setTheme(theme: Theme): void
  update: ReturnType<typeof useAppUpdate>
}

function errorText(error: unknown): string {
  return error instanceof TypeError ? '网络不可用，请联网后重试。'
    : error instanceof Error ? error.message : '房间暂时不可用，请重试。'
}

function Settings({ theme, setTheme, open, children }: Appearance & {
  open(panel: HelpPanel): void; children?: React.ReactNode
}) {
  return <div className="settings">
    {children}
    <div className="setting-block"><h3>外观</h3><ThemeControl theme={theme} setTheme={setTheme} /></div>
    <div className="settings-links">
      <button onClick={() => open('rules')}><BookOpen size={20} /><span>游戏规则</span><ChevronRight size={18} /></button>
      <button onClick={() => open('install')}><Download size={20} /><span>添加到主屏幕</span><ChevronRight size={18} /></button>
    </div>
    <div className="version">版本 {__APP_VERSION__}</div>
  </div>
}

function HelpSheet({ panel, open, close, appearance, children }: {
  panel: HelpPanel; open(panel: HelpPanel): void; close(): void; appearance: Appearance; children?: React.ReactNode
}) {
  const title = panel === 'rules' ? '游戏规则' : panel === 'install' ? '添加到主屏幕' : '设置'
  return <Sheet title={title} close={close}>
    {panel === 'rules' ? <Rules /> : panel === 'install' ? <InstallGuide />
      : <Settings {...appearance} open={open}>{children}</Settings>}
  </Sheet>
}

function Signup({ appearance, busy, ready, fault, passwordRequired, enter, retry }: {
  appearance: Appearance; busy: boolean; ready: boolean; fault: string; passwordRequired: boolean
  enter(nickname: string, password: string): void; retry(): void
}) {
  const [nickname, setNickname] = useState(() => storedValue('undercover-nickname'))
  const [password, setPassword] = useState('')
  const [panel, setPanel] = useState<HelpPanel | null>(null)
  const valid = !!nicknameValue(nickname)
  return <main className="app-shell signup-shell">
    <div className="app-header"><Brand /><HelpButtons open={setPanel} /></div>
    <div className="welcome-wrap">
      <div className="welcome">
        <div className="cover">
          <img src="/cover.webp" alt="" width="760" height="839" fetchPriority="high" />
        </div>
        <div className="welcome-content">
          <div className="room-label"><span className="status-light" />公共游戏房间</div>
          <h1>谁是卧底<span className="welcome-question">？</span></h1>
          <p className="welcome-description">说出线索，找出卧底。<br className="desktop-break" /> 和朋友一起玩一局文字推理。</p>
          <form className="entry-form" onSubmit={event => {
            event.preventDefault()
            if (ready && valid && !busy) enter(nickname, password)
          }}>
            <label htmlFor="nickname">你的昵称</label>
            <input id="nickname" name="nickname" value={nickname} onChange={event => setNickname(event.target.value)}
              placeholder="输入 1～12 个字符" autoComplete="nickname" maxLength={64} enterKeyHint="go" />
            {passwordRequired && <><label htmlFor="password">访问口令</label>
              <input id="password" name="password" value={password} onChange={event => setPassword(event.target.value)}
                type="password" autoComplete="off" placeholder="输入访问口令" maxLength={256} /></>}
            {fault && <p className="form-fault" role="alert">{fault}</p>}
            {!ready && !busy
              ? <button type="button" className="button primary" onClick={retry}>重新连接</button>
              : <button type="submit" className="button primary" disabled={!valid || busy || (passwordRequired && !password)}>
                <Fingerprint size={20} />{busy ? '正在连接…' : '进入房间'}
              </button>}
          </form>
          <div className="welcome-footer">
            <span><Users size={17} />3～8 人</span>
            <button className="text-button" onClick={() => setPanel('install')}><Download size={16} />安装应用</button>
          </div>
        </div>
      </div>
      <UpdateNotice {...appearance.update} safe={ready && !busy} />
    </div>
    {panel && <HelpSheet key={panel} panel={panel} open={setPanel} close={() => setPanel(null)} appearance={appearance} />}
  </main>
}

function Rename({ state, enabled, send }: {
  state: Snapshot; enabled: boolean; send(action: Action): Promise<string | undefined>
}) {
  const current = state.members.find(member => member.id === state.me.id)?.nickname ?? ''
  const [nickname, setNickname] = useState(current)
  const [fault, setFault] = useState('')
  const [busy, setBusy] = useState(false)
  return <form className="setting-block" onSubmit={async event => {
    event.preventDefault()
    if (!state.me.canRename || busy) return
    setBusy(true)
    const error = await send({ kind: 'rename', nickname })
    setFault(error ?? '昵称已保存。')
    setBusy(false)
  }}>
    <label htmlFor="rename">修改昵称</label>
    <div className="rename-row">
      <input id="rename" type="text" value={nickname} maxLength={64} disabled={!state.me.canRename}
        onChange={event => { setNickname(event.target.value); setFault('') }} />
      <button type="submit" className="button primary"
        disabled={!enabled || !state.me.canRename || busy || !nicknameValue(nickname) || nickname === current}>保存</button>
    </div>
    {!state.me.canRename && <p className="muted">对局结束后可以修改昵称。</p>}
    {fault && <p className="muted" role="status">{fault}</p>}
  </form>
}

function RoomScreen({ appearance, expired }: { appearance: Appearance; expired(): void }) {
  const room = useRoom(expired)
  const [panel, setPanel] = useState<RoomPanel | null>(null)
  const [pending, setPending] = useState(false)
  const activeRequest = useRef(false)
  const [operationFault, setOperationFault] = useState('')
  const frame = room.frame
  const enabled = room.status === 'online'
  const state = frame?.state
  const me = state?.members.find(member => member.id === state.me.id)
  const forfeit = !!state && !!me?.joined && !isLobbyPhase(state.phase) && state.phase !== 'GAME_RESULT'
  const close = () => setPanel(null)
  const send = async (action: Action) => {
    if (activeRequest.current) return
    activeRequest.current = true
    setPending(true)
    setOperationFault('')
    const error = await room.send(action)
    setOperationFault(error ?? '')
    activeRequest.current = false
    setPending(false)
    if (!error && action.kind === 'forfeit') close()
  }
  const fault = operationFault || room.fault
  const counts = state ? roomCounts(state) : null
  const result = room.previous ?? state?.result
  const controlProps = { enabled, pending, send }

  return <main className="app-shell room-shell">
    <header className="app-header">
      <Brand />
      <div className="mobile-room-buttons">
        <button className="connection-chip" onClick={() => setPanel('roster')} disabled={!state} aria-label="房间成员">
          <Users size={15} /><span>{counts?.online ?? 0} 在线</span>
        </button>
      </div>
      <div className="desktop-room-tag"><Radio size={16} />公共房间</div>
      <HelpButtons open={setPanel} />
    </header>
    <div className="notices">
      <ConnectionNotice status={room.status} retry={room.retry} />
      <UpdateNotice {...appearance.update} safe={enabled && (state?.phase === 'LOBBY' || state?.phase === 'GAME_RESULT')} />
      {fault && <div className="operation-error" role="alert">
        <span>{fault}</span>
        <button className="icon-button" aria-label="关闭提示" onClick={() => { room.clearFault(); setOperationFault('') }}><X size={16} /></button>
      </div>}
    </div>
    {frame && state ? <div className="room-main">
      <aside className="side-rail panel" aria-label="房间成员">
        <div className="rail-head"><h2>房间成员</h2><Users size={20} /></div>
        <Roster state={state} />
        <div className="rail-footer">
          <LobbyControls state={state} {...controlProps} />
          {forfeit && <button className="button quiet danger-text" disabled={!enabled || pending} onClick={() => setPanel('forfeit')}>
            <LogOut size={17} />退出本局
          </button>}
          {state.hasPreviousResult && <button className="button quiet" disabled={!enabled} onClick={room.requestPrevious}>
            上一局记录<ChevronRight size={17} />
          </button>}
        </div>
      </aside>
      <div className="play-area">
        <Stage state={state} receivedAt={frame.receivedAt} {...controlProps} records={() => setPanel('records')} />
        <Feed state={state} history={frame.history} enabled={enabled} send={room.send} />
      </div>
    </div> : <div className="room-loading"><Fingerprint size={34} /><p>等待房间同步</p></div>}

    {panel && ['rules', 'install', 'settings'].includes(panel) && <HelpSheet key={panel} panel={panel as HelpPanel}
      close={close} open={setPanel} appearance={appearance}>
      {state && <Rename state={state} enabled={enabled} send={room.send} />}
      {forfeit && <button className="button quiet danger-text" disabled={!enabled || pending} onClick={() => setPanel('forfeit')}>
        <LogOut size={17} />退出本局
      </button>}
    </HelpSheet>}
    {panel === 'roster' && state && <Sheet title="房间成员" close={close}>
      <Roster state={state} />
      {state.hasPreviousResult && <button className="button quiet" disabled={!enabled} onClick={() => { close(); room.requestPrevious() }}>
        上一局记录<ChevronRight size={17} />
      </button>}
      {forfeit && <button className="button quiet danger-text" disabled={!enabled || pending} onClick={() => setPanel('forfeit')}>
        <LogOut size={17} />退出本局
      </button>}
    </Sheet>}
    {panel === 'forfeit' && <Sheet title="退出本局？" close={close}>
      <p className="text-content">退出后会转为旁观者，本局不能重新加入。退出可能影响胜负。</p>
      {operationFault && <p className="form-fault" role="alert">{operationFault}</p>}
      <div className="dialog-actions">
        <button className="button secondary" onClick={close}>继续游戏</button>
        <button className="button danger" disabled={!forfeit || !enabled || pending}
          onClick={() => void send({ kind: 'forfeit', confirm: true })}>确认退出</button>
      </div>
    </Sheet>}
    {(panel === 'records' || room.previous) && state && <Sheet wide title={result ? resultTitle(result) : '对局记录'}
      close={() => { close(); room.closePrevious() }}>
      <Records result={result ?? undefined} descriptions={result?.descriptions ?? state.descriptions}
        ballots={result?.ballots ?? state.ballots}
        names={new Map((result?.players ?? state.players).map(player => [player.id, player.nickname]))} />
    </Sheet>}
  </main>
}

function App() {
  const [theme, setTheme] = useTheme()
  const update = useAppUpdate()
  useViewport()
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [busy, setBusy] = useState(true)
  const [ready, setReady] = useState(false)
  const [fault, setFault] = useState('')
  const [passwordRequired, setPasswordRequired] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const appearance = { theme, setTheme, update }

  useEffect(() => {
    const request = new AbortController()
    void requestSession(undefined, request.signal).then(data => {
      if (request.signal.aborted) return
      setSession(data.session)
      setPasswordRequired(data.passwordRequired)
      setReady(true)
    }).catch(error => {
      if (!request.signal.aborted) setFault(errorText(error))
    }).finally(() => {
      if (!request.signal.aborted) setBusy(false)
    })
    return () => request.abort()
  }, [attempt])

  const retrySession = useCallback(() => {
    setFault('')
    setBusy(true)
    setAttempt(value => value + 1)
  }, [])

  useEffect(() => {
    if (ready || busy) return
    window.addEventListener('online', retrySession)
    return () => window.removeEventListener('online', retrySession)
  }, [ready, busy, retrySession])

  const expire = useCallback(() => {
    setSession(null)
    setReady(false)
    setFault('会话已过期或昵称已被使用，请重新进入。')
    setBusy(true)
    setAttempt(value => value + 1)
  }, [])

  const enter = async (nickname: string, password: string) => {
    setBusy(true)
    setFault('')
    try {
      const data = await requestSession({ nickname, password })
      if (!data.session) throw new Error('未能建立会话，请重试。')
      remember('undercover-nickname', data.session.nickname)
      setSession(data.session)
    } catch (error) {
      setFault(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  if (session) return <RoomScreen key={session.id} appearance={appearance} expired={expire} />
  return <Signup appearance={appearance} busy={busy} ready={ready} fault={fault}
    passwordRequired={passwordRequired} enter={enter} retry={retrySession} />
}

createRoot(document.querySelector('#root')!).render(<App />)
