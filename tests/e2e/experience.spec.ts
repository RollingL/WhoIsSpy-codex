import type { Page } from '@playwright/test'
import { enter, expect, test } from './fixture'

test('多人从大厅玩到结算，再开一局保留玩家名单', async ({ browser, browserName, page, app }) => {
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
    if (browserName === 'chromium') {
      await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
      app.update()
      await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update() })
      await expect(page.getByText('新版本已就绪，本局结束后可更新。')).toBeVisible()
      await expect(page.getByRole('button', { name: '更新应用' })).toHaveCount(0)
    }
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
    if (browserName === 'chromium') {
      const timeOrigin = await page.evaluate(() => performance.timeOrigin)
      await page.getByRole('button', { name: '更新应用' }).click()
      await expect(page.getByText('已准备好新版本，下次打开时生效。')).toBeVisible()
      await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter(key => key.startsWith('undercover-shell-'))))
        .toEqual(['undercover-shell-fixture-1'])
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin)
    }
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

test('主动退出需要二次确认，离场后不能重新加入当前对局', async ({ browser, page, app }) => {
  const contexts = await Promise.all(Array.from({ length: 2 }, () => browser.newContext()))
  const otherPlayers = await Promise.all(contexts.map(context => context.newPage()))
  const players = [page, ...otherPlayers]
  try {
    await Promise.all(players.map((player, index) => enter(player, app.url, `退出测试${index + 1}`)))
    await Promise.all(players.map(player => player.getByRole('button', { name: '加入游戏' }).click()))
    await Promise.all(players.map(player => player.getByRole('button', { name: '准备', exact: true }).click()))
    await expect(page.getByTestId('phase')).toHaveAttribute('data-phase', 'WORD_REVEAL')
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '退出本局' }).click()
    await page.getByRole('button', { name: '继续游戏' }).click()
    await expect(page.getByRole('button', { name: '查看词语', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '退出本局' }).click()
    await page.getByRole('button', { name: '确认退出' }).click()
    await expect(page.getByRole('heading', { name: '旁观聊天' })).toBeVisible()
    await expect(page.getByRole('button', { name: '查看词语', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '加入游戏' })).toHaveCount(0)
    await Promise.all(otherPlayers.map(player => player.getByRole('button', { name: '已查看', exact: true }).click()))
    await expect(page.getByTestId('phase')).toHaveAttribute('data-phase', 'GAME_RESULT')
    await expect(page.getByText('有玩家退出或断线超时，剩余人数已满足胜负条件。')).toBeVisible()
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})

test('查看历史时保留滚动位置，并提示未读消息', async ({ browser, page, app }) => {
  const second = await browser.newContext()
  try {
    await page.setViewportSize({ width: 320, height: 568 })
    const friend = await second.newPage()
    await Promise.all([enter(page, app.url, '看历史'), enter(friend, app.url, '发消息')])
    const say = async (sender: Page, text: string) => {
      await sender.getByRole('textbox', { name: '聊天消息' }).fill(text)
      await sender.getByRole('button', { name: '发送消息' }).click()
      await expect(page.getByText(text, { exact: true })).toBeVisible()
    }
    await say(page, '第一条长消息。'.repeat(26))
    await say(page, '第二条长消息。'.repeat(26))
    await say(friend, '第三条长消息。'.repeat(26))
    const log = page.getByRole('log')
    await expect.poll(() => log.evaluate(element => element.scrollTop)).toBeGreaterThan(50)
    await log.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')) })
    await say(friend, '这是一条新消息')
    await expect(page.getByRole('button', { name: '1 条新消息' })).toBeVisible()
    expect(await log.evaluate(element => element.scrollTop)).toBe(0)
    await page.getByRole('button', { name: '1 条新消息' }).click()
    await expect.poll(() => log.evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight))
      .toBeLessThan(5)
  } finally {
    await second.close()
  }
})
