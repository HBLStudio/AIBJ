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

  for (const path of ['/quotes', '/labor-fee', '/supplier-contracts', '/data', '/operations']) {
    await page.goto(path)
    await expectHeaderAlignsWithPage(page)
    const businessNav = page.getByRole('navigation', { name: '业务工作台' })
    await expect(businessNav.getByRole('link')).toHaveText(['珠宝报价', '生产数据', '工费审核', '合同下单'])
    const overflow = await businessNav.evaluate((el) => {
      const style = getComputedStyle(el)
      return { overflowX: style.overflowX, overflowY: style.overflowY, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
    })
    expect(['visible', 'clip']).toContain(overflow.overflowX)
    expect(['visible', 'clip']).toContain(overflow.overflowY)
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1)
    const managementNav = page.getByRole('navigation', { name: '管理工作台' })
    await expect(managementNav).toBeVisible()
    await expect(managementNav.getByRole('link')).toHaveText(['仪表盘', '数据管理', '运维管理'])
    await expect(managementNav.getByRole('link', { name: '流程', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: '操作设置', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '返回列表' })).toHaveCount(0)
  }

  await page.goto('/quotes')
  const adminNav = page.getByRole('navigation', { name: '管理工作台' })
  await expect(adminNav.getByRole('link')).toHaveText(['仪表盘', '数据管理', '运维管理'])
  await expect(adminNav.getByRole('link', { name: '流程', exact: true })).toHaveCount(0)

  await page.goto('/quotes/e2e-local-001')
  await expectHeaderAlignsWithPage(page)
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '页面导航' })).toContainText('报价')
  await expect(page.getByRole('navigation', { name: '业务工作台' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '管理工作台' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '操作设置', exact: true })).toBeVisible()

  await page.getByRole('button', { name: '返回列表' }).click()
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page.getByRole('navigation', { name: '业务工作台' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '管理工作台' })).toBeVisible()
})
