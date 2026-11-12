import { expect, test } from '@playwright/test'
import { cell, collapseComments, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(90_000)

test('design synced list targets stay readonly, sources save with retry and refreshed targets follow', async ({ page }) => {
  const f = await fixture(page, 'design_dev', false, false,
    ['businessSku', 'followerSku', 'productionRequirements', 'followerRequirements', 'cadImages', 'finalConfirmationImages'])
  Object.assign(f.records[0], { designSourceSync: true, handler: { unionId: 'sales', name: '本人' },
    status: '已完成', complete: true, followerSku: f.records[0].businessSku,
    followerRequirements: f.records[0].productionRequirements })
  // Reproduce synchronized reads; transactional saves and original assets are covered by API injection.
  await page.route('**/api/production-workspace?**', async route => {
    f.records[0].followerSku = f.records[0].businessSku
    f.records[0].followerRequirements = f.records[0].productionRequirements
    await route.fallback()
  })
  await page.reload()
  await collapseComments(page)
  for (const field of ['followerSku', 'followerRequirements', 'finalConfirmationImages']) {
    const target = cell(page, field)
    await expect(target.locator('input[type=file], [data-production-edit-trigger]')).toHaveCount(0)
    await target.click({ position: { x: 3, y: 3 } })
    await page.keyboard.press('Delete')
    await target.evaluate(element => {
      const data = new DataTransfer()
      data.setData('text/plain', '不应写入')
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect(target.locator('[data-production-fill-handle]')).toHaveCount(0)
  }
  expect(f.writes).toHaveLength(0)
  const input = await edit(page, 'businessSku')
  await input.fill('DESIGN-NEW')
  await input.press('Enter')
  f.fail()
  await saveChanges(page)
  await expect(page.getByRole('alert').filter({ hasText: '保存失败，请重试。' }).first()).toBeVisible()
  await expect(cell(page, 'businessSku')).toContainText('DESIGN-NEW')
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(cell(page, 'followerSku')).toContainText('DESIGN-NEW')
  expect(f.writes).toHaveLength(2)
  expect(f.writes[1].body).toEqual({ sku: 'DESIGN-NEW' })
  await page.reload()
  await expect(cell(page, 'followerSku')).toContainText('DESIGN-NEW')
  await expect(cell(page, 'cadImages').locator('input[type=file]')).toHaveCount(1)
  await page.screenshot({ path: '.tmp/design-sync-list-' + test.info().project.name + '.png' })
})

test('mobile synced detail maintains sources and sends no readonly destination fields', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 iPhone Mobile/15E148' }))
  const detail = {
    id: 'design-sync', designSourceSync: true, sku: 'OLD', createMethod: 'quote_system', orderType: '大货', urgency: '正常交期',
    status: '待确认供应商', voided: false, complete: false, canEditAcrossWorkflow: true,
    canEditSalesFields: true, canEditFollowerFields: true, canSeeSupplier: true,
    handler: { unionId: 'person', name: '本人' }, salesperson: { unionId: 'person', name: '本人' },
    actions: ['confirm_supplier'], productionRequirements: '业务要求',
    payload: { designSourceSync: true, followerSku: 'OLD', followerRequirements: '业务要求', orderQuantity: 0, needsMold: false },
    productImages: [], customerLogos: [], dxfFiles: [], cadImages: [], finalConfirmationImages: [],
    sampleImages: [], moldImages: [], workflowEvents: [], syncStatus: 'local_only',
  }
  const writes: string[] = []
  await page.route('**/api/**', route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'person', grayEnabled: true, name: '本人', roles: [{ code: 'design_dev', name: '设计开发' }] } } })
    if (pathname === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (pathname === '/api/production-workspace/design-sync') {
      if (route.request().method() !== 'PATCH') return route.fulfill({ json: detail })
      const body = route.request().postData() || ''
      writes.push(body)
      detail.sku = 'NEW'
      detail.productionRequirements = '新的业务要求'
      Object.assign(detail.payload, { followerSku: 'NEW', followerRequirements: '新的业务要求' })
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: { records: [], users: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/design-sync')
  await expect(page.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '生产要求（跟单填写）', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('上传最终确认图片', { exact: true })).toHaveCount(0)
  await expect(page.getByText('自动同步 CAD 图，只读；', { exact: false })).toBeVisible()
  await page.getByRole('textbox', { name: '业务 SKU', exact: true }).fill('NEW')
  await page.getByRole('textbox', { name: '生产要求（业务填写）', exact: true }).fill('新的业务要求')
  await page.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存资料', exact: true })).toHaveCount(0)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toContain('"sku":"NEW"')
  expect(writes[0]).not.toContain('"followerSku"')
  expect(writes[0]).not.toContain('"followerRequirements"')
  await page.reload()
  await expect(page.getByRole('textbox', { name: '业务 SKU', exact: true })).toHaveValue('NEW')
  await expect(page.getByLabel('上传 CAD 文件', { exact: true })).toHaveCount(1)
  await page.screenshot({ path: '.tmp/design-sync-mobile-' + test.info().project.name + '.png' })
})
