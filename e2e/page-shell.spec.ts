import { expect, test, type Page } from '@playwright/test'

const adminPayload = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

async function expectHeaderAlignsWithPage(page: Page) {
  const header = page.locator('[data-app-header-bar]')
  const shell = page.locator('[data-app-page-shell]')
  await expect(header).toBeVisible()
  await expect(shell).toBeVisible()
  const headerBox = await header.boundingBox()
  const shellBox = await shell.boundingBox()
  expect(headerBox).toBeTruthy()
  expect(shellBox).toBeTruthy()
  expect(Math.abs(headerBox!.x - shellBox!.x)).toBeLessThan(1)
  expect(Math.abs(headerBox!.width - shellBox!.width)).toBeLessThan(1)
}

test('keeps header and page content on the same width across workspaces', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(adminPayload),
  }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/notifications**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ notifications: [], unreadCount: 0 }),
  }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }),
  }))
  await page.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [], summary: { total: 0, byStatus: {} } }),
  }))
  await page.route('**/api/supplier-contracts**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [], summary: { total: 0, byStatus: {} }, total: 0, page: 1, pageSize: 10 }),
    })
  })
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ tables: [] }),
  }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      generatedAt: '2026-09-14T08:00:00.000Z',
      health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' },
      jobs: { byStatus: {}, oldestPendingAgeSeconds: null },
      outbox: { byStatus: {}, oldestPendingAgeSeconds: null },
      inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null },
      queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 },
      inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 },
    }),
  }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }),
  }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      feishuRecordId: 'e2e-quote-001',
      localId: 'e2e-local-001',
      item: 'E2E 测试戒指',
      material: 'S925',
      style: '戒指',
      images: [],
      status: '业务确认',
      canEdit: true,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))

  const compactNav = page.getByRole('button', { name: '打开工作台导航', exact: true })
  const compact = page.viewportSize()!.width < 1280
  const workspaces = [
    { path: '/quotes', name: '珠宝报价' },
    { path: '/labor-fee', name: '工费审核' },
    { path: '/supplier-contracts', name: '合同下单' },
    { path: '/data', name: '数据管理' },
    { path: '/operations', name: '运维管理' },
  ]
  for (const { path, name } of workspaces) {
    await page.goto(path)
    await expectHeaderAlignsWithPage(page)
    const navigation = compact ? page.getByRole('dialog', { name: '工作台导航' }) : page.locator('[data-app-header-bar]')
    if (compact) {
      await expect(compactNav).toHaveText(name)
      await expect(compactNav).toHaveCSS('background-color', 'rgb(23, 42, 36)')
      await expect(compactNav).toHaveAccessibleDescription(`当前工作台：${name}`)
      await compactNav.focus()
      await page.keyboard.press('Enter')
    }
    const businessNav = navigation.getByRole('navigation', { name: '业务工作台' })
    await expect(businessNav.getByRole('link')).toHaveText(['珠宝报价', '生产数据', '工费审核', '合同下单'])
    const overflow = await businessNav.evaluate((el) => {
      const style = getComputedStyle(el)
      return { overflowX: style.overflowX, overflowY: style.overflowY, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
    })
    expect(['visible', 'clip']).toContain(overflow.overflowX)
    expect(['visible', 'clip']).toContain(overflow.overflowY)
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1)
    const managementNav = navigation.getByRole('navigation', { name: compact ? '管理' : '管理工作台', exact: true })
    await expect(managementNav).toBeVisible()
    await expect(managementNav.getByRole('link')).toHaveText(['仪表盘', '数据管理', '运维管理'])
    await expect(managementNav.getByRole('link', { name: '流程', exact: true })).toHaveCount(0)
    const active = navigation.locator('a[aria-current="page"]')
    await expect(active).toHaveCount(1)
    await expect(active).toHaveText(name)
    await expect(active).toHaveCSS('background-color', 'rgb(23, 42, 36)')
    if (compact) {
      await expect(active.locator('svg')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(compactNav).toBeFocused()
    } else {
      await expect(active).toHaveCSS('text-decoration-line', 'underline')
    }
    await expect(page.locator('[data-app-header-bar]').getByRole('link', { name: '操作设置', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '返回列表' })).toHaveCount(0)
  }

  await page.locator('[data-app-header-bar]').getByRole('link', { name: '操作设置', exact: true }).click()
  await expect(page.locator('[data-app-header-bar]').getByRole('link', { name: '操作设置', exact: true })).toHaveAttribute('aria-current', 'page')
  if (compact) await expect(compactNav).toHaveText('操作设置')

  await page.goto('/quotes/e2e-local-001')
  await expectHeaderAlignsWithPage(page)
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '页面导航' })).toContainText('报价')
  await expect(page.getByRole('navigation', { name: '业务工作台' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '管理工作台' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '操作设置', exact: true })).toBeVisible()

  await page.getByRole('button', { name: '返回列表' }).click()
  await expect(page).toHaveURL(/\/quotes$/)
  if (compact) {
    await expect(compactNav).toHaveText('珠宝报价')
  } else {
    await expect(page.getByRole('navigation', { name: '业务工作台' }).locator('a[aria-current="page"]')).toHaveText('珠宝报价')
    await expect(page.getByRole('navigation', { name: '管理工作台' })).toBeVisible()
  }
})
