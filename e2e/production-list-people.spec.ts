import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { openWorkspaceFieldFilter, openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

async function mockWorkspace(page: Page, role: string, canSeeSupplier: boolean) {
  const requests: URL[] = []
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'on_user', name: '字段验证用户', enName: null, email: null, avatarUrl: null,
    roles: [{ code: role, name: role === 'sales' ? '业务员' : role === 'order_follower' ? '跟单员' : '超级管理员' }],
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const filters = JSON.parse(url.searchParams.get('columnFilters') ?? '[]') as Array<{ field: string; values: string[] }>
    if (!canSeeSupplier && (url.searchParams.get('sortField') === 'supplier' || filters.some((item) => item.field === 'supplier'))) {
      return route.fulfill({ status: 403, json: { error: 'production_supplier_forbidden' } })
    }
    return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: 2,
      permissions: { createManual: false, editSalesFields: false, editFollowerFields: false, canSeeSupplier, actions: [] },
      summary: { all: 2, cad_submit: 0, cad: 0, supplier: 2, sample: 0, follow: 0, done: 0, void: 0 },
      records: [true, false].map((populated, index) => ({
        id: 'people-order-' + index, feishuRecordId: null, sku: 'PEOPLE-' + index, image: null,
        productionRequirements: '字段显示验证', createMethod: 'manual', createMethodLabel: '人工创建', orderType: '样品',
        status: '待确认供应商', cadResult: null, sampleResult: null, shipped: null, voided: false, complete: false,
        handler: null, salesperson: null, createdAt: '2026-10-23T00:00:00Z',
        quoter: populated ? { unionId: 'on_quoter', name: '报价甲' } : null,
        purchaser: populated ? { unionId: 'on_purchaser', name: '采购甲' } : null,
        ...(canSeeSupplier ? { supplier: populated ? '供应商甲' : null } : {}),
      })),
      columnFilterFields: [
        { field: 'quoter', type: 'select', options: ['报价甲'] },
        { field: 'purchaser', type: 'select', options: ['采购甲'] },
        ...(canSeeSupplier ? [{ field: 'supplier', type: 'select', options: ['供应商甲'] }] : []),
      ],
    } })
  })
  return requests
}

for (const role of ['super_admin', 'order_follower', 'sales']) {
  test('production list people and supplier visibility for ' + role, async ({ page }, testInfo) => {
    const canSeeSupplier = role !== 'sales'
    const requests = await mockWorkspace(page, role, canSeeSupplier)
    // Existing column settings must acquire newly added fields without a reset.
    await page.addInitScript(() => localStorage.setItem('aibj.production-table-columns.v1', JSON.stringify({ order: ['sku', 'handler', 'createdAt'], hidden: [] })))
    const params = new URLSearchParams()
    if (!canSeeSupplier) {
      params.set('columnFilters', JSON.stringify([{ field: 'supplier', values: ['旧供应商'] }]))
      params.set('sortField', 'supplier')
      params.set('sortDirection', 'asc')
    }
    await page.goto('/production-orders?' + params)
    await expect(page.locator('tbody tr')).toHaveCount(2)
    for (const label of ['报价员', '采购员']) {
      const header = page.locator('th[data-workspace-column]').filter({ hasText: label }).first()
      await header.scrollIntoViewIfNeeded()
      await expect(header).toBeVisible()
    }
    const populated = page.locator('tbody tr').first()
    await expect(populated).toContainText('报价甲')
    await expect(populated).toContainText('采购甲')
    await expect(page.locator('tbody tr').nth(1)).toContainText('未分配')
    const supplierHeader = page.locator('th[data-workspace-column="supplier"]')
    if (canSeeSupplier) {
      await supplierHeader.scrollIntoViewIfNeeded()
      await expect(supplierHeader).toBeVisible()
      await expect(populated).toContainText('供应商甲')
    } else {
      await expect(supplierHeader).toHaveCount(0)
      await expect(page.getByText('供应商甲', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)
      for (const url of requests) {
        expect(url.searchParams.get('sortField')).not.toBe('supplier')
        expect(url.searchParams.get('columnFilters') ?? '').not.toContain('supplier')
      }
    }
    await page.getByRole('button', { name: '字段配置', exact: true }).click()
    const fields = page.getByRole('dialog', { name: '字段配置', exact: true })
    for (const label of ['报价员', '采购员']) await expect(fields.getByRole('button', { name: '隐藏' + label, exact: true })).toBeVisible()
    await expect(fields.getByRole('button', { name: '隐藏供应商', exact: true })).toHaveCount(canSeeSupplier ? 1 : 0)
    await fields.getByRole('button', { name: '隐藏报价员', exact: true }).click()
    await expect(page.locator('th[data-workspace-column="quoter"]')).toHaveCount(0)
    await fields.getByRole('button', { name: '显示报价员', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.screenshot({ path: testInfo.outputPath('production-people-' + role + '.png'), fullPage: true })
  })
}

test('production list new columns filter and sort through the API', async ({ page }) => {
  const requests = await mockWorkspace(page, 'super_admin', true)
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  for (const [field, label, value] of [['quoter', '报价员', '报价甲'], ['purchaser', '采购员', '采购甲'], ['supplier', '供应商', '供应商甲']]) {
    const opened = await openWorkspaceFieldFilter(page, label)
    await opened.row.getByLabel(value!, { exact: true }).check()
    await opened.row.getByRole('button', { name: '应用', exact: true }).click()
    await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()
    await expect.poll(() => requests.at(-1)?.searchParams.get('columnFilters') ?? '').toContain(field!)
    const sortPanel = await openWorkspaceFilterSortPanel(page)
    await sortPanel.getByLabel('排序字段').selectOption({ label })
    await sortPanel.getByRole('button', { name: '升序', exact: true }).click()
    await sortPanel.getByRole('button', { name: '应用', exact: true }).last().click()
    await expect.poll(() => requests.at(-1)?.searchParams.get('sortField')).toBe(field)
    await expect.poll(() => requests.at(-1)?.searchParams.get('sortDirection')).toBe('asc')
  }
})
