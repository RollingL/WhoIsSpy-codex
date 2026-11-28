import worker from '../../src/server/index'
import { GameRoom as ProductionRoom } from '../../src/server/room-object'
import type { GameDependencies } from '../../src/game/model'
import { TIMES } from '../../src/game/model'

export class GameRoom extends ProductionRoom {
  protected override readonly rules: GameDependencies = {
    id: () => crypto.randomUUID(), random: Math.random,
    timings: { ...TIMES, countdown: 500, reveal: 2400, describe: 2400, discuss: 2400, vote: 12_000, roundResult: 200 },
    pickWords: () => ({ key: 'fixture', words: ['纸飞机', '风筝'] }),
  }
}
export default worker
