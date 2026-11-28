import { enter, expect, test } from './fixture'

test('小屏幕和键盘模拟保留输入框，网络恢复后保留席位', async ({ page, context, app }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await enter(page, app.url, '小屏玩家')
  await page.getByRole('button', { name: '加入游戏' }).click()
  const composer = page.getByRole('textbox', { name: '聊天消息' })
  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [430, 932]] as const) {
    await page.setViewportSize({ width, height })
    await expect(composer).toBeVisible()
    await expect.poll(async () => {
      const box = await composer.boundingBox()
      return Boolean(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height)
    }).toBe(true)
  }
  await composer.focus()
  await page.evaluate(() => {
    const viewport = visualViewport!
    Object.defineProperty(viewport, 'height', { configurable: true, value: 330 })
    Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 0 })
    viewport.dispatchEvent(new Event('resize'))
  })
  await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open')
  await expect.poll(async () => ((await composer.boundingBox())?.y ?? 999)).toBeLessThan(290)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.evaluate(() => {
    const viewport = visualViewport!
    Reflect.deleteProperty(viewport, 'height')
    Reflect.deleteProperty(viewport, 'offsetTop')
    viewport.dispatchEvent(new Event('resize'))
  })
  await composer.blur()
  await expect(page.getByRole('button', { name: '转为旁观' })).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText('网络已断开。恢复网络后将自动重连。')).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByText('网络已断开。恢复网络后将自动重连。')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '转为旁观' })).toBeEnabled()
  await composer.fill('重连后的消息')
  await page.getByRole('button', { name: '发送消息' }).click()
  await expect(page.getByText('重连后的消息', { exact: true })).toBeVisible()
})

test('安装引导、主题和 PWA 离线外壳可用，缓存不包含 API', async ({ page, app, context }) => {
  await page.goto(app.url)
  await page.getByRole('button', { name: '安装应用' }).click()
  await expect(page.getByRole('heading', { name: '添加到主屏幕' })).toBeVisible()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '深色', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  const manifest = await (await page.request.get(new URL('/manifest.webmanifest', app.url).href)).json()
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/', lang: 'zh-CN' })
  for (const icon of manifest.icons as { src: string }[]) {
    expect((await page.request.get(new URL(icon.src, app.url).href)).ok()).toBe(true)
  }
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  const precache = await page.evaluate(async () => {
    const keys = (await caches.keys()).filter(key => key.startsWith('undercover-shell-'))
    const requests = await (await caches.open(keys[0]!)).keys()
    return requests.map(request => new URL(request.url).pathname)
  })
  expect(precache).toContain('/')
  expect(precache.some(path => path.startsWith('/assets/'))).toBe(true)
  expect(precache.every(path => !path.startsWith('/api/') && path !== '/sw.js')).toBe(true)

  // Chromium's test driver permits offline navigation through a controlling worker.
  if (test.info().project.name === 'Desktop Chromium') {
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading', { name: '谁是卧底？' })).toBeVisible()
    await expect(page.getByRole('button', { name: '重新连接' })).toBeVisible()
    await context.setOffline(false)
  }
})
