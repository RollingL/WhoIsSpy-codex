const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
const forbidden = /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u
const visible = /[^\p{White_Space}\p{Cf}\p{M}]/u

export function visibleLength(text: string): number {
  let count = 0
  for (const { segment } of graphemes.segment(text)) {
    if (visible.test(segment)) count++
  }
  return count
}

export function nicknameValue(raw: string): string | null {
  const value = raw.normalize('NFKC').trim().replace(/\p{Zs}+/gu, ' ')
  if (value.length > 64 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*$/u.test(value)) return null
  return visibleLength(value) <= 12 ? value : null
}

export function textValue(raw: string, limit: number): string | null {
  const value = raw.trim()
  if (forbidden.test(value) || value.length > limit * 12) return null
  const count = visibleLength(value)
  return count > 0 && count <= limit ? value : null
}

function wordForm(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

export function containsWord(content: string, word: string): boolean {
  return wordForm(content).includes(wordForm(word))
}
