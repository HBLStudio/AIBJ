import { expect, test } from '@playwright/test'

test('synchronization backlog remains visible when manual failure count is zero', async ({ page }, testInfo) => {
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { unionId: 'e2e-admin', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }] } } }))
  await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', route => route.fulfill({ json: {
    generatedAt: '2026-11-10T10:00:00Z',
    health: { level: 'problem', title: '同步异常', detail: '入站同步仍有 277 条在排队，排队任务已等待超过 30 分钟。' },
    queue: { pending: 4, retrying: 265, running: 8, active: 277, oldestActiveAgeSeconds: 6060, deadLetter: 0, deadLetterLast24h: 0, completed: 49, archived: 0 },
    inbound: { pending: 277, livePending: 277, affectedRecords: 177, retrying: 265, retryReasons: [{ label: '飞书数据暂未就绪', count: 168 }, { label: '飞书请求超时', count: 97 }], residual: 0, processed: 49, ignored: 0, failed: 0 },
    jobs: { byStatus: {}, oldestPendingAgeSeconds: 6060 }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, deadLetterGroups: [],
  } }))
  await page.route('**/api/admin/dead-letter-jobs?*', route => route.fulfill({ json: { jobs: [], total: 0, page: 1, pageSize: 50 } }))
  await page.goto('/operations')
  await expect(page.getByRole('heading', { name: '同步异常', exact: true })).toBeVisible()
  await expect(page.getByText('自动重试中', { exact: true })).toBeVisible()
  await expect(page.getByText('涉及 177 条业务记录；同一记录可能有多次变更')).toBeVisible()
  await expect(page.getByRole('heading', { name: '入站同步等待重试：265 条' })).toBeVisible()
  await expect(page.getByText('飞书数据暂未就绪 168 条；飞书请求超时 97 条')).toBeVisible()
  await expect(page.getByText('近 24 小时新增 0 条；不含自动重试')).toBeVisible()
  await expect(page.getByText('暂无需要人工处理的失败')).toBeVisible()
  expect(await page.locator('body').innerText()).not.toMatch(/eventId|活任务/)
  // Scope responsive acceptance to the changed dashboard; the existing shared
  // account/navigation header has an independent narrow-desktop overflow.
  const dashboard = page.locator('div.space-y-5').filter({ has: page.getByRole('heading', { name: '同步异常', exact: true }) }).first()
  const contentFits = await dashboard.evaluate(el => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, width: window.innerWidth, fits: el.scrollWidth <= el.clientWidth }))
  expect(contentFits.left).toBeGreaterThanOrEqual(0)
  expect(contentFits.right).toBeLessThanOrEqual(contentFits.width)
  expect(contentFits.fits).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('operations-sync-backlog.png'), fullPage: true })
})
