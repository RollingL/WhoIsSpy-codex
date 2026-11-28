import { useEffect, useState } from 'react'
import { remember, storedValue } from './session'

export type Theme = 'system' | 'light' | 'dark'
const mq = '(prefers-color-scheme: dark)'

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = storedValue('undercover-theme')
    return saved === 'light' || saved === 'dark' ? saved : 'system'
  })

  useEffect(() => {
    const media = matchMedia(mq)
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#161323' : '#f6f5fa')
    }
    apply()
    media.addEventListener('change', apply)
    remember('undercover-theme', theme)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  return [theme, setTheme] as const
}

export function useViewport(): void {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const root = document.documentElement
        const height = Math.round(viewport.height)
        const top = Math.round(viewport.offsetTop)
        const keyboard = viewport.scale === 1 && window.innerHeight - height > 100
        if (viewport.scale === 1) {
          root.style.setProperty('--app-height', `${height}px`)
          root.style.setProperty('--viewport-top', `${top}px`)
        }
        root.dataset.keyboard = keyboard ? 'open' : 'closed'
      })
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    window.addEventListener('pageshow', update)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('pageshow', update)
    }
  }, [])
}

export function useAppUpdate() {
  const [update, setUpdate] = useState<ServiceWorker | null>(null)
  const [applied, setApplied] = useState(false)
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return
    let disposed = false
    let registration: ServiceWorkerRegistration | null = null
    const observed = new Set<ServiceWorker>()
    const check = () => {
      if (!disposed && registration?.waiting && navigator.serviceWorker.controller) setUpdate(registration.waiting)
    }
    const observe = () => {
      const worker = registration?.installing
      if (!worker || observed.has(worker)) return
      observed.add(worker)
      worker.addEventListener('statechange', check)
    }
    const refresh = () => {
      if (document.visibilityState === 'visible') void registration?.update().catch(() => undefined)
    }
    const changed = () => {
      if (registration?.waiting) return
      setUpdate(null)
    }
    void navigator.serviceWorker.register('/sw.js').then(value => {
      if (disposed) return
      registration = value
      check()
      observe()
      value.addEventListener('updatefound', observe)
      navigator.serviceWorker.addEventListener('controllerchange', changed)
      document.addEventListener('visibilitychange', refresh)
    }).catch(() => undefined)
    return () => {
      disposed = true
      registration?.removeEventListener('updatefound', observe)
      for (const worker of observed) worker.removeEventListener('statechange', check)
      navigator.serviceWorker.removeEventListener('controllerchange', changed)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return {
    waiting: update !== null,
    applied,
    apply() {
      if (!update) return
      update.postMessage({ type: 'activateUpdate' })
      setUpdate(null)
      setApplied(true)
    },
  }
}
