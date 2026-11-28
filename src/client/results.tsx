import type { Ballot, Description, GameResult } from '../shared/protocol'
import { ROLE_LABEL } from './ui'

export function resultTitle(result: GameResult): string {
  const { winner } = result.outcome
  return winner === 'draw' ? '本局平局' : winner === 'aborted' ? '对局已中止' : `${ROLE_LABEL[winner]}获胜`
}

export function resultReason(result: GameResult): string {
  switch (result.outcome.reason) {
    case 'all_left': return '所有存活玩家已退出或超过断线恢复时间。'
    case 'no_elimination': return '连续三轮无人被票出局。'
    case 'departure': return '有玩家退出或断线超时，剩余人数已满足胜负条件。'
    case 'elimination': return result.outcome.winner === 'civilian' ? '所有卧底均已出局。' : '存活卧底人数达到或超过平民。'
  }
}

export function elapsed(result: GameResult): string {
  const seconds = Math.max(0, Math.floor((result.endedAt - result.startedAt) / 1000))
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

export function WordPair({ result }: { result: GameResult }) {
  return <div className="word-pair">
    <div><span>平民词</span><strong>{result.words.civilian}</strong></div>
    <div><span>卧底词</span><strong>{result.words.undercover}</strong></div>
  </div>
}

export function Records({ descriptions, ballots, names, result }: {
  descriptions: Description[]; ballots: Ballot[]; names: Map<string, string>; result?: GameResult
}) {
  const rounds = [...new Set([...descriptions.map(record => record.round), ...ballots.map(ballot => ballot.round)])].sort((a, b) => a - b)
  const name = (id: string) => names.get(id) ?? '离场玩家'
  return <div className="records">
    {result && <>
      <p className="result-duration">游戏用时 {elapsed(result)}</p>
      <WordPair result={result} />
      <h3>阵营与身份</h3>
      <ul className="result-players">
        {result.players.map(player => <li key={player.id}>
          <strong>{player.nickname}</strong>
          <span className={`badge ${player.role === 'undercover' ? 'purple' : 'green'}`}>{ROLE_LABEL[player.role]}</span>
          {player.status === 'forfeit' && <small>{player.departure === 'quit' ? '主动退出' : '断线离场'}</small>}
        </li>)}
      </ul>
      <h3>淘汰顺序</h3>
      {result.eliminations.length ? <ol className="elimination-list">
        {result.eliminations.map(id => <li key={id}>{name(id)}</li>)}
      </ol> : <p className="muted">本局无人被票出局。</p>}
    </>}
    {rounds.length ? <div className="round-list">
      {rounds.map(round => <details key={round} open={round === rounds.at(-1)}>
        <summary>第 {round} 轮</summary>
        <div className="round-content">
          <h3>正式描述</h3>
          <ul>
            {descriptions.filter(description => description.round === round).map(description =>
              <li key={`${description.attempt}:${description.playerId}`}>
                <span>{name(description.playerId)}{description.attempt === 2 && ' · 补充'}</span>
                <strong>{description.text ?? '超时跳过'}</strong>
              </li>)}
          </ul>
          {ballots.filter(ballot => ballot.round === round).map(ballot => <section key={ballot.attempt}>
            <h3>{ballot.attempt === 1 ? '投票记录' : '复投记录'}</h3>
            <ul>{ballot.votes.map(vote => <li key={vote.voterId}>
              <span>{name(vote.voterId)}</span><strong>{vote.targetId ? name(vote.targetId) : '弃票'}</strong>
            </li>)}</ul>
            {ballot.interrupted && <p className="muted">此轮因玩家离场提前结束。</p>}
            {ballot.eliminatedId && <p className="muted">淘汰 {name(ballot.eliminatedId)}</p>}
            {!!ballot.tied.length && <p className="muted">平票 {ballot.tied.map(name).join('、')}</p>}
          </section>)}
        </div>
      </details>)}
    </div> : <p className="muted">暂无描述或投票记录。</p>}
  </div>
}
