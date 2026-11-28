import { useEffect, useState } from 'react'
import { Check, ChevronRight, Clock3, Eye, EyeOff, Fingerprint, Flag, MessageCircleMore, ScanEye, Sparkles, Trophy, Vote } from 'lucide-react'
import type { Action, Snapshot } from '../shared/protocol'
import { isLobbyPhase, LobbyControls } from './roster'
import { elapsed, resultReason, resultTitle, WordPair } from './results'
import { Avatar, PHASE_LABEL, ROLE_LABEL, Timer } from './ui'

interface StageProps {
  state: Snapshot
  receivedAt: number
  enabled: boolean
  pending: boolean
  send(action: Action): void
  records(): void
}

function PrivateWord({ word, reveal }: { word: string; reveal: boolean }) {
  const [shown, setShown] = useState(false)
  useEffect(() => { setShown(false) }, [reveal])
  return <div className={`private-word ${reveal ? 'reveal-card' : ''}`}>
    <div>
      <span><ScanEye size={15} />你的私密词语</span>
      {shown && <strong data-testid="private-word">{word}</strong>}
    </div>
    <button className="button compact secondary" onClick={() => setShown(value => !value)} aria-expanded={shown}>
      {shown ? <EyeOff size={17} /> : <Eye size={17} />}{shown ? '隐藏' : '查看词语'}
    </button>
  </div>
}

function VoteControls({ state, enabled, pending, send }: StageProps) {
  const [choice, setChoice] = useState<string | null>(null)
  const player = state.players.find(item => item.id === state.me.id)
  if (state.me.voted) return <p className="inline-state"><Check size={18} />已投票，等待结算。</p>
  if (player?.status !== 'alive') return <p className="stage-hint">正在等待存活玩家投票。</p>
  if (!state.me.targets.length) return <p className="stage-hint">本轮没有可选目标，已视为弃票。</p>
  return <div className="vote-controls">
    <div className="vote-grid" role="group" aria-label="可投票玩家">
      {state.players.filter(player => state.me.targets.includes(player.id)).map(player =>
        <button className="vote-target" key={player.id} type="button" aria-pressed={choice === player.id}
          onClick={() => setChoice(player.id)} disabled={!enabled || pending}>
          <Avatar id={player.id} nickname={player.nickname} size="small" />
          <span>{player.nickname}</span>
          {choice === player.id && <Check size={17} />}
        </button>)}
    </div>
    <button className="button primary" disabled={!enabled || pending || !choice || !state.me.targets.includes(choice)}
      onClick={() => { if (choice) send({ kind: 'vote', target: choice }) }}>
      <Vote size={18} />确认投票
    </button>
  </div>
}

export function Stage(props: StageProps) {
  const { state, enabled, pending, send, receivedAt, records } = props
  const lobby = isLobbyPhase(state.phase)
  const players = state.members.filter(member => member.joined)
  const ready = players.filter(member => member.ready && member.online).length
  const alive = state.players.some(player => player.id === state.me.id && player.status === 'alive')
  const speaker = state.players.find(player => player.id === state.turn)
  const eliminated = state.players.find(player => player.id === state.roundResult?.eliminatedId)
  const voting = state.phase === 'VOTING' || state.phase === 'TIE_VOTING'
  const revealing = state.phase === 'WORD_REVEAL'
  const result = state.phase === 'GAME_RESULT' ? state.result : null

  let title: string = PHASE_LABEL[state.phase]
  let hint: string | undefined
  let Icon = Fingerprint
  if (lobby) {
    title = state.phase === 'COUNTDOWN' ? '即将开局' : '等待玩家准备'
    hint = players.length < 3 ? '至少 3 名玩家加入并准备后，游戏自动开始。' : '所有玩家在线且准备后，自动开始游戏。'
    Icon = state.phase === 'COUNTDOWN' ? Clock3 : Fingerprint
  } else if (revealing) {
    title = alive ? '查看你的词语' : '玩家正在查看词语'
    hint = alive ? '记住词语，稍后用一句话描述它。' : undefined
    Icon = ScanEye
  } else if (speaker) {
    title = speaker.id === state.me.id ? '轮到你描述' : `${speaker.nickname} 正在描述`
    hint = speaker.id === state.me.id ? '在下方提交一句描述，避免写出完整词语。' : '描述提交后会显示在下方。'
    Icon = MessageCircleMore
  } else if (state.phase === 'DISCUSSING') {
    hint = alive ? '聊聊你发现的线索。全员结束讨论后，提前开始投票。' : '存活玩家正在讨论。'
    Icon = MessageCircleMore
  } else if (voting) {
    title = state.phase === 'TIE_VOTING' ? '在平票玩家中投票' : '你怀疑谁？'
    hint = state.voteCount ? `已投票 ${state.voteCount.received} / ${state.voteCount.eligible}` : undefined
    Icon = Vote
  } else if (state.phase === 'ROUND_RESULT') {
    title = eliminated ? `${eliminated.nickname} 出局` : '本轮无人出局'
    hint = eliminated?.role ? `阵营 · ${ROLE_LABEL[eliminated.role]}`
      : state.roundResult?.reason === 'tie' ? '复投再次平票。' : '本轮全员弃票。'
    Icon = Flag
  } else if (result) {
    title = resultTitle(result)
    hint = resultReason(result)
    Icon = Trophy
  }

  return <section className={`stage panel ${lobby ? 'stage-lobby' : ''} ${result ? 'stage-result' : ''}`}
    aria-labelledby="stage-title" data-testid="phase" data-phase={state.phase}>
    <div className="stage-top">
      <div className="stage-icon"><Icon size={25} strokeWidth={1.8} /></div>
      <div className="stage-heading">
        <div className="stage-eyebrow">{state.round ? `第 ${state.round} 轮 · ` : ''}{PHASE_LABEL[state.phase]}</div>
        <h1 id="stage-title">{title}</h1>
        {hint && <p className="stage-hint">{hint}</p>}
      </div>
      {state.deadline !== null && <Timer deadline={state.deadline} serverTime={state.serverTime} receivedAt={receivedAt} />}
    </div>

    <div className="stage-details">
      {lobby && <>
        <div className="ready-progress" aria-label={`已准备 ${ready}，参赛 ${players.length}，最多 8 人`}>
          <div className="ready-pips" aria-hidden="true">
            {Array.from({ length: 8 }, (_, index) =>
              <span key={index} className={index < ready ? 'filled' : index < players.length ? 'occupied' : ''} />)}
          </div>
          <span>已准备 <strong>{ready} / {players.length}</strong></span>
        </div>
        <div className="mobile-lobby-controls"><LobbyControls {...props} /></div>
      </>}

      {state.me.word && !result && <PrivateWord key={state.gameId ?? 'word'} word={state.me.word} reveal={revealing} />}
      {revealing && alive && <button className="button primary stage-action"
        disabled={!enabled || pending || state.me.seen} onClick={() => send({ kind: 'seen' })}>
        <Check size={18} />{state.me.seen ? '已确认，等待其他玩家' : '已查看'}
      </button>}
      {state.phase === 'DISCUSSING' && alive && <button className="button secondary stage-action"
        disabled={!enabled || pending || state.me.endedDiscussion} onClick={() => send({ kind: 'endDiscussion' })}>
        <Check size={18} />{state.me.endedDiscussion ? '已确认结束讨论' : '结束讨论'}
      </button>}
      {voting && <VoteControls key={state.version} {...props} />}
      {state.phase === 'ROUND_RESULT' && <button className="button quiet stage-action" onClick={records}>
        查看投票记录<ChevronRight size={17} />
      </button>}
      {result && <>
        <WordPair result={result} />
        <div className="result-actions">
          <button className="button primary" disabled={!enabled || pending} onClick={() => send({ kind: 'reset' })}>
            <Sparkles size={18} />再来一局
          </button>
          <button className="button secondary" disabled={!enabled || pending} onClick={() => send({ kind: 'reset' })}>返回大厅</button>
          <button className="button quiet" onClick={records}>查看记录<ChevronRight size={16} /></button>
          <span className="elapsed">{elapsed(result)}</span>
        </div>
      </>}
    </div>
  </section>
}
