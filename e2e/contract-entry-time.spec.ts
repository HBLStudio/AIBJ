import { expect, test } from '@playwright/test'

test('contract entry time displays for approved, skipped and reentered records', async ({ page }) => {
  const listUrls: URL[] = []
  const writes: string[] = []
  const records = [
    { id: 'approved', sku: '正常审核', ownerConfirmedAt: '2026-10-27T03:00:00.000Z' },
    { id: 'skipped', sku: '跳过工费', ownerConfirmedAt: '2026-10-27T03:50:58.180Z' },
    { id: 'reentered', sku: '重新进入', ownerConfirmedAt: '2026-10-28T01:32:51.025Z' },
  ].map((record) => ({
    ...record, feishuRecordId: null, quantity: '1', material: '18K', style: '项链',
    productionRequirements: '时间口径验证', image: null, supplierName: '测试供应商',
    laborType: '原始工费', laborStatus: '审核通过', contractStatus: '已下发',
    quoter: null, purchaser: null, finalPrice: 10, finalPlateFee: 0,
    exportedAt: '2026-10-28T06:01:42.809Z', syncStatus: 'synced', updatedAt: '2026-10-28T06:01:42.809Z',
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET') writes.push(url.pathname)
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'test-entry-buyer', name: '测试采购员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'purchaser', name: '采购员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') {
      listUrls.push(url)
      return route.fulfill({ json: { records, total: records.length, page: 1, pageSize: 10,
        summary: { total: records.length, byStatus: { 已下发: records.length }, byCategory: { changed: 0 } }, columnFilterFields: [],
      } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  await page.goto('/supplier-contracts')
  await expect(page.getByText('跳过工费', { exact: true })).toBeVisible()
  const header = page.locator('th[data-workspace-column="ownerConfirmedAt"]')
  await header.scrollIntoViewIfNeeded()
  await expect(header).toBeVisible()
  await expect(header).toContainText('工费通过时间')
  await expect(page.locator('th[data-workspace-column="exportedAt"]')).toContainText('合同下发时间')
  await expect(page.getByText('2026-10-27 11:00:00', { exact: true })).toBeVisible()
  await expect(page.getByText('2026-10-27 11:50:58', { exact: true })).toBeVisible()
  await expect(page.getByText('2026-10-28 09:32:51', { exact: true })).toBeVisible()
  await expect(page.getByText('2026-10-28 14:01:42', { exact: true })).toHaveCount(3)
  await expect(page.getByRole('columnheader', { name: /工费审核通过时间|老板已确认时间/ })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('contract-entry-time.png'), fullPage: true })
  await page.getByRole('button', { name: '排序', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '设置排序条件' })
  await panel.getByRole('button', { name: '添加排序' }).click()
  for (const [label, field] of [['工费通过时间', 'ownerConfirmedAt'], ['合同下发时间', 'exportedAt']] as const) {
    await panel.getByRole('button', { name: '第1级排序字段' }).click()
    await page.getByRole('listbox', { name: '第1级排序字段' }).getByRole('option', { name: label, exact: true }).click()
    await panel.getByRole('button', { name: '升序', exact: true }).click()
    await expect.poll(() => listUrls.at(-1)?.searchParams.get('sortField')).toBe(field)
    await expect.poll(() => listUrls.at(-1)?.searchParams.get('sortDirection')).toBe('asc')
  }
  expect(writes.filter((path) => path.startsWith('/api/supplier-contracts'))).toEqual([])
})
