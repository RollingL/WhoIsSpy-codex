import { readFile } from 'node:fs/promises'

const categories = [
  '日常生活', '食物饮品', '动物植物', '职业', '交通工具',
  '电子产品', '体育运动', '影视娱乐', '地理旅游', '常见抽象概念',
]
const bank = JSON.parse(await readFile(new URL('../src/word-bank/pairs.json', import.meta.url), 'utf8'))
const pairs = new Set()
const errors = []

for (const category of Object.keys(bank)) {
  if (!categories.includes(category)) errors.push(`未知分类 ${category}`)
}
for (const category of categories) {
  const entries = bank[category]
  if (!Array.isArray(entries) || !entries.length) {
    errors.push(`缺少分类 ${category}`)
    continue
  }
  for (const [index, pair] of entries.entries()) {
    const row = `${category} 第 ${index + 1} 组`
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(word =>
      typeof word === 'string' && word === word.normalize('NFKC') &&
      /^[\p{Script=Han}A-Za-z0-9·]{2,14}$/u.test(word) && /\p{Script=Han}/u.test(word))) {
      errors.push(`${row} 的词项格式无效`)
      continue
    }
    const [left, right] = pair.map(word => word.toLowerCase()).sort()
    const key = `${left}／${right}`
    if (left.includes(right) || right.includes(left)) errors.push(`${row} 中的两个词相同或包含彼此`)
    if (pairs.has(key)) errors.push(`${row} 是重复词对`)
    pairs.add(key)
  }
}
if (pairs.size < 1000) errors.push(`至少需要 1000 组有效词对，当前共 ${pairs.size} 组`)
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log(`词库检查通过，共 ${pairs.size} 组，覆盖 ${categories.length} 个分类。`)
  console.table(Object.fromEntries(categories.map(category => [category, bank[category].length])))
}
