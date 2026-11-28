import bank from '../word-bank/pairs.json'
import type { GameDependencies } from '../game/model'

const pairs = Object.values(bank).flat().map(pair => {
  const [a, b] = pair as [string, string]
  return { key: [a, b].sort().join('／'), words: [a, b] as const }
})

export function randomFraction(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32
}

export const pickWords: GameDependencies['pickWords'] = recent => {
  const blocked = new Set(recent)
  const available = pairs.filter(pair => !blocked.has(pair.key))
  const source = available.length ? available : pairs
  return source[Math.floor(randomFraction() * source.length)]!
}
