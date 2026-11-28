import type { ErrorCode } from '../shared/protocol'

const secureName = '__Host-undercover'
const localName = 'undercover_local'
const encoder = new TextEncoder()

export const SESSION_SECONDS = 30 * 24 * 60 * 60
export const RENEW_WITHIN = 7 * 24 * 60 * 60 * 1000

export function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

export function errorResponse(code: ErrorCode, status: number): Response {
  return json({ code }, status)
}

export function localHTTP(url: URL): boolean {
  return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
}

export function cookieToken(request: Request): string | null {
  const name = localHTTP(new URL(request.url)) ? localName : secureName
  for (const part of request.headers.get('Cookie')?.split(';') ?? []) {
    const [key, value] = part.trim().split('=')
    if (key === name && value && /^[a-f0-9]{64}$/.test(value)) return value
  }
  return null
}

export function sessionCookie(request: Request, token: string): string {
  const local = localHTTP(new URL(request.url))
  return `${local ? localName : secureName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${local ? '' : '; Secure'}`
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
}

export function newToken(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)))
}

export async function digest(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))
}

export function equalDigests(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let index = 0; index < a.length; index++) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return mismatch === 0
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

export async function readSessionBody(request: Request): Promise<{ nickname: string; password: string } | null> {
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim() !== 'application/json' ||
      Number(request.headers.get('Content-Length')) > 1024) return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let body = ''
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 1024) return null
      body += decoder.decode(part.value, { stream: true })
    }
    const value = record(JSON.parse(body + decoder.decode()))
    if (!value || typeof value.nickname !== 'string' || value.nickname.length > 128 ||
        (value.password !== undefined && (typeof value.password !== 'string' || value.password.length > 256))) {
      return null
    }
    return { nickname: value.nickname, password: (value.password as string | undefined) ?? '' }
  } catch {
    return null
  } finally {
    if (size > 1024) void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
