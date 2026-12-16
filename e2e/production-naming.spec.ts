import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test('production role labels and pipe separators preserve canonical status filters', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1697 : 1280, height: 956 })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'naming-admin', name: '命名验证管理员', enName: null, email: null, avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  } } }))
  const groups = {
    assign: ['待指派跟单员'],
    cad_submit: ['待提交CAD'], cad: ['待确认CAD'],
    follow: ['工费确认中', '待合同下单'], close_pending: ['结单待审核'],
    mold_media: ['待提交模具影像'], mold_confirm: ['待确认模具影像'], product_media: ['待提交样品图'], remake: ['待重新做判断'],
  }
  const statuses = Object.values(groups).flat()
  const rows = statuses.map((status, index) => ({
    id: `po-naming-${index}`, feishuRecordId: null, mabangOrder: null, sku: `NAMING-${index}`, image: null,
    productionRequirements: '状态命名验证', createMethod: 'manual', createMethodLabel: '人工创建', orderType: '样品',
    status, cadResult: '可生产', sampleResult: null, shipped: null, voided: false, complete: false,
    handler: { unionId: 'naming-follower', name: '测试跟单员' }, salesperson: null, createdAt: '2026-10-21T00:00:00Z',
  }))
  const requests: URL[] = []
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const view = url.searchParams.get('view') ?? 'all'
    const allowed = groups[view as keyof typeof groups] ?? statuses
    const filters = JSON.parse(url.searchParams.get('columnFilters') ?? '[]') as Array<{ field: string; values: string[] }>
    const selected = rows.filter((row) => allowed.includes(row.status) && filters.every((filter) => filter.field !== 'status' || filter.values.includes(row.status)))
    return route.fulfill({ json: {
      view, page: 1, pageSize: 10, total: selected.length, records: selected,
      summary: { all: rows.length, mold_media: 1, mold_confirm: 1, assign: 1, cad_submit: 1, cad: 1, supplier: 0, sample: 0, follow: 2, close_pending: 1, product_media: 1, remake: 1, done: 0, void: 0 },
      columnFilterFields: [{ field: 'status', type: 'select', options: statuses }],
    } })
  })
  await page.goto('/production-orders')
  const stats = page.getByRole('region', { name: '生产状态筛选' })
  const workflowFilters = stats.getByRole('group', { name: '流程状态' })
  await expect(workflowFilters.getByRole('button')).toHaveCount(11, { timeout: 20000 })
  await expect(stats.getByRole('button', { name: '待办', exact: true })).toHaveCount(0)
  await expect(stats.getByRole('button', { name: /跟单寄回/ })).toHaveCount(0)
  const businessLabels = await workflowFilters.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.querySelector('span')?.textContent?.trim() ?? ''))
  expect(businessLabels).toEqual(['业务指派跟单', '业务确认CAD图', '业务确认产品', '业务确认版种影像', '跟单提交CAD图', '跟单确认供应商', '跟单提交版种影像', '跟单提交产品影像', '跟单确认是否重做', '核费与下发中', '结单待审核'])
  await expect(workflowFilters.locator('[role=separator][aria-orientation=vertical]')).toHaveCount(3)
  await expect(workflowFilters.getByText('业务处理', { exact: true })).toHaveCount(0)
  await expect(workflowFilters.getByText('跟单处理', { exact: true })).toHaveCount(0)
  await expect(workflowFilters.getByText('工费与合同', { exact: true })).toHaveCount(0)
  const assignCard = stats.getByRole('button', { name: /业务指派跟单/ })
  await expect(assignCard).toContainText('1')
  await assignCard.click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('assign')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('[data-production-actions]')).toHaveCount(1)
  await stats.getByRole('button', { name: /全部/ }).click()
  await expect(stats.getByText('流程状态', { exact: true })).toBeVisible()
  const bounds = await stats.boundingBox()
  expect(bounds!.height).toBeLessThanOrEqual(160)
  for (const button of await stats.getByRole('button').all()) {
    const box = await button.boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width)
  }
  await page.screenshot({ path: testInfo.outputPath('production-status-filters.png'), fullPage: true })
  for (const [view, label, expected] of [
    ['cad_submit', '跟单提交CAD图', ['跟单提交CAD图']],
    ['cad', '业务确认CAD图', ['业务确认CAD图']],
    ['follow', '核费与下发中', ['工费确认中', '待合同下单']],
    ['close_pending', '结单待审核', ['结单待审核']],
    ['mold_media', '跟单提交版种影像', ['跟单提交版种影像']],
    ['mold_confirm', '业务确认版种影像', ['业务确认版种影像']],
    ['product_media', '跟单提交产品影像', ['跟单提交产品影像']],
    ['remake', '跟单确认是否重做', ['跟单确认是否重做']],
  ] as const) {
    const card = stats.getByRole('button', { name: new RegExp(label) })
    await card.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe(view)
    await expect(page.locator('tbody tr')).toHaveCount(expected.length)
  }
  await expect(page.locator('[data-production-actions]')).toHaveCount(1)
  for (const [status, label] of [['待重新做判断', '跟单确认是否重做'], ['待确认CAD', '业务确认CAD图']]) {
    const savedFilter = [{ field: 'status', values: [status] }]
    await page.goto('/production-orders?' + new URLSearchParams({ status: 'all', columnFilters: JSON.stringify(savedFilter) }))
    await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') ?? '[]')).toEqual(savedFilter)
    await expect(page.locator('tbody tr')).toHaveCount(1)
    await expect(page.locator('tbody tr').getByRole('cell', { name: new RegExp(label) })).toBeVisible()
    await page.locator('[data-workspace-filter-trigger]').click()
    const panel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(panel.getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText('流程状态')
    await expect(panel).toContainText(label)
  }
  await page.screenshot({ path: testInfo.outputPath('production-role-cards.png'), fullPage: true })
})

test('follower status filters omit assignment and show follower statuses first', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1697 : 1280, height: 956 })
  await fixture(page, 'order_follower')
  const stats = page.getByRole('region', { name: '生产状态筛选' })
  await expect(stats.getByRole('button', { name: '待办', exact: true })).toHaveCount(0)
  const workflowFilters = stats.getByRole('group', { name: '流程状态' })
  await expect(workflowFilters.getByRole('button', { name: /业务指派跟单/ })).toHaveCount(0)
  const followerLabels = await workflowFilters.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.querySelector('span')?.textContent?.trim() ?? ''))
  expect(followerLabels).toEqual(['跟单提交CAD图', '跟单确认供应商', '跟单提交版种影像', '跟单提交产品影像', '跟单确认是否重做', '业务确认CAD图', '业务确认产品', '业务确认版种影像', '核费与下发中', '结单待审核'])
  await expect(workflowFilters.locator('[role=separator][aria-orientation=vertical]')).toHaveCount(3)
  for (const label of ['业务处理', '跟单处理', '工费与合同']) await expect(workflowFilters.getByText(label, { exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('follower-status-filters.png'), fullPage: true })
})
