import { expect, it } from 'vitest'
import { containsWord, nicknameValue, textValue, visibleLength } from '../../src/shared/text'
import { pickWords } from '../../src/server/words'

it('服务端选词避开最近 30 组并使用稳定的无序键', () => {
  let recent: string[] = []
  for (let index = 0; index < 100; index++) {
    const result = pickWords(recent)
    expect(recent).not.toContain(result.key)
    expect(result.key).toBe([...result.words].sort().join('／'))
    recent = [...recent, result.key].slice(-30)
  }
})

it('按字形限制长度并拦截全角字符、标点和零宽空格分隔的原词', () => {
  expect(visibleLength('👩‍👩‍👧‍👦１２汉e\u0301')).toBe(5)
  expect(nicknameValue('１２Ａ 小王')).toBe('12A 小王')
  expect(textValue('\u200b\u200d', 100)).toBeNull()
  expect(textValue('👩‍👩‍👧‍👦'.repeat(100), 100)).not.toBeNull()
  expect(containsWord('这是一台Ｐ Ｓ—５', 'PS5')).toBe(true)
  expect(containsWord('很像空　\u200b调', '空调')).toBe(true)
  expect(containsWord('夏天常用的电器', '空调')).toBe(false)
})
