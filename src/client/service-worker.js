const CACHE_PREFIX = 'undercover-shell-'
const CACHE = CACHE_PREFIX + __SHELL_HASH__
const SHELL = __SHELL_PATHS__
const STATIC = new Set(SHELL.filter(path => path !== '/'))

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(SHELL.map(path => new Request(new URL(path, self.location.origin), { cache: 'reload' })))))
})

self.addEventListener('message', event => {
  if (event.data?.type === 'activateUpdate') event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search) return

  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match('/')) ?? Response.error()))
  } else if (STATIC.has(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) ?? await fetch(request))())
  }
})
