import { expect, test, type Page } from '@playwright/test'

async function mockContracts(page: Page) {
  const requests: URL[] = []
  let failCategory = false
  const records = [
    { id: 'pending', contractStatus: '已变更', changed: true },
    { id: 'reissued', contractStatus: '已下发', changed: true },
    { id: 'withdrawn', contractStatus: '已撤回', changed: true },
    { id: 'unchanged', contractStatus: '已下发', changed: false },
  ].map((record) => ({
    ...record, feishuRecordId: record.id, sku: `SKU-${record.id}`, quantity: '1',
    material: 'S925', style: '戒指', productionRequirements: `生产要求-${record.id}`,
    image: null, supplierName: '测试供应商', laborType: '原始工费', laborStatus: '审核通过',
    quoter: null, purchaser: null, finalPrice: 10, finalPlateFee: 0,
    ownerConfirmedAt: null, exportedAt: null, syncStatus: 'synced', updatedAt: '2026-10-23T01:00:00.000Z',
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'test-contract-buyer', name: '测试采购员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'purchaser', name: '采购员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') {
      requests.push(url)
      if (failCategory && url.searchParams.get('category') === 'changed') {
        return route.fulfill({ status: 503, json: { error: 'contract_list_unavailable' } })
      }
      const selected = records.filter((record) =>
        (url.searchParams.get('category') !== 'changed' || record.changed)
        && (!url.searchParams.get('status') || record.contractStatus === url.searchParams.get('status')),
      )
      return route.fulfill({ json: {
        records: selected, total: selected.length, page: Number(url.searchParams.get('page') || 1), pageSize: 10,
        summary: { total: 4, byStatus: { 已变更: 1, 已下发: 2, 已撤回: 1 }, byCategory: { changed: 3 } },
        columnFilterFields: [],
      } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return { requests, failNextCategory: () => { failCategory = true }, recover: () => { failCategory = false } }
}

test('contract change category keeps reissued and withdrawn records and survives refresh', async ({ page }) => {
  const { requests } = await mockContracts(page)
  await page.goto('/supplier-contracts?status=已下发&page=2')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  const changed = bar.getByRole('button', { name: /^变更 3$/ })
  const pending = bar.getByRole('button', { name: /^已变更未下发 1$/ })
  await expect(changed).toBeVisible()
  await expect(pending).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('2')
  const existingSelection = page.getByRole('checkbox', { name: '选择合同记录 unchanged', exact: true })
  await existingSelection.check()
  await changed.click()
  await expect(changed).toHaveAttribute('aria-pressed', 'true')
  await expect(bar.locator('button[aria-pressed="true"]')).toHaveCount(1)
  await expect.poll(() => requests.at(-1)?.searchParams.get('category')).toBe('changed')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')
  expect(requests.at(-1)?.searchParams.get('status') ?? '').toBe('')
  await expect(existingSelection).toHaveCount(0)
  await expect(page.getByRole('button', { name: '取消选择', exact: true })).toHaveCount(0)
  for (const id of ['pending', 'reissued', 'withdrawn']) {
    await expect(page.getByRole('checkbox', { name: `选择合同记录 ${id}`, exact: true })).toBeVisible()
  }
  await page.reload()
  await expect(changed).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('contract-change-category.png'), fullPage: true })
  await pending.click()
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('已变更')
  expect(requests.at(-1)?.searchParams.get('category')).toBeNull()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toHaveCount(0)
  await expect(changed).toHaveText('变更3')
  await changed.click()
  await page.getByRole('button', { name: '重置筛选', exact: true }).click()
  await expect(bar.getByRole('button', { name: /^全部合同 4$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(existingSelection).toBeVisible()
  expect(requests.at(-1)?.searchParams.get('category')).toBeNull()
})

test('contract change category reports a failed load and allows retry', async ({ page }) => {
  const mock = await mockContracts(page)
  await page.goto('/supplier-contracts')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  await expect(bar.getByRole('button', { name: /^全部合同 4$/ })).toBeVisible()
  mock.failNextCategory()
  await bar.getByRole('button', { name: /^变更 3$/ }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  mock.recover()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 unchanged', exact: true })).toHaveCount(0)
})
