import { expect, test } from '@playwright/test'

test('production role labels and split cards preserve canonical status filters', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1697 : 1280, height: 956 })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'naming-admin', name: '命名验证管理员', enName: null, email: null, avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  } } }))
  const groups = {
    assign: ['待指派跟单员'],
    follow: ['工费确认中', '待合同下单'], product_return: ['待寄回样品'],
    product_media: ['待提交样品图'], remake: ['待重新做判断'],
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
      summary: { all: 6, assign: 1, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 2, product_return: 1, product_media: 1, remake: 1, done: 0, void: 0 },
      columnFilterFields: [{ field: 'status', type: 'select', options: statuses }],
    } })
  })
  await page.goto('/production-orders')
  const stats = page.getByRole('region', { name: '生产状态筛选' })
  await expect(stats.getByRole('button')).toHaveCount(12)
  const assignCard = stats.getByRole('button', { name: /业务指派跟单/ })
  await expect(assignCard).toContainText('1')
  await assignCard.click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('assign')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.getByRole('cell', { name: '业务指派跟单', exact: true })).toBeVisible()
  await expect(page.getByLabel('生产单操作').getByRole('button', { name: '业务指派跟单', exact: true })).toBeVisible()
  await stats.getByRole('button', { name: /全部/ }).click()
  await expect(stats.getByText('流程状态', { exact: true })).toBeVisible()
  const bounds = await stats.boundingBox()
  expect(bounds!.height).toBeLessThanOrEqual(160)
  for (const button of await stats.getByRole('button').all()) {
    const box = await button.boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width)
  }
  await page.screenshot({ path: testInfo.outputPath('production-status-filters.png'), fullPage: true })
  await expect(page.getByRole('cell', { name: '跟单重做判断', exact: true })).toBeVisible()
  await expect(page.locator('[data-status="跟单重做判断"]')).toHaveClass(/text-\[#a94a36\]/)
  for (const [view, label, expected] of [
    ['follow', '工费审核/合同下单', ['待工费审核', '等待合同下单']],
    ['product_return', '跟单寄回产品', ['跟单寄回样品']],
    ['product_media', '跟单提交产品影像', ['跟单提交样品影像']],
    ['remake', '跟单重做判断', ['跟单重做判断']],
  ] as const) {
    const card = stats.getByRole('button', { name: new RegExp(label) })
    await card.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe(view)
    await expect(page.locator('tbody tr')).toHaveCount(expected.length)
    for (const status of expected) await expect(page.getByRole('cell', { name: status, exact: true })).toBeVisible()
  }
  await expect(page.getByLabel('生产单操作').getByRole('button', { name: '跟单重做判断', exact: true })).toBeVisible()
  await expect(page.getByLabel('生产单操作').getByRole('button', { name: '跟单寄回产品', exact: true })).toHaveCount(0)
  await stats.getByRole('button', { name: /全部/ }).click()
  const trigger = page.getByRole('button', { name: /筛选流程状态/ })
  await trigger.scrollIntoViewIfNeeded()
  await trigger.click()
  const menu = page.getByRole('dialog', { name: '列筛选' })
  await expect(menu.getByLabel('跟单重做判断', { exact: true })).toBeVisible()
  await menu.getByLabel('跟单重做判断', { exact: true }).check()
  await menu.getByRole('button', { name: '应用', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('columnFilters')).toContain('待重新做判断')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /状态：跟单重做判断/ })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('production-role-cards.png'), fullPage: true })
})
