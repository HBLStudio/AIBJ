import { expect, test, type Page } from '@playwright/test'

async function mockContracts(page: Page, role: 'purchaser' | 'super_admin', empty = false) {
  const requests: URL[] = []
  const records = (empty ? [] : ['assigned', 'unassigned']).map((id) => ({
    id, feishuRecordId: id, sku: `SKU-${id}`, quantity: '1', material: 'S925', style: '戒指',
    productionRequirements: `生产要求-${id}`, image: null, supplierName: '测试供应商',
    laborType: '原始工费', laborStatus: '审核通过', contractStatus: '未下发', quoter: null,
    purchaser: id === 'assigned' ? { unionId: 'test-buyer', name: '测试采购员' } : null,
    finalPrice: 10, finalPlateFee: 0, ownerConfirmedAt: null, exportedAt: null,
    syncStatus: 'synced', updatedAt: '2026-10-23T01:00:00.000Z',
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'test-buyer', name: '测试用户', enName: null, email: null, avatarUrl: null,
      roles: [{ code: role, name: role === 'super_admin' ? '超级管理员' : '采购员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') {
      requests.push(url)
      const visible = records.filter((record) => role === 'super_admin' || record.purchaser)
      const selected = visible.filter((record) => url.searchParams.get('category') !== 'unassigned-purchaser' || !record.purchaser)
      if (url.searchParams.get('idsOnly')) return route.fulfill({ json: { ids: selected.map(({ id }) => id), total: selected.length } })
      return route.fulfill({ json: {
        records: selected, total: selected.length, page: Number(url.searchParams.get('page') || 1), pageSize: 10,
        summary: { total: visible.length, byStatus: { 未下发: visible.length }, byCategory: { changed: 0, unassignedPurchaser: empty ? 0 : 1 } },
        columnFilterFields: [],
      } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return requests
}

test('admin can open unassigned purchaser category, clear workflow and restore after refresh', async ({ page }) => {
  const requests = await mockContracts(page, 'super_admin')
  await page.goto('/supplier-contracts?status=已下发&page=2')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  const unassigned = bar.getByRole('button', { name: /^未分配采购员 1$/ })
  await expect(unassigned).toBeEnabled()
  await page.getByRole('checkbox', { name: '选择合同记录 assigned', exact: true }).check()
  await unassigned.click()
  await expect(unassigned).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requests.at(-1)?.searchParams.get('category')).toBe('unassigned-purchaser')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')
  expect(requests.at(-1)?.searchParams.get('status')).toBeNull()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 unassigned', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 assigned', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '取消选择', exact: true })).toHaveCount(0)
  await page.reload()
  await expect(unassigned).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 unassigned', exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('admin-unassigned-purchaser.png'), fullPage: true })
})

test('purchaser sees unassigned count only and cannot restore a protected category URL', async ({ page }) => {
  const requests = await mockContracts(page, 'purchaser')
  await page.goto('/supplier-contracts?category=unassigned-purchaser')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  const unassigned = bar.getByRole('button', { name: /^未分配采购员 1$/ })
  await expect(unassigned).toBeVisible()
  await expect(unassigned).toBeDisabled()
  await expect(unassigned).toHaveAttribute('title', '仅管理员可查看列表，采购员仅显示计数')
  await expect(bar.getByRole('button', { name: /^全部合同 1$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 assigned', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 unassigned', exact: true })).toHaveCount(0)
  expect(requests.every((url) => !url.searchParams.has('category'))).toBe(true)
  await page.screenshot({ path: test.info().outputPath('purchaser-unassigned-count.png'), fullPage: true })
})

test('empty unassigned category keeps a zero count and no records', async ({ page }) => {
  await mockContracts(page, 'super_admin', true)
  await page.goto('/supplier-contracts?category=unassigned-purchaser')
  await expect(page.getByRole('button', { name: /^未分配采购员 0$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: /^选择合同记录 / })).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
