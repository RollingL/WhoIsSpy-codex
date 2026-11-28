import { errorResponse, localHTTP } from './http'
import type { Env } from './room-object'
export { GameRoom } from './room-object'

export const ROOM_NAME = 'public-room-v1'

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    if (url.protocol !== 'https:' && !localHTTP(url)) return errorResponse('forbidden', 403)

    if (url.pathname === '/api/session' && request.method === 'GET') {
      if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return errorResponse('forbidden', 403)
    } else if ((url.pathname === '/api/session' && request.method === 'POST') ||
               (url.pathname === '/api/socket' && request.method === 'GET')) {
      if (request.headers.get('Origin') !== url.origin) return errorResponse('forbidden', 403)
      if (url.pathname === '/api/socket' && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return errorResponse('malformed', 426)
      }
    } else {
      return errorResponse('malformed', 404)
    }
    return env.ROOM.getByName(ROOM_NAME).fetch(request)
  },
} satisfies ExportedHandler<Env>
