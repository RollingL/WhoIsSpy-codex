import { TIMES } from '../../src/game/model'
import type { GameDependencies } from '../../src/game/model'
import app from '../../src/server/index'
import { GameRoom as ProductionRoom } from '../../src/server/room-object'
import type { Env } from '../../src/server/room-object'

export class GameRoom extends ProductionRoom {
  protected override readonly rules: GameDependencies = {
    timings: { ...TIMES, countdown: 1600, roundResult: 750 },
    random: Math.random, id: () => crypto.randomUUID(),
    pickWords: () => ({ key: 'test-pair', words: ['芒果', '菠萝'] }),
  }
}

export default {
  fetch(request, env) {
    return new URL(request.url).pathname.startsWith('/api/') ? app.fetch(request, env) : env.TEST_ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Env & { TEST_ASSETS: Fetcher }>
