import { expect, test } from '@playwright/test'

for (const [path, endpoint, label] of [
  ['/quotes', '/api/quotes', '报价工作台分类筛选'],
  ['/production-orders', '/api/production-workspace', '生产状态筛选'],
  ['/labor-fee', '/api/labor-fee-confirmations', '工费审核工作台分类筛选'],
  ['/supplier-contracts', '/api/supplier-contracts', '合同工作台分类筛选'],
] as const) {
  test(`${label} keeps exactly one choice across both rows`, async ({ page }) => {
    const requests: URL[] = []
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
        unionId: 'single-filter-admin', name: '筛选验证管理员', enName: null, email: null, avatarUrl: null,
        roles: [{ code: 'super_admin', name: '超级管理员' }],
      } } })
      if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
      if (url.pathname === endpoint) {
        requests.push(url)
        return route.fulfill({ json: {
          quotes: [], records: [], total: 0, page: 1, pageSize: 10,
          summary: { total: 25, all: 25, byStatus: {}, byCategory: { bulk: 5, sample: 20 }, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 },
          categories: { bulk: 5, sample_order: 20, manual: 20, system: 5 }, columnFilterFields: [],
        } })
      }
      return route.fulfill({ json: { users: [], suppliers: [], notifications: [], unreadCount: 0 } })
    })
    await page.goto(path)
    const bar = page.getByRole('region', { name: label })
    await expect(bar).toBeVisible()
    await expect.poll(() => requests.length).toBeGreaterThan(0)
    const buttons = bar.locator('button[aria-pressed]')
    const labels = await buttons.allTextContents()
    await expect(bar.locator('button[aria-pressed="true"]')).toHaveCount(1)
    // Cross from a workflow to every overview/category, then back to workflows.
    const count = await buttons.count()
    for (const index of [count - 1, ...Array.from({ length: count }, (_, i) => i), 0]) {
      const button = buttons.nth(index)
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      await expect(bar.locator('button[aria-pressed="true"]')).toHaveCount(1)
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      await expect(bar.locator('button[aria-pressed="true"]')).toHaveCount(1)
      await expect(buttons).toHaveText(labels)
    }
    for (const url of requests) {
      if (path === '/production-orders' && url.searchParams.get('category')) expect(url.searchParams.get('view')).toBe('all')
      if (path === '/production-orders' && url.searchParams.get('view') && url.searchParams.get('view') !== 'all') expect(url.searchParams.get('category')).toBeNull()
      if (path === '/labor-fee' && url.searchParams.get('category')) expect(url.searchParams.get('status') ?? '').toBe('')
    }
    await page.screenshot({ path: test.info().outputPath('single-filter.png'), fullPage: true })
  })
}
