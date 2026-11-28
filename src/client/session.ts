import { ERRORS } from '../shared/protocol'
import type { SessionInfo, SessionResponse } from '../shared/protocol'

export async function requestSession(
  body?: { nickname: string; password: string }, signal?: AbortSignal,
): Promise<{ session: SessionInfo | null; passwordRequired: boolean }> {
  const response = await fetch('/api/session', {
    credentials: 'same-origin', cache: 'no-store', signal,
    ...(body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {}),
  })
  const data = await response.json() as SessionResponse
  if ('code' in data) throw new Error(ERRORS[data.code] ?? ERRORS.unavailable)
  return data
}

export function storedValue(key: string): string {
  try { return localStorage.getItem(key) ?? '' } catch { return '' }
}

export function remember(key: string, value: string): void {
  try { localStorage.setItem(key, value) } catch { /* Safari can disable storage. */ }
}
