import { expect, test } from '@playwright/test'

for (const viewport of [{ width: 1697, height: 957 }, { width: 1280, height: 720 }, { width: 900, height: 800 }, { width: 390, height: 844 }]) {
test(`production detail keeps one scroll container at ${viewport.width}px`, async ({ page }, info) => {
  await page.setViewportSize(viewport)
  const detail = {
    id: 'scroll-layout', sku: 'SCROLL-SKU', createMethod: 'manual', orderType: '大货',
    status: '待指派跟单员', urgency: '正常交期', voided: false, handler: null,
    salesperson: { unionId: 'scroll-sales', name: '测试业务员' },
    actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false,
    payload: { orderQuantity: 30, needsCadConfirmation: false, needsMold: false },
    productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [], syncStatus: 'local_only',
    customerLogos: [{ fileToken: 'saved-logo', name: 'image10.png', url: '/api/scroll-logo' }], dxfFiles: [],
  }
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'scroll-sales', name: '测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/production-workspace/scroll-layout') return route.fulfill({ json: detail })
    if (path === '/api/scroll-logo') return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64') })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/scroll-layout')
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form).toBeVisible({ timeout: 15_000 })
  const workspace = page.getByRole('main', { name: '生产流程工作区', exact: true })
  const layout = workspace.locator('..')
  const desktop = page.viewportSize()!.width >= 1280
  const geometry = () => page.evaluate(() => {
    const root = document.scrollingElement!
    return { height: window.innerHeight, scrollHeight: root.scrollHeight, scrollTop: root.scrollTop, width: window.innerWidth, scrollWidth: root.scrollWidth, overflows: [...document.querySelectorAll('body *')].filter((el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1).map((el) => ({ tag: el.tagName, label: el.getAttribute('aria-label'), classes: el.className, height: el.clientHeight, scrollHeight: el.scrollHeight, overflow: getComputedStyle(el).overflowY })).slice(0, 15) }
  })
  await info.attach('initial-scroll-geometry', { body: JSON.stringify(await geometry(), null, 2), contentType: 'application/json' })
  const initial = await geometry()
  expect(initial.scrollHeight, 'document should not add a second scrollbar').toBeLessThanOrEqual(initial.height + 1)
  expect(initial.scrollWidth).toBeLessThanOrEqual(initial.width + 1)
  const mainBox = (await workspace.boundingBox())!
  if (desktop) {
    expect(Math.abs(mainBox.y + mainBox.height - (initial.height - 12))).toBeLessThanOrEqual(1)
  } else {
    expect(await workspace.evaluate((element) => element.scrollHeight - element.clientHeight), 'narrow workspace should use the enclosing page scroll').toBeLessThanOrEqual(1)
  }
  const progress = page.getByRole('region', { name: '生产流程进度', exact: true })
  const comments = page.getByRole('complementary', { name: '评论区', exact: true })
  const before = desktop ? { progress: await progress.boundingBox(), comments: await comments.boundingBox() } : null
  const scroller = desktop ? workspace : layout
  await scroller.hover({ position: { x: 20, y: 100 } })
  await page.mouse.wheel(0, 10000)
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  const logo = form.getByRole('list', { name: '已保存的客户 Logo', exact: true }).getByText('image10.png', { exact: true })
  await logo.scrollIntoViewIfNeeded()
  await expect(logo).toBeInViewport()
  await form.getByLabel('客户 Logo', { exact: true }).setInputFiles({ name: 'pending-logo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64') })
  await expect(form.getByRole('img', { name: 'pending-logo.png', exact: true })).toBeVisible()
  if (desktop) {
    await expect(page.getByRole('heading', { name: '当前步骤', exact: true })).toBeInViewport()
    expect(await progress.boundingBox()).toEqual(before!.progress)
    expect(await comments.boundingBox()).toEqual(before!.comments)
  } else {
    await comments.getByRole('textbox').scrollIntoViewIfNeeded()
    await expect(comments.getByRole('textbox')).toBeInViewport()
  }
  const after = await geometry()
  expect(after.scrollTop).toBe(0)
  expect(after.scrollHeight).toBeLessThanOrEqual(after.height + 1)
  await page.screenshot({ path: info.outputPath('production-detail-scroll.png'), fullPage: true })
})
}
