import { expect, test } from '@playwright/test'

test('报价筛选候选使用业务名称并折叠重复材质款式字段', async ({ page }, testInfo) => {
  const requests: URL[] = []
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/quotes') requests.push(url)
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'quote-filter-label-test', name: '筛选字段验收', roles: [{ code: 'super_admin', name: '超级管理员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (url.pathname === '/api/quotes') return route.fulfill({ json: {
      quotes: [], total: 0, page: 1, pageSize: 10,
      summary: { all: 0, recognizing: 0, sent: 0, legacyImport: 0, productionOrdered: 0, design: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 },
      columnFilterFields: [
        { field: 'image', type: 'image', options: [] },
        { field: 'style', type: 'select', options: ['耳环'] },
        { field: 'material', type: 'select', options: ['S925'] },
        { field: 'materialStyle', type: 'dualSelect', options: ['S925'] },
        { field: 'amount', type: 'text', options: [] },
        { field: 'recognitionStatus', type: 'select', options: ['识别中', '识别成功'] },
        { field: 'unmappedInternalField', type: 'text', options: [] },
      ],
    } })
    return route.fulfill({ json: { users: [], suppliers: [], notifications: [], unreadCount: 0, records: [], views: [] } })
  })

  await page.goto('/quotes')
  await expect(page.locator('[data-workspace-filter-interaction-mode]')).toBeVisible()
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  await panel.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
  const filterFields = page.getByRole('listbox', { name: '第1条筛选字段', exact: true })
  await page.screenshot({ path: testInfo.outputPath('quote-filter-fields.png') })
  await expect(filterFields.getByRole('option', { name: '材质·款式', exact: true })).toBeVisible()
  await expect(filterFields.getByRole('option', { name: '报价金额', exact: true })).toBeVisible()
  await expect(filterFields.getByRole('option', { name: '识别状态', exact: true })).toBeVisible()
  for (const duplicate of ['材质', '款式']) await expect(filterFields.getByRole('option', { name: duplicate, exact: true })).toHaveCount(0)
  for (const internalName of ['material', 'style', 'amount', 'recognitionStatus']) {
    await expect(filterFields.getByRole('option', { name: internalName, exact: true })).toHaveCount(0)
  }
  await expect(filterFields.getByRole('option', { name: 'unmappedInternalField', exact: true })).toHaveCount(0)

  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByRole('button', { name: '排序', exact: true }).click()
  const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
  await sortPanel.getByRole('button', { name: '添加排序', exact: true }).click()
  await sortPanel.getByRole('button', { name: '第1级排序字段', exact: true }).click()
  const sortFields = page.getByRole('listbox', { name: '第1级排序字段', exact: true })
  await expect(sortFields.getByRole('option', { name: '报价金额', exact: true })).toBeVisible()
  await expect(sortFields.getByRole('option', { name: '识别状态', exact: true })).toBeVisible()
  for (const duplicate of ['材质', '款式']) await expect(sortFields.getByRole('option', { name: duplicate, exact: true })).toHaveCount(0)

  const legacyFilters = [{ field: 'material', values: ['S925'] }, { field: 'style', values: ['耳环'] }]
  const legacySorts = [{ field: 'material', direction: 'asc' }, { field: 'style', direction: 'desc' }]
  const query = new URLSearchParams({ columnFilters: JSON.stringify(legacyFilters), sortRules: JSON.stringify(legacySorts) })
  await page.goto(`/quotes?${query}`)
  await page.getByRole('button', { name: /^筛选\s*2$/ }).click()
  await expect(panel.getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText('材质')
  await expect(panel.getByRole('button', { name: '第2条筛选字段', exact: true })).toHaveText('款式')
  await panel.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
  for (const duplicate of ['材质', '款式']) await expect(filterFields.getByRole('option', { name: duplicate, exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  await expect(panel.getByRole('button', { name: '第3条筛选字段', exact: true })).not.toHaveText(/^(材质|款式)$/)
  await panel.getByRole('button', { name: '候选值', exact: true }).first().click()
  await page.getByRole('listbox', { name: '候选值', exact: true }).getByRole('option', { name: 'S925', exact: true }).click()
  await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') || '[]')).toEqual([legacyFilters[1]])
  await page.getByRole('button', { name: /^排序\s*2$/ }).click()
  await expect(sortPanel.getByRole('button', { name: '第1级排序字段', exact: true })).toHaveText('材质')
  await expect(sortPanel.getByRole('button', { name: '第2级排序字段', exact: true })).toHaveText('款式')
  await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('sortRules') || '[]')).toEqual(legacySorts)
})
