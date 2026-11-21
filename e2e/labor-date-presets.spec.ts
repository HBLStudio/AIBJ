import { expect, test } from '@playwright/test'
import { workspaceDateKey } from '../web/src/workspaceDatePresets'

test('工费审核创建时间快捷日期进入列表查询', async ({ page }, testInfo) => {
  const listRequests: URL[] = []
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'labor-date-filter-test', name: '日期筛选验收', roles: [{ code: 'super_admin', name: '超级管理员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (url.pathname === '/api/labor-fee-confirmations' && route.request().method() === 'GET') {
      listRequests.push(url)
      return route.fulfill({ json: {
        records: [{
          id: 'labor-date-filter-record', productionQuoteId: 'production-date-filter-record', feishuRecordId: 'record-date-filter',
          sku: 'DATE-FILTER-TEST', quantity: '10', material: 'S925', style: '戒指', supplierName: '测试供应商',
          laborType: '原始工费', laborStatus: '报价处理', quoter: null, purchaser: null,
          finalAmount: 0, purchaseCost: 10, plateFee: 0, finalPlateFee: null, syncStatus: 'synced',
          createdAt: '2026-11-01T01:02:03Z', updatedAt: '2026-11-02T01:02:03Z',
        }],
        total: 1, summary: { total: 1, byStatus: { 报价处理: 1 } },
      } })
    }
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('DATE-FILTER-TEST')).toBeVisible()
  await expect.poll(() => listRequests.length).toBeGreaterThan(0)
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  await panel.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
  const fields = page.getByRole('listbox', { name: '第1条筛选字段', exact: true })
  await fields.getByRole('textbox', { name: '搜索字段' }).fill('创建时间')
  await fields.getByRole('option', { name: '创建时间', exact: true }).click()
  await page.getByRole('button', { name: '快捷日期', exact: true }).click()
  await page.getByRole('listbox', { name: '快捷日期', exact: true }).getByRole('option', { name: '今天', exact: true }).click()

  const today = workspaceDateKey(new Date())
  await expect.poll(() => listRequests.some((url) => {
    const filters = JSON.parse(url.searchParams.get('columnFilters') || '[]') as Array<{ field: string; values: string[]; operator: string }>
    return filters.some((filter) => filter.field === 'createdAt' && filter.operator === 'equals' && filter.values[0] === today)
  })).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('labor-created-date-filter.png') })
})
