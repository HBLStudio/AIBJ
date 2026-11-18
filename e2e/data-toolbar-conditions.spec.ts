import { expect, test } from '@playwright/test'
import { mockUiWorkspaces } from './ui-workspace-fixtures'
import { emptyDataWorkspaceViewState } from '../web/src/dataWorkspaceViewStore'
import { openWorkspaceFieldFilter, openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

test('data management keeps filter, sort and grouping summaries bounded and independently removable', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  await mockUiWorkspaces(page, '/unused')
  await page.route('**/api/data/tables', route => route.fulfill({ json: { tables: [{ category: '珍珠费表', idField: '珍珠费ID', total: 1, pending: 0, permissions: { canRead: true, canEdit: true, canManage: false } }] } }))
  await page.route('**/api/data/tables/*/views', route => route.fulfill({ json: { views: [{ id: 'view-1', name: '表格', kind: 'table', revision: 1, isDefault: true, state: emptyDataWorkspaceViewState() }] } }))
  const reads: URL[] = []
  await page.route('**/api/data/tables/*/records?*', route => {
    reads.push(new URL(route.request().url()))
    return route.fulfill({ json: {
      category: '珍珠费表', idField: '珍珠费ID', columns: ['珍珠费ID', '商品名', '整条单价'],
      filterFields: [{ label: '商品名', type: 'select', options: ['测试珍珠'] }, { label: '整条单价', type: 'number', options: [] }],
      records: [{ id: 'data-row-1', category: '珍珠费表', businessId: 'P-1', feishuRecordId: null, sourceVersion: 1, syncStatus: 'synced', values: { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 整条单价: '10' }, images: [] }],
      total: 1, page: 1, pageSize: 200, hasMore: false,
    } })
  })
  await page.goto('/data')
  const conditions = page.getByRole('group', { name: '已应用筛选和排序', exact: true })
  await expect(conditions).toContainText('暂无筛选或排序')
  await expect(page.getByRole('button', { name: '筛选商品名', exact: true })).toHaveCount(0)
  const empty = (await conditions.boundingBox())!
  const head = page.locator('thead').first()
  const baseline = (await head.boundingBox())!.y
  const searchBox = (await page.getByRole('textbox', { name: '搜索', exact: true }).boundingBox())!
  expect(empty.x + empty.width).toBeLessThan(searchBox.x)
  await page.getByRole('button', { name: '分组', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分组字段' }).getByRole('button', { name: '商品名', exact: true }).click()
  await expect(conditions).toContainText('分组：商品名')
  const filter = await openWorkspaceFieldFilter(page, '商品名')
  await filter.row.getByRole('checkbox', { name: '测试珍珠', exact: true }).check()
  await filter.row.getByRole('button', { name: '应用', exact: true }).click()
  await filter.panel.getByRole('button', { name: '应用', exact: true }).last().click()
  const sort = await openWorkspaceFilterSortPanel(page)
  await sort.getByLabel('排序字段').selectOption({ label: '整条单价' })
  await sort.getByRole('button', { name: '降序', exact: true }).click()
  await sort.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect(conditions.getByRole('button', { name: '查看全部3项条件' })).toBeVisible()
  expect((await conditions.boundingBox())!.width).toBe(empty.width)
  expect((await conditions.boundingBox())!.height).toBe(empty.height)
  expect((await conditions.locator('[data-condition-summary]').first().boundingBox())!.width).toBeGreaterThan(80)
  expect((await head.boundingBox())!.y).toBe(baseline)
  await page.screenshot({ path: info.outputPath('data-conditions.png') })
  await conditions.getByRole('button', { name: '查看全部3项条件' }).click()
  const panel = page.getByRole('dialog', { name: '筛选和排序条件', exact: true })
  await expect(panel).toContainText('商品名：测试珍珠')
  await expect(panel).toContainText('整条单价：降序')
  await expect(panel).toContainText('分组：商品名')
  const bounds = (await panel.boundingBox())!
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await panel.getByRole('button', { name: '清除商品名分组', exact: true }).click()
  await expect.poll(() => reads.at(-1)?.searchParams.has('groupField')).toBe(false)
  await expect(panel).toContainText('整条单价：降序')
  await panel.getByRole('button', { name: '清除全部', exact: true }).click()
  await expect(conditions).toContainText('暂无筛选或排序')
  await expect.poll(() => reads.at(-1)?.searchParams.has('columnFilters')).toBe(false)
})
