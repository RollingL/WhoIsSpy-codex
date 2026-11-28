import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { CircleHelp, Download, Settings2, WifiOff, X } from 'lucide-react'
import type { Phase, Role } from '../shared/protocol'
import type { ConnectionStatus } from './connection'
import type { Theme } from './pwa'

export const PHASE_LABEL: Record<Phase, string> = {
  LOBBY: '等待准备', COUNTDOWN: '开局倒计时', WORD_REVEAL: '查看词语', DESCRIBING: '轮流描述',
  DISCUSSING: '自由讨论', VOTING: '投票', TIE_DESCRIBING: '平票补充描述',
  TIE_VOTING: '平票复投', ROUND_RESULT: '本轮结果', GAME_RESULT: '对局结束',
}

export const ROLE_LABEL: Record<Role, string> = { civilian: '平民', undercover: '卧底' }

export function Brand() {
  return <div className="brand">
    <img src="/icon-192.png" alt="" width="42" height="42" />
    <span>谁是卧底</span>
  </div>
}

export function Avatar({ id, nickname, size = 'normal' }: { id: string; nickname: string; size?: 'normal' | 'small' }) {
  const hue = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 0)
  return <span className={`avatar avatar-${size}`} aria-hidden="true" style={{ '--hue': hue } as CSSProperties}>
    {[...nickname][0]?.toUpperCase()}
  </span>
}

export function Sheet({ title, close, children, wide = false }: {
  title: string; close(): void; children: ReactNode; wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog
    ref={ref} className={wide ? 'sheet sheet-wide' : 'sheet'} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}
  >
    <div className="sheet-body">
      <div className="sheet-head">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-button" type="button" onClick={close} aria-label="关闭"><X size={20} /></button>
      </div>
      {children}
    </div>
  </dialog>
}

export function ConnectionNotice({ status, retry }: { status: ConnectionStatus; retry(): void }) {
  if (status === 'online') return null
  const text = {
    connecting: '正在连接房间…',
    reconnecting: '连接中断，正在重新连接…',
    offline: '网络已断开。恢复网络后将自动重连。',
    superseded: '这个账号已在其他标签页连接，请选择一个标签页继续。',
  }[status]
  return <div className="connection-notice" role="status">
    <WifiOff size={17} />
    <span>{text}</span>
    {status !== 'connecting' && <button className="text-button" onClick={retry}>重新连接</button>}
  </div>
}

export function Timer({ deadline, serverTime, receivedAt }: { deadline: number; serverTime: number; receivedAt: number }) {
  const calculate = () => Math.max(0, Math.ceil((deadline - serverTime - (performance.now() - receivedAt)) / 1000))
  const [seconds, setSeconds] = useState(calculate)
  useEffect(() => {
    const tick = () => setSeconds(calculate())
    tick()
    const interval = window.setInterval(tick, 250)
    return () => window.clearInterval(interval)
    // The three server time anchors define the countdown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline, serverTime, receivedAt])
  return <div className={`timer ${seconds <= 5 ? 'timer-soon' : ''}`} aria-label={`剩余 ${seconds} 秒`}>
    <strong>{String(seconds).padStart(2, '0')}</strong><span>秒</span>
  </div>
}

export function ThemeControl({ theme, setTheme }: { theme: Theme; setTheme(theme: Theme): void }) {
  return <div className="segmented" role="group" aria-label="主题">
    {([['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']] as const).map(([value, label]) =>
      <button key={value} type="button" aria-pressed={theme === value} onClick={() => setTheme(value)}>{label}</button>)}
  </div>
}

export function Rules() {
  return <div className="text-content">
    <p>3～8 人加入并准备，所有人在线且准备后，5 秒倒计时自动开局。7～8 人有两名卧底，其余人数有一名卧底。</p>
    <ol>
      <li><strong>查看词语</strong>。每人收到一个私密词语。平民词与卧底词相近，所有人都只知道自己的词。</li>
      <li><strong>描述和讨论</strong>。按顺序提交一条描述，不能写出自己的完整词语。描述结束后，存活玩家可以讨论。</li>
      <li><strong>投票</strong>。不能投给自己或已出局的玩家。票数最高的唯一玩家出局，并公开阵营。</li>
      <li><strong>平票</strong>。平票玩家先补充描述，随后所有存活玩家只在平票候选人中投票。再次平票或全员弃票，本轮无人出局。</li>
    </ol>
    <p>所有卧底出局，平民获胜。存活卧底人数达到或超过平民，卧底获胜。连续三轮无人被票出局，本局平局。</p>
    <p>掉线后保留席位 120 秒，阶段计时继续。旁观者和出局玩家使用独立的旁观聊天。</p>
  </div>
}

export function InstallGuide() {
  const standalone = matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return <div className="text-content">
    {standalone ? <p>当前已通过主屏幕打开应用。</p> : <>
      <h3>iPhone 和 iPad</h3>
      <p>在 Safari 中打开游戏，点工具栏的「分享」，选择「添加到主屏幕」，再点「添加」。</p>
      <h3>Android 和桌面</h3>
      <p>打开浏览器菜单，选择「安装应用」或「添加到主屏幕」。</p>
    </>}
    <p>游戏需要网络连接。返回前台时，应用会自动检查连接并同步房间。</p>
  </div>
}

export function HelpButtons({ open }: { open(panel: 'rules' | 'install' | 'settings'): void }) {
  return <div className="header-actions">
    <button className="icon-button help-button" onClick={() => open('rules')} aria-label="游戏规则"><CircleHelp size={21} /></button>
    <button className="icon-button" onClick={() => open('settings')} aria-label="设置"><Settings2 size={21} /></button>
  </div>
}

export function UpdateNotice({ waiting, applied, safe, apply }: {
  waiting: boolean; applied: boolean; safe: boolean; apply(): void
}) {
  if (!waiting && !applied) return null
  return <div className="update-notice" role="status">
    <Download size={16} />
    <span>{applied ? '已准备好新版本，下次打开时生效。' : safe ? '有可用的新版本' : '新版本已就绪，本局结束后可更新。'}</span>
    {waiting && safe && <button className="text-button" onClick={apply}>更新应用</button>}
  </div>
}
