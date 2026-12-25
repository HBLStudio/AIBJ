import { expect, test, type Page } from '@playwright/test'
import { allGridColumns, allGridAttachmentColumns } from '../web/src/productionOrderGridModel'
import { productionFields } from '../web/src/productionWorkspaceTypes'
import { productionPublicColumnsKey } from '../web/src/productionPublicColumns'
import { productionListRestrictedFields } from '../shared/production-list-fields'
import { cell as productionCell, fixture } from './production-table-fixture'

test('production timeliness columns can be shown in the list and preserve zeros and blanks', async ({ page }) => {
  test.setTimeout(60_000)
  const f = await fixture(page, 'sales', false, false, ['sku', 'pushedAt'])
  Object.assign(f.records[0], { timeliness: {
    supplierConfirmedAt: '2026-12-25T01:00:00Z', cadConfirmedAt: '2026-12-25T00:00:00Z',
    procurementOrderedAt: '2026-12-26T00:00:00Z', samplePhotosSubmittedAt: null,
    supplierConfirmationDays: 0, cadDrawingDays: 0, laborConfirmationDays: 1,
    supplierProductionDays: null, fullProcessDays: null,
  } })
  await page.reload()
  const fields = page.getByRole('button', { name: '字段配置', exact: true })
  await fields.click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  const search = dialog.getByRole('textbox', { name: '搜索字段' })
  const expected = [
    ['supplierConfirmedAt', '跟单确认供应商时间', '2026-12-25 09:00:00'],
    ['cadConfirmedAt', '业务确认CAD时间', '2026-12-25 08:00:00'],
    ['procurementOrderedAt', '采购下单时间', '2026-12-26 08:00:00'],
    ['samplePhotosSubmittedAt', '跟单提交产品影像', ''],
    ['supplierConfirmationDays', '业务指派-确认供应商（天）', '0'],
    ['cadDrawingDays', 'CAD出图时效（天）', '0'],
    ['laborConfirmationDays', '确认工费时效（天）', '1'],
    ['supplierProductionDays', '供应商生产时间（天）', ''],
    ['fullProcessDays', '全流程时效（天）', ''],
  ]
  for (const [id, label] of expected) {
    await expect(productionCell(page, id)).toHaveCount(0)
    await search.fill(label)
    await dialog.getByRole('button', { name: '显示' + label, exact: true }).click()
  }
  await fields.click()
  for (const [id, label, value] of expected) {
    const header = page.locator('thead').getByRole('columnheader').filter({ hasText: label })
    await expect(header).toHaveAttribute('data-workspace-column', id)
    await expect(productionCell(page, id)).toHaveText(value)
  }
  await expect.poll(() => f.publicColumns()?.visible).toEqual(expect.arrayContaining(expected.map(([id]) => id)))
  await page.evaluate(() => localStorage.removeItem('aibj.production-public-columns.v1.sales'))
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(6)
  for (const [id, , value] of expected) await expect(productionCell(page, id)).toHaveText(value)
  await expect(productionCell(page, 'pushedAt')).toBeVisible()
})

async function mockWorkspace(page: Page, sales = false) {
  const requests: URL[] = []
  let columns: Record<string, unknown> | null = null
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/production-workspace/public-columns', (route) => {
    if (route.request().method() === 'PUT') columns = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({ json: { columns } })
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'on_list_fields', name: '字段验证用户', roles: [{ code: sales ? 'sales' : 'super_admin', name: sales ? '业务员' : '超级管理员' }],
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/mock-files/*.png', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jryIAAAAASUVORK5CYII=', 'base64') }))
  await page.route('**/mock-files/drawing.dxf', (route) => route.fulfill({ contentType: 'application/dxf', body: '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n' }))
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => {
    requests.push(new URL(route.request().url()))
    const file = (name: string) => [{ url: '/mock-files/' + name, name, fileToken: '' }]
    return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: 2,
      permissions: { createManual: false, editSalesFields: false, editFollowerFields: false, canSeeSupplier: !sales, actions: [] },
      summary: { all: 2, cad_submit: 0, cad: 0, supplier: 2, sample: 0, follow: 0, done: 0, void: 0 },
      records: [true, false].map((populated, index) => ({
        id: 'fields-order-' + index, feishuRecordId: null, sku: 'FIELDS-' + index, image: null,
        productionRequirements: '完整字段验证', businessRequirements: '业务生产要求', followerRequirements: populated ? '跟单生产要求' : '',
        createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货',
        status: '待确认供应商', cadResult: null, sampleResult: null, shipped: null, voided: false, complete: false,
        handler: null, salesperson: null, createdAt: '2026-10-26T00:00:00Z',
        ...(populated ? { style: '戒指', material: 'S925', urgency: '紧急', orderQuantity: '0', expectedQuantity: '200', needsCadConfirmation: false, needsMold: true,
          customerVersionFee: '0', quoteDetails: '报价说明', remark: '普通备注', gramWeight: '1.2', castingWeight: '2.3',
          customerLogos: file('logo.png'), packagingImages: file('pack.png'), cadImages: file('cad.png'), dxfFiles: file('drawing.dxf'),
          ...(!sales ? { supplier: '供应商甲', supplierUnitPrice: '0', confirmedLaborFee: '6.5', supplierNote: '内部供应商备注', importedTotal: '原表参考' } : {}),
        } : {}),
      })),
    } })
  })
  return requests
}

function header(page: Page, label: string) {
  return page.locator('.production-workspace-table thead th[data-workspace-column]').filter({ hasText: label })
}

test('business remark field uses its new label and keeps the existing remark value', async ({ page }, testInfo) => {
  await mockWorkspace(page, true)
  await page.goto('/production-orders')
  await expect(header(page, '业务备注')).toHaveCount(1)
  await expect(header(page, '备注')).toHaveCount(0)
  const remark = await cell(page, '业务备注')
  await expect(remark).toContainText('普通备注')
  await remark.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('business-remark.png') })
})

test('users can choose, persist and reset frozen production columns', async ({ page }) => {
  await mockWorkspace(page)
  await page.goto('/production-orders')
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(2, { timeout: 20000 })
  const sku = page.locator('.production-workspace-table thead th[data-workspace-column="sku"]')
  const requirements = page.locator('.production-workspace-table thead th[data-workspace-column="productionRequirements"]')
  expect(await sku.evaluate((element) => element.style.left)).not.toBe('')

  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  await dialog.getByRole('button', { name: '取消冻结SKU列', exact: true }).click()
  await expect.poll(() => sku.evaluate((element) => element.style.left)).toBe('')
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('业务生产要求')
  await dialog.getByRole('button', { name: '冻结业务生产要求列', exact: true }).click()
  await expect.poll(() => requirements.evaluate((element) => Number.parseFloat(element.style.left) || 0)).toBeGreaterThan(0)
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('SKU')
  await dialog.getByRole('button', { name: '冻结SKU列', exact: true }).click()
  await expect.poll(() => sku.evaluate((element) => Number.parseFloat(element.style.left) || 0)).toBeGreaterThan(0)
  await expect(page.locator('.production-workspace-table')).toHaveAttribute('data-production-custom-frozen', 'true')
  await expect.poll(() => page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key) || '{}') as { columns?: { frozen?: string[] } }
    return [...(value.columns?.frozen ?? [])].sort()
  }, productionPublicColumnsKey('on_list_fields'))).toEqual(['image', 'productionRequirements', 'sku'])

  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(2, { timeout: 20000 })
  await expect.poll(() => requirements.evaluate((element) => Number.parseFloat(element.style.left) || 0)).toBeGreaterThan(0)
  await expect.poll(() => sku.evaluate((element) => Number.parseFloat(element.style.left) || 0)).toBeGreaterThan(0)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const reopened = page.getByRole('dialog', { name: '字段配置', exact: true })
  await reopened.getByRole('textbox', { name: '搜索字段' }).fill('业务生产要求')
  await expect(reopened.getByRole('button', { name: '取消冻结业务生产要求列', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await reopened.getByRole('button', { name: '恢复默认', exact: true }).click()
  await expect.poll(() => sku.evaluate((element) => Number.parseFloat(element.style.left) || 0)).toBeGreaterThan(0)
  await expect.poll(() => requirements.evaluate((element) => element.style.left)).toBe('')
  await expect.poll(() => page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key) || '{}') as { columns?: { frozen?: string[] } }
    return [...(value.columns?.frozen ?? [])].sort()
  }, productionPublicColumnsKey('on_list_fields'))).toEqual(['image', 'sku'])
})

async function cell(page: Page, label: string, row = 0) {
  const index = await header(page, label).evaluate((element) => Array.from(element.parentElement!.children).indexOf(element))
  return page.locator('tbody tr').nth(row).locator('td').nth(index)
}

test('CAD result column stays removed after stale preferences, reset and reload', async ({ page }, info) => {
  const requests = await mockWorkspace(page)
  const writes: string[] = []
  page.on('request', (request) => { if (!['GET', 'HEAD'].includes(request.method()) && new URL(request.url()).pathname !== '/api/production-workspace/public-columns') writes.push(request.url()) })
  await page.addInitScript(() => localStorage.setItem('aibj.production-table-columns.v2', JSON.stringify({ order: ['cadResult', 'sampleResult', 'cadImages', 'needsCadConfirmation'], hidden: [] })))
  const params = new URLSearchParams({ columnFilters: JSON.stringify([{ field: 'cadResult', values: ['可生产'] }, { field: 'sampleResult', values: ['重新做'] }]), sortField: 'cadResult', sortDirection: 'asc' })
  await page.goto('/production-orders?' + params)
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20000 })
  await expect(header(page, 'CAD')).toHaveCount(0)
  await expect(page.locator('[data-production-field="cadResult"]')).toHaveCount(0)
  for (const label of ['样品', 'CAD图', '需要确认CAD图']) await expect(header(page, label)).toHaveCount(1)
  for (const url of requests) {
    expect(url.searchParams.get('sortField')).not.toBe('cadResult')
    expect(JSON.parse(url.searchParams.get('columnFilters') || '[]')).toEqual([{ field: 'sampleResult', values: ['重新做'] }])
  }
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('CAD')
  await expect(dialog.getByText('CAD', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '隐藏CAD图', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '恢复默认', exact: true }).click()
  await expect(header(page, 'CAD')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20000 })
  await expect(header(page, 'CAD')).toHaveCount(0)
  await expect(header(page, '样品')).toHaveCount(1)
  expect(writes).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('cad-result-column-removed.png') })
})

test('all creation fields show by default, including old hidden preferences, zero, false and empty history', async ({ page }, testInfo) => {
  await mockWorkspace(page)
  await page.addInitScript(() => localStorage.setItem('aibj.production-table-columns.v1', JSON.stringify({ order: ['sku', 'createdAt'], hidden: ['salesperson', 'orderQuantity', 'remark'] })))
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20000 })
  for (const { key } of allGridColumns.filter(({ key }) => key !== 'confirmedLaborFee')) await expect(header(page, productionFields.find((field) => field.id === (key === 'handlerId' ? 'handler' : key))!.label)).toHaveCount(1)
  for (const label of ['业务生产要求', '跟单生产要求']) await expect(header(page, label)).toHaveCount(1)
  for (const { slot } of allGridAttachmentColumns) await expect(header(page, productionFields.find((field) => field.id === (slot === 'productImages' ? 'image' : slot))!.label)).toHaveCount(1)
  await expect(await cell(page, '下单数量')).toHaveText('0')
  await expect(await cell(page, '客户版费')).toHaveText('0')
  await expect(await cell(page, '需要确认CAD图')).toHaveText('否')
  for (const label of ['下单数量', '紧急程度', '需要确认版种']) await expect(await cell(page, label, 1)).toHaveText('—')
  for (const label of ['供应商备注', '包装图']) {
    const target = await cell(page, label, 1)
    await expect(target).toHaveText('—')
    await expect(target.getByRole('button', { name: /^编辑 / })).toHaveCount(0)
    if (label === '供应商备注') {
      await target.click()
      await target.press('F2')
      const viewer = target.getByRole('textbox')
      await expect(viewer).toHaveValue('')
      await expect(viewer).toHaveAttribute('readonly', '')
      await viewer.press('Escape')
    }
  }
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('款式')
  const orderBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.on_list_fields')!).columns.order as string[])
  const handle = dialog.getByRole('button', { name: '调整款式顺序；可用上下箭头移动', exact: true })
  await handle.focus()
  await handle.press('ArrowUp')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.on_list_fields')!).columns.order.indexOf('style'))).toBe(orderBefore.indexOf('style') - 1)
  await dialog.getByRole('button', { name: '隐藏款式', exact: true }).click()
  await expect(header(page, '款式')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.on_list_fields')!).columns.visible)).not.toContain('style')
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20000 })
  await expect(header(page, '款式')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.on_list_fields')!).columns.order.indexOf('style'))).toBe(orderBefore.indexOf('style') - 1)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await page.getByRole('dialog', { name: '字段配置', exact: true }).getByRole('button', { name: '恢复默认' }).click()
  await expect(header(page, '款式')).toHaveCount(1)
  await page.screenshot({ path: testInfo.outputPath('all-fields-default.png') })
})

test('attachment previews and DXF download do not navigate into the production detail', async ({ page }, testInfo) => {
  await mockWorkspace(page)
  await page.goto('/production-orders')
  const preview = page.getByRole('button', { name: '放大查看 logo.png', exact: true })
  await preview.click()
  await expect(page.getByRole('dialog', { name: '图片预览', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/production-orders$/)
  await page.screenshot({ path: testInfo.outputPath('attachment-preview.png') })
  await page.keyboard.press('Escape')
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: '下载 drawing.dxf', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('drawing.dxf')
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('sales cannot expose restricted fields through configuration, stale sorting or filters', async ({ page }) => {
  const requests = await mockWorkspace(page, true)
  const params = new URLSearchParams({ sortField: 'supplierUnitPrice', sortDirection: 'asc', columnFilters: JSON.stringify([{ field: 'supplierNote', values: ['内部'] }]) })
  await page.goto('/production-orders?' + params)
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20000 })
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  for (const field of productionFields.filter(({ id }) => productionListRestrictedFields.has(id))) {
    await expect(header(page, field.label)).toHaveCount(0)
    await dialog.getByRole('textbox', { name: '搜索字段' }).fill(field.label)
    await expect(dialog.getByRole('button', { name: '隐藏' + field.label, exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '显示' + field.label, exact: true })).toHaveCount(0)
  }
  for (const url of requests) {
    expect(url.searchParams.get('sortField')).not.toBe('supplierUnitPrice')
    expect(url.searchParams.get('columnFilters') ?? '').not.toContain('supplierNote')
  }
  await expect(page.getByRole('alert')).toHaveCount(0)
})
