export function limitValue(value: string | undefined, fallback: number, min: number, max: number): number {
  const number = value ? Number(value) : fallback
  return Number.isInteger(number) ? Math.max(min, Math.min(max, number)) : fallback
}

export class WindowLimit {
  private readonly windows = new Map<string, { until: number; count: number }>()

  constructor(private readonly maximum: number, private readonly windowMs: number) {}

  blocked(key: string, now: number): boolean {
    const current = this.windows.get(key)
    return !!current && current.until > now && current.count >= this.maximum
  }

  allow(key: string, now: number): boolean {
    const current = this.windows.get(key)
    if (current && current.until > now) {
      if (current.count >= this.maximum) return false
      current.count++
      return true
    }
    if (this.windows.size >= 256) {
      for (const [entry, window] of this.windows) {
        if (window.until <= now) this.windows.delete(entry)
      }
      if (this.windows.size >= 256 && !current) return false
    }
    this.windows.set(key, { until: now + this.windowMs, count: 1 })
    return true
  }
}
