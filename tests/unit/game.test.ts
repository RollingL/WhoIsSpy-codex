import { describe, expect, it } from 'vitest'
import type { Action } from '../../src/shared/protocol'
import { createRoom, living, ROLE_COUNTS, TIMES } from '../../src/game/model'
import type { GameDependencies } from '../../src/game/model'
import {
  actionWindow, addMember, advanceRoom, applyRoomAction, chatPermission, checkChat, cleanIdleRoom,
  matchesWindow, nextRoomDeadline, setPresence, validateNickname,
} from '../../src/game/room'
import { victory } from '../../src/game/rules'
import { snapshot } from '../../src/game/view'

function scenario(count = 3, seed = 19) {
  const room = createRoom()
  let now = 123_000
  let nextGame = 0
  const random = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    return seed / 2 ** 32
  }
  const deps: GameDependencies = {
    random, timings: TIMES, id: () => `game-${++nextGame}`,
    pickWords: recent => recent.includes('pair-1')
      ? { key: 'pair-2', words: ['火车', '地铁'] }
      : { key: 'pair-1', words: ['可乐', '雪碧'] },
  }
  const ids = Array.from({ length: count }, (_, index) => `p${index}`)
  const online = new Set([...ids, 'guest'])
  for (const id of online) addMember(room, id, id, now)
  setPresence(room, online, now)
  const act = (id: string, action: Exclude<Action, { kind: 'chat' }>) => applyRoomAction(room, id, action, now, deps)
  const time = (at: number) => {
    now = at
    advanceRoom(room, now, deps)
  }
  const deadline = () => {
    expect(room.deadline).not.toBeNull()
    time(room.deadline!)
  }
  const connect = (id: string, connected: boolean) => {
    if (connected) online.add(id)
    else online.delete(id)
    setPresence(room, online, now)
    advanceRoom(room, now, deps)
  }
  const ready = () => {
    for (const id of ids) act(id, { kind: 'join' })
    for (const id of ids) act(id, { kind: 'ready', value: true })
  }
  const start = () => {
    ready()
    deadline()
    expect(room.phase).toBe('WORD_REVEAL')
    return room.game!
  }
  const describeAll = () => {
    while (room.phase === 'DESCRIBING' || room.phase === 'TIE_DESCRIBING') {
      act(room.game!.queue[0]!, { kind: 'describe', text: '常见，很容易认出来！' })
    }
  }
  const toVoting = () => {
    const game = room.game!
    if (room.phase === 'WORD_REVEAL') for (const player of living(game)) act(player.id, { kind: 'seen' })
    describeAll()
    if (room.phase === 'DISCUSSING') for (const player of living(game)) act(player.id, { kind: 'endDiscussion' })
    expect(room.phase).toBe('VOTING')
  }
  return {
    room, deps, ids, act, deadline, time, connect, ready, start, describeAll, toVoting,
    now: () => now, view: (id: string) => snapshot(room, id, now),
  }
}

describe('大厅', () => {
  it('默认旁观，允许进出，最多占用八个席位', () => {
    const s = scenario(8)
    expect(s.view('guest').members.every(member => !member.joined)).toBe(true)
    s.ready()
    expect(() => s.act('guest', { kind: 'join' })).toThrowError('seatsFull')
    s.act('p7', { kind: 'leave' })
    expect(s.room.phase).toBe('COUNTDOWN')
    s.act('guest', { kind: 'join' })
    expect(s.room.phase).toBe('LOBBY')
    expect(s.room.members.p7).toMatchObject({ joined: false, ready: false })
  })

  it('全员在线准备后倒计时，取消准备或断线会撤销', () => {
    const s = scenario()
    const initial = actionWindow(s.room)
    s.ready()
    expect(s.room.phase).toBe('COUNTDOWN')
    expect(s.room.deadline).toBe(s.now() + 5_000)
    expect(matchesWindow(s.room, initial)).toBe(false)
    s.act('p0', { kind: 'ready', value: false })
    expect(s.room.phase).toBe('LOBBY')
    s.act('p0', { kind: 'ready', value: true })
    s.connect('p2', false)
    expect(s.room.phase).toBe('LOBBY')
    s.connect('p2', true)
    expect(s.room.phase).toBe('LOBBY')
    s.act('p2', { kind: 'ready', value: true })
    s.deadline()
    expect(s.room.phase).toBe('WORD_REVEAL')
  })

  it('支持中英文、数字、全角归一化与断线昵称保留', () => {
    const s = scenario()
    s.act('guest', { kind: 'rename', nickname: '  小明 ７  ' })
    expect(s.room.members.guest?.nickname).toBe('小明 7')
    expect(() => s.act('p0', { kind: 'rename', nickname: 'Ｐ1' })).toThrowError('nameTaken')
    expect(() => s.act('p0', { kind: 'rename', nickname: '\u200b' })).toThrowError('nickname')
    expect(() => s.act('p0', { kind: 'rename', nickname: '超'.repeat(13) })).toThrowError('nickname')
    s.connect('p1', false)
    expect(() => validateNickname(s.room, 'P1', 'new', s.now(), TIMES)).toThrowError('nameTaken')
    expect(validateNickname(s.room, 'P1', 'new', s.now() + TIMES.disconnect, TIMES)).toBe('P1')
  })
})

describe('完整游戏', () => {
  const sizes = Object.keys(ROLE_COUNTS).map(Number) as (keyof typeof ROLE_COUNTS)[]
  it.each(sizes)('%i 人按人数分配角色并可由任意阵营获胜', size => {
    for (const winner of ['civilian', 'undercover'] as const) {
      const s = scenario(size)
      const game = s.start()
      for (const role of ['civilian', 'undercover'] as const) {
        expect(game.players.filter(player => player.role === role)).toHaveLength(ROLE_COUNTS[size][role])
      }
      expect(game.words.civilian).not.toBe(game.words.undercover)
      expect(new Set(game.order).size).toBe(size)
      expect(victory(game, 'elimination')).toBeNull()
      for (let round = 0; s.room.phase !== 'GAME_RESULT' && round < size; round++) {
        s.toVoting()
        const active = living(game)
        const target = active.find(player => player.role !== winner)!
        const backup = active.find(player => player.id !== target.id)!
        for (const player of active) {
          s.act(player.id, { kind: 'vote', target: player.id === target.id ? backup.id : target.id })
        }
        expect(s.room.phase).toBe('ROUND_RESULT')
        expect(s.view('guest').players.find(player => player.id === target.id)).toMatchObject({
          status: 'voted_out', role: target.role,
        })
        expect(s.view('guest').result).toBeNull()
        s.deadline()
      }
      expect(s.room.phase).toBe('GAME_RESULT')
      expect(s.view('guest').result?.outcome.winner).toBe(winner)
      s.act('p0', { kind: 'reset' })
      expect(s.view('guest').hasPreviousResult).toBe(true)
      for (const id of s.ids) {
        expect(s.room.members[id]).toMatchObject({ joined: true, ready: false })
        s.act(id, { kind: 'ready', value: true })
      }
      s.deadline()
      expect(s.room.game?.id).not.toBe(game.id)
      expect(s.room.game?.words).not.toEqual(game.words)
      expect(s.room.members.guest?.joined).toBe(false)
    }
  })

  it('角色、发言顺序及词语归属随随机源改变', () => {
    const games = Array.from({ length: 20 }, (_, index) => scenario(8, index * 293).start())
    expect(new Set(games.map(game => game.players.filter(p => p.role === 'undercover').map(p => p.id).join())).size).toBeGreaterThan(5)
    expect(new Set(games.map(game => game.order.join())).size).toBeGreaterThan(5)
    expect(new Set(games.map(game => game.words.civilian)).size).toBe(2)
  })

  it('词语和实时选票逐人投影，隐藏卧底同伴及其他阵营', () => {
    const s = scenario(8)
    const game = s.start()
    const spectator = s.view('guest')
    expect(JSON.stringify(spectator)).not.toMatch(/可乐|雪碧|undercover|civilian/)
    for (const player of game.players) {
      const view = s.view(player.id)
      expect(view.me.word).toBe(game.words[player.role])
      expect(view.players.every(candidate => candidate.role === undefined)).toBe(true)
      expect(JSON.stringify(view)).not.toContain(game.words[player.role === 'civilian' ? 'undercover' : 'civilian'])
    }
    s.toVoting()
    s.act('p0', { kind: 'vote', target: 'p1' })
    expect(s.view('p0').me.voted).toBe(true)
    expect(s.view('p1').me.voted).toBe(false)
    expect(s.view('guest').voteCount).toEqual({ received: 1, eligible: 8 })
    expect(s.view('guest').ballots).toEqual([])
  })

  it('严格限制描述、讨论、投票和迟到用户的权限', () => {
    const s = scenario()
    const game = s.start()
    addMember(s.room, 'late', '新朋友', s.now())
    s.connect('late', true)
    expect(() => s.act('late', { kind: 'join' })).toThrowError('phase')
    expect(() => s.act('late', { kind: 'seen' })).toThrowError('forbidden')
    expect(() => s.act('p0', { kind: 'rename', nickname: '新名字' })).toThrowError('forbidden')
    s.act('p0', { kind: 'seen' })
    expect(() => s.act('p0', { kind: 'seen' })).toThrowError('duplicate')
    s.deadline()
    const speaker = game.queue[0]!
    const player = game.players.find(candidate => candidate.id === speaker)!
    const illegal = [...game.words[player.role]].join('　·\u200b')
    expect(() => s.act(speaker, { kind: 'describe', text: illegal })).toThrowError('revealsWord')
    expect(() => s.act(speaker, { kind: 'describe', text: ' ' })).toThrowError('description')
    expect(() => s.act(speaker, { kind: 'describe', text: '字'.repeat(101) })).toThrowError('description')
    expect(() => s.act('guest', { kind: 'describe', text: '尝试描述' })).toThrowError('forbidden')
    expect(() => checkChat(s.room, speaker, '发错频道')).toThrowError('forbidden')
    s.deadline()
    expect(game.descriptions[0]).toMatchObject({ playerId: speaker, text: null })
    s.describeAll()
    expect(chatPermission(s.room, speaker)).toEqual({ channel: 'discussion', canChat: true })
    expect(checkChat(s.room, 'guest', '旁观').channel).toBe('spectator')
    expect(() => s.act('guest', { kind: 'endDiscussion' })).toThrowError('forbidden')
    s.deadline()
    expect(() => s.act('guest', { kind: 'vote', target: 'p1' })).toThrowError('forbidden')
    expect(() => s.act('p0', { kind: 'vote', target: 'p0' })).toThrowError('invalidTarget')
    s.act('p0', { kind: 'vote', target: 'p1' })
    expect(() => s.act('p0', { kind: 'vote', target: 'p2' })).toThrowError('duplicate')
    expect(() => checkChat(s.room, 'p0', '投票期间')).toThrowError('forbidden')
    s.deadline()
    expect(game.ballots[0]?.votes.filter(vote => vote.targetId === null)).toHaveLength(2)
    expect(chatPermission(s.room, 'p1').channel).toBe('spectator')
  })

  it('平票补充描述和限选复投，二次平票后进入下一轮', () => {
    const s = scenario(4)
    const game = s.start()
    s.toVoting()
    for (const [voter, target] of [['p0', 'p1'], ['p1', 'p0'], ['p2', 'p1'], ['p3', 'p0']] as const) {
      s.act(voter, { kind: 'vote', target })
    }
    expect(s.room.phase).toBe('TIE_DESCRIBING')
    expect([...game.queue].sort()).toEqual(['p0', 'p1'])
    expect(s.view('guest').ballots).toEqual([])
    s.describeAll()
    expect(s.room.phase).toBe('TIE_VOTING')
    expect(s.view('p2').me.targets.sort()).toEqual(['p0', 'p1'])
    expect(s.view('p0').me.targets).toEqual(['p1'])
    expect(() => s.act('p2', { kind: 'vote', target: 'p3' })).toThrowError('invalidTarget')
    for (const [voter, target] of [['p0', 'p1'], ['p1', 'p0'], ['p2', 'p1'], ['p3', 'p0']] as const) {
      s.act(voter, { kind: 'vote', target })
    }
    expect(s.room.phase).toBe('ROUND_RESULT')
    expect(s.view('guest').ballots.map(ballot => ballot.attempt)).toEqual([1, 2])
    expect(game.roundResult?.reason).toBe('tie')
    const previousWindow = actionWindow(s.room)
    s.deadline()
    expect(s.room.phase).toBe('DESCRIBING')
    expect(game.round).toBe(2)
    expect(matchesWindow(s.room, previousWindow)).toBe(false)
  })

  it('连续三轮全员弃票判平局，闹钟重复执行不重复结算', () => {
    const s = scenario()
    const game = s.start()
    for (let round = 1; round <= 3; round++) {
      s.toVoting()
      s.deadline()
      expect(game.roundResult).toEqual({ round, eliminatedId: null, reason: 'abstentions' })
      s.time(s.now())
      expect(game.ballots).toHaveLength(round)
      s.deadline()
    }
    expect(s.room.phase).toBe('GAME_RESULT')
    expect(s.view('guest').result?.outcome.winner).toBe('draw')
  })

  it('成功淘汰后无淘汰计数重新开始，淘汰玩家不能参与下一轮', () => {
    const s = scenario(5)
    const game = s.start()
    s.toVoting()
    s.deadline()
    expect(game.noEliminationRounds).toBe(1)
    s.deadline()
    s.toVoting()
    const [target, backup] = game.players.filter(player => player.role === 'civilian')
    for (const id of s.ids) s.act(id, { kind: 'vote', target: id === target!.id ? backup!.id : target!.id })
    expect(game.noEliminationRounds).toBe(0)
    s.deadline()
    expect(() => s.act(target!.id, { kind: 'describe', text: '我已出局' })).toThrowError('forbidden')
    expect(s.view(target!.id).me.channel).toBe('spectator')
  })
})

describe('离线及退出', () => {
  it('断线恢复保留词语及已提交选票，按时处理超时', () => {
    const s = scenario()
    s.start()
    s.toVoting()
    const word = s.view('p0').me.word
    s.act('p0', { kind: 'vote', target: 'p1' })
    s.connect('p0', false)
    s.time(s.now() + 10_000)
    s.connect('p0', true)
    expect(s.view('p0').me).toMatchObject({ word, voted: true })
    expect(s.view('p0').players.find(player => player.id === 'p0')?.online).toBe(true)
  })

  it('主动退出立刻隔离权限，在下一合法转换点判定胜负', () => {
    const s = scenario()
    const game = s.start()
    const spy = game.players.find(player => player.role === 'undercover')!
    s.act(spy.id, { kind: 'forfeit', confirm: true })
    expect(s.view(spy.id).me).toMatchObject({ channel: 'spectator', word: null })
    expect(s.room.phase).toBe('WORD_REVEAL')
    expect(s.view('guest').players.find(player => player.id === spy.id)?.role).toBeUndefined()
    expect(() => s.act(spy.id, { kind: 'join' })).toThrowError('phase')
    s.deadline()
    expect(s.view('guest').result?.outcome).toEqual({ winner: 'civilian', reason: 'departure' })
  })

  it('所有参与玩家离线满宽限期后中止，过期重连只旁观', () => {
    const s = scenario()
    s.start()
    const grace = s.now() + TIMES.disconnect
    for (const id of s.ids) s.connect(id, false)
    s.time(grace - 1)
    expect(s.room.phase).not.toBe('GAME_RESULT')
    expect(s.room.members.p0?.joined).toBe(true)
    s.time(grace)
    expect(s.view('guest').result?.outcome).toEqual({ winner: 'aborted', reason: 'all_left' })
    s.connect('p0', true)
    expect(s.room.members.p0?.joined).toBe(false)
  })

  it('房间空闲超过保留时限后清理历史并停止安排空闲任务', () => {
    const s = scenario()
    s.start()
    for (const id of [...s.ids, 'guest']) s.connect(id, false)
    const emptySince = s.now()
    s.time(emptySince + TIMES.disconnect)
    expect(s.room.phase).toBe('GAME_RESULT')
    expect(nextRoomDeadline(s.room, TIMES)).toBe(emptySince + TIMES.idle)
    expect(cleanIdleRoom(s.room, emptySince + TIMES.idle, TIMES)).toBe(true)
    expect(nextRoomDeadline(s.room, TIMES)).toBeNull()
    expect(s.room.game).toBeNull()
  })
})

it('平票候选人离场后，唯一剩余候选人自动弃票，其他人可以复投', () => {
  const s = scenario(7)
  const game = s.start()
  s.toVoting()
  const [a, b] = game.players.filter(player => player.role === 'civilian')
  const voters = game.players.filter(player => player.id !== a!.id && player.id !== b!.id)
  s.act(a!.id, { kind: 'vote', target: b!.id })
  s.act(b!.id, { kind: 'vote', target: a!.id })
  for (const [index, voter] of voters.slice(0, 4).entries()) {
    s.act(voter.id, { kind: 'vote', target: index % 2 === 0 ? a!.id : b!.id })
  }
  s.deadline()
  expect(s.room.phase).toBe('TIE_DESCRIBING')
  s.act(a!.id, { kind: 'forfeit', confirm: true })
  s.describeAll()
  expect(s.room.phase).toBe('TIE_VOTING')
  expect(s.view(b!.id).me.targets).toEqual([])
  expect(s.view(b!.id).voteCount).toEqual({ eligible: 5, received: 0 })
  for (const voter of voters) s.act(voter.id, { kind: 'vote', target: b!.id })
  expect(s.room.phase).toBe('ROUND_RESULT')
  expect(s.view('guest').ballots.at(-1)?.votes).toContainEqual({ voterId: b!.id, targetId: null })
})

it('投票期间离场导致提前结算时保留投票记录，且不重复认定为淘汰', () => {
  const s = scenario()
  const game = s.start()
  s.toVoting()
  const undercover = game.players.find(player => player.role === 'undercover')!
  const [voter, target] = game.players.filter(player => player.role === 'civilian')
  s.act(voter!.id, { kind: 'vote', target: target!.id })
  s.act(undercover.id, { kind: 'forfeit', confirm: true })
  expect(s.room.phase).toBe('VOTING')
  expect(s.view('guest').ballots).toEqual([])
  s.deadline()
  const result = s.view('guest').result
  expect(result?.outcome).toEqual({ winner: 'civilian', reason: 'departure' })
  expect(result?.eliminations).toEqual([])
  expect(result?.ballots[0]).toMatchObject({ interrupted: true, eliminatedId: null })
  expect(result?.ballots[0]?.votes).toContainEqual({ voterId: voter!.id, targetId: target!.id })
})
