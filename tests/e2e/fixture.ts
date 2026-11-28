import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { test as base, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { buildSync } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'

const entry = buildSync({
  entryPoints: ['tests/e2e/browser-worker.ts'], bundle: true, write: false, format: 'esm',
  external: ['cloudflare:workers'], target: 'es2022',
}).outputFiles[0]!.text

const mediaTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css',
  '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json',
}

export const test = base.extend<{ app: { url: string; update(): void } }>({
  app: async ({}, use) => {
    let update = 0
    const root = resolve('dist/client')
    const mf = new Miniflare(convertV4MiniflareOptions({
      name: 'undercover-browser-tests', modules: true, script: entry, compatibilityDate: '2026-11-18',
      durableObjects: { ROOM: { className: 'GameRoom', useSQLite: true } },
      serviceBindings: {
        TEST_ASSETS: async request => {
          const path = new URL(request.url).pathname
          const file = resolve(root, path === '/' ? 'index.html' : '.' + path)
          if (!file.startsWith(root + sep)) return new Response(null, { status: 404 })
          try {
            const bytes = await readFile(file)
            const body = path === '/sw.js' && update
              ? bytes.toString().replace(/CACHE_PREFIX \+ "[a-f0-9]+"/, `CACHE_PREFIX + "fixture-${update}"`)
              : bytes
            return new Response(body, { headers: { 'content-type': mediaTypes[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' } })
          } catch {
            return new Response(null, { status: 404 })
          }
        },
      },
    }))
    try {
      await use({ url: (await mf.ready).href, update: () => update++ })
    } finally {
      await mf.dispose()
    }
  },
})

export async function enter(page: Page, url: string, nickname: string): Promise<void> {
  await page.goto(url)
  await page.getByLabel('你的昵称').fill(nickname)
  await page.getByRole('button', { name: '进入房间' }).click()
  await expect(page.getByTestId('phase')).toHaveAttribute('data-phase', 'LOBBY')
}

export { expect }
