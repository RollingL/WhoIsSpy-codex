import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import packageInfo from './package.json' with { type: 'json' }

const publicShell = [
  '/manifest.webmanifest', '/favicon.png', '/apple-touch-icon.png', '/icon-192.png',
  '/icon-512.png', '/icon-maskable.png', '/cover.webp',
]

function appShell(): Plugin {
  return {
    name: 'undercover-app-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && Object.keys(item.modules).some(id => /[/\\]src[/\\](server|word-bank|game)[/\\]/.test(id))) {
          this.error('Browser bundle contains a server-only game module.')
        }
      }
      const template = readFileSync('src/client/service-worker.js', 'utf8')
      const paths = ['/', ...Object.keys(bundle).filter(file => file.startsWith('assets/')).map(file => `/${file}`), ...publicShell]
      const hash = createHash('sha256').update(template).update(readFileSync('index.html')).update(JSON.stringify(paths))
      for (const path of publicShell) hash.update(readFileSync(`public${path}`))
      this.emitFile({
        type: 'asset', fileName: 'sw.js',
        source: template.replace('__SHELL_HASH__', JSON.stringify(hash.digest('hex').slice(0, 16)))
          .replace('__SHELL_PATHS__', JSON.stringify(paths)),
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), appShell()],
  define: { __APP_VERSION__: JSON.stringify(packageInfo.version) },
  build: { outDir: 'dist/client', target: 'safari16.4', sourcemap: false },
})
