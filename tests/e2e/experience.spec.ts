import type { Page } from '@playwright/test'
import { enter, expect, test } from './fixture'

test('多人从大厅玩到结算，再开一局保留玩家名单', async ({ browser, page, app }) => {
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()))
  const players = await Promise.all(contexts.map(context => context.newPage()))
  const names = ['小林', '小李', '小陈']
  const phase = (tab: Page, name: string) => expect(tab.getByTestId('phase')).toHaveAttribute('data-phase', name)
  const tab = players[0]!
  try {
    await Promise.all([
      enter(page, app.url, '旁观朋友'),
      ...players.map((player, index) => enter(player, app.url, names[index]!)),
    ])
    await Promise.all(players.map(player => player.getByRole('button', { name: '加入游戏' }).click()))
    await Promise.all(players.map(player => player.getByRole('button', { name: '准备', exact: true }).click()))
    await phase(page, 'COUNTDOWN')
    await tab.getByRole('button', { name: '取消准备' }).click()
    await phase(page, 'LOBBY')
    await tab.getByRole('button', { name: '准备', exact: true }).click()
    await phase(page, 'WORD_REVEAL')
    await expect(page.getByRole('button', { name: '查看词语' })).toHaveCount(0)
    await Promise.all(players.map(async player => {
      await player.getByRole('button', { name: '查看词语', exact: true }).click()
      await expect(player.getByTestId('private-word')).toHaveText(/^(芒果|菠萝)$/)
      await player.getByRole('button', { name: '已查看', exact: true }).click()
    }))

    for (let index = 0; index < players.length; index++) {
      const current = await Promise.any(players.map(async player => {
        await player.getByRole('textbox', { name: '正式描述' }).waitFor({ timeout: 8_000 })
        return player
      }))
      await current.getByRole('textbox', { name: '正式描述' }).fill(`这是第 ${index + 1} 条线索`)
      await current.getByRole('button', { name: '提交描述' }).click()
      await expect(page.getByText(`这是第 ${index + 1} 条线索`, { exact: true })).toBeVisible()
      await expect(current.getByRole('textbox', { name: '正式描述' })).toHaveCount(0)
    }

    await phase(page, 'DISCUSSING')
    await page.getByRole('textbox', { name: '聊天消息' }).fill('仅供旁观者查看')
    await page.getByRole('button', { name: '发送消息' }).click()
    await expect(page.getByText('仅供旁观者查看')).toBeVisible()
    await expect(tab.getByText('仅供旁观者查看')).toHaveCount(0)
    await tab.getByRole('textbox', { name: '聊天消息' }).fill('<img src=x onerror=alert(1)>')
    await tab.getByRole('button', { name: '发送消息' }).click()
    await expect(players[1]!.getByText('<img src=x onerror=alert(1)>', { exact: true })).toBeVisible()
    await expect(players[1]!.locator('.bubble img')).toHaveCount(0)
    await expect(page.getByText('<img src=x onerror=alert(1)>', { exact: true })).toHaveCount(0)
    await Promise.all(players.map(player => player.getByRole('button', { name: '结束讨论', exact: true }).click()))

    await phase(page, 'VOTING')
    await tab.getByRole('button', { name: names[1], exact: true }).click()
    await tab.getByRole('button', { name: '确认投票' }).click()
    await expect(tab.getByText('已投票，等待结算。')).toBeVisible()
    await tab.reload()
    await phase(tab, 'VOTING')
    await expect(tab.getByText('已投票，等待结算。')).toBeVisible()

    await Promise.all(players.slice(1).map(async player => {
      await player.getByRole('button', { name: names[0], exact: true }).click()
      await player.getByRole('button', { name: '确认投票' }).click()
    }))
    await phase(page, 'GAME_RESULT')
    await expect(page.getByRole('heading', { name: /平民获胜|卧底获胜/ })).toBeVisible()
    await page.getByRole('button', { name: '查看记录' }).click()
    await expect(page.getByRole('heading', { name: '阵营与身份' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '投票记录' })).toBeVisible()
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await tab.getByRole('button', { name: '再来一局' }).click()
    await phase(page, 'LOBBY')
    await expect(tab.getByRole('button', { name: '准备', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '加入游戏' })).toBeVisible()
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})
