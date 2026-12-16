import { expect, test, type Page } from '@playwright/test'
import { contractColumnStorageKey } from '../web/src/contractTypes'

async function fixture(page: Page) {
  const requests: URL[] = []
  const writes: string[] = []
  let fail = false
  const records = [
    { id: 'active', sku: '正常合同', contractStatus: '已下发', voidedAt: null },
    { id: 'voided', sku: '作废合同', contractStatus: '已作废', voidedAt: '2026-11-13T01:02:03.000Z' },
    { id: 'missing', sku: '历史作废合同', contractStatus: '已作废', voidedAt: null },
  ].map((row) => ({ ...row, quantity: '1', material: 'S925', style: '戒指', productionRequirements: '',
    image: null, supplierName: '测试供应商', laborType: '原始工费', laborStatus: '审核通过',
    quoter: null, purchaser: null, finalPrice: 10, finalPlateFee: 0, feishuRecordId: null,
    ownerConfirmedAt: null, exportedAt: null, syncStatus: 'synced', updatedAt: '2026-11-13T02:00:00Z' }))
  await page.addInitScript(({ key }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ order: ['image', 'sku', 'contractStatus', 'ownerConfirmedAt', 'exportedAt', 'updatedAt'], hidden: ['materialStyle', 'productionRequirements', 'supplier', 'quoter', 'purchaser', 'laborType', 'quantity', 'finalPrice', 'finalPlateFee', 'recordId', 'syncStatus'], frozen: [] }))
  }, { key: contractColumnStorageKey })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET') writes.push(url.pathname)
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'buyer-test', name: '测试采购员', roles: [{ code: 'purchaser', name: '采购员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') {
      requests.push(url)
      if (fail && url.searchParams.get('category') === 'voided') return route.fulfill({ status: 503, json: { error: 'contract_list_unavailable' } })
      const selected = records.filter((row) => (!url.searchParams.get('status') || row.contractStatus === url.searchParams.get('status')) && (url.searchParams.get('category') !== 'voided' || row.contractStatus === '已作废'))
      if (url.searchParams.get('idsOnly')) return route.fulfill({ json: { ids: selected.map((row) => row.id), total: selected.length, nextAfterId: null } })
      return route.fulfill({ json: { records: selected, total: selected.length, page: Number(url.searchParams.get('page') || 1), pageSize: 10,
        summary: { total: 3, byStatus: { 已下发: 1, 已作废: 2 }, byCategory: { changed: 0, unassignedPurchaser: 0, voided: 2 } }, columnFilterFields: [] } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return { requests, writes, setFail: (value: boolean) => { fail = value } }
}

test('void view and status share scope; migrated time column stays readable and can be hidden persistently', async ({ page }) => {
  const f = await fixture(page)
  await page.goto('/supplier-contracts')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  const view = bar.locator('[data-workspace-primary]').getByRole('button', { name: /^已作废 2$/ })
  const status = bar.getByRole('group', { name: '流程状态' }).getByRole('button', { name: /^已作废 2$/ })
  await expect(view).toBeVisible()
  await expect(status).toBeVisible()
  await expect(page.locator('th[data-workspace-column="voidedAt"]')).toHaveCount(1)
  await view.click()
  await expect(view).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('正常合同', { exact: true })).toHaveCount(0)
  await expect(page.getByText('历史作废合同', { exact: true })).toBeVisible()
  await page.reload()
  await expect(view).toHaveAttribute('aria-pressed', 'true')
  expect(f.requests.at(-1)?.searchParams.get('category')).toBe('voided')
  const time = page.locator('[data-production-record="voided"] [data-production-field="voidedAt"]')
  await time.scrollIntoViewIfNeeded()
  await expect(time).toHaveText('2026-11-13 09:02:03')
  await expect.poll(async () => {
    await page.locator('[data-workspace-table-scroll]').evaluate(async (element) => {
      element.scrollLeft = element.scrollWidth
      await new Promise(requestAnimationFrame)
    })
    const box = await time.boundingBox()
    const actions = await page.locator('[data-production-record="voided"] [data-production-actions]').boundingBox()
    return Boolean(box && actions && box.x >= 0 && box.x + box.width <= actions.x + 1)
  }, { message: '横向滚动后作废时间完整显示在固定操作列左侧' }).toBe(true)
  await expect(time).toHaveAttribute('aria-readonly', 'true')
  await expect(page.locator('[data-production-record="missing"] [data-production-field="voidedAt"]')).toHaveText('—')
  await page.screenshot({ path: test.info().outputPath('contract-void-view.png'), fullPage: true })
  await page.getByRole('button', { name: '排序', exact: true }).click()
  const filterSort = page.getByRole('dialog', { name: '设置排序条件' })
  await filterSort.getByRole('button', { name: '添加排序' }).click()
  await filterSort.getByRole('button', { name: '第1级排序字段' }).click()
  await page.getByRole('listbox', { name: '第1级排序字段' }).getByRole('option', { name: '作废时间', exact: true }).click()
  await filterSort.getByRole('button', { name: '降序', exact: true }).click()
  await expect.poll(() => f.requests.at(-1)?.searchParams.get('sortField')).toBe('voidedAt')
  await expect.poll(() => f.requests.at(-1)?.searchParams.get('sortDirection')).toBe('desc')
  await page.keyboard.press('Escape')
  await status.click()
  await expect(status).toHaveAttribute('aria-pressed', 'true')
  expect(f.requests.at(-1)?.searchParams.get('category')).toBeNull()
  await expect.poll(() => f.requests.at(-1)?.searchParams.get('status')).toBe('已作废')
  await expect(bar.locator('button[aria-pressed="true"]')).toHaveCount(1)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const fields = page.getByRole('dialog', { name: '字段配置' })
  await fields.getByRole('textbox').fill('作废时间')
  await fields.getByRole('button', { name: '隐藏作废时间', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('th[data-workspace-column="voidedAt"]')).toHaveCount(0)
  await page.reload()
  await expect(status).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('th[data-workspace-column="voidedAt"]')).toHaveCount(0)
  expect(f.writes.filter((path) => path.startsWith('/api/supplier-contracts'))).toEqual([])
})

test('void view failure retries without changing counts or leaking active records', async ({ page }) => {
  const f = await fixture(page)
  await page.goto('/supplier-contracts')
  const view = page.locator('[data-workspace-primary]').getByRole('button', { name: /^已作废 2$/ })
  await expect(view).toBeVisible()
  f.setFail(true)
  await view.click()
  await expect(page.getByRole('alert')).toBeVisible()
  f.setFail(false)
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('正常合同', { exact: true })).toHaveCount(0)
  await expect(page.getByText('作废合同', { exact: true })).toBeVisible()
  await expect(view).toHaveAttribute('aria-pressed', 'true')
})
