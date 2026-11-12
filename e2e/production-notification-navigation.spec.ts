import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test('production notification search overrides an old list stage and category and locates the record', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'recordId'])
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toHaveValue('')
  const target = f.records[0]
  target.businessId = 'SC202611100015'
  target.status = '待确认CAD'
  const reads: URL[] = []
  await page.route('**/api/production-workspace?*', async (route) => {
    const url = new URL(route.request().url())
    reads.push(url)
    const matched = url.searchParams.get('query') === target.businessId
      && url.searchParams.get('view') === 'all' && !url.searchParams.get('category')
    await route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: matched ? 1 : 0,
      records: matched ? [target] : [], permissions: f.permissions,
      summary: { all: 1, todo: 1, cad: 1 },
    } })
  })
  await page.evaluate(() => sessionStorage.setItem('aibj.workspace-list-view.v1.production', JSON.stringify({
    status: 'done', category: 'sample', page: 5, pageSize: 10, query: 'OLD',
    filters: [{ field: 'sku', values: ['OTHER'] }], sort: null, selectedIds: ['another-order'],
  })))
  await page.goto('/production-orders?query=SC202611100015&status=all&category=&page=1')
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toHaveValue('SC202611100015')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody')).toContainText('SC202611100015')
  expect(reads.some((url) => url.searchParams.get('query') === target.businessId
    && url.searchParams.get('view') === 'all' && url.searchParams.get('page') === '1'
    && !url.searchParams.get('category') && !url.searchParams.has('columnFilters'))).toBe(true)
  expect(f.writes).toHaveLength(0)
})
