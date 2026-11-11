import { expect, test } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(60_000)

test('business owner edits Mabang after assignment, completion and voiding; saves and reloads', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'mabangOrder', 'status'])
  for (const [index, status] of ['待提交CAD', '工费确认中', '已完成', '已作废'].entries()) {
    Object.assign(f.records[index]!, { status, complete: status === '已完成', voided: status === '已作废' })
  }
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(f.records.length, { timeout: 20_000 })
  for (let row = 0; row < 4; row++) {
    const editor = await edit(page, 'mabangOrder', row)
    await editor.fill('NEW-MB-' + row)
    await editor.press('Tab')
    await saveChanges(page)
    await expect(cell(page, 'mabangOrder', row)).toContainText('NEW-MB-' + row)
    await expect(cell(page, 'sku', row).locator('[data-production-edit-trigger]')).toHaveCount(0)
  }
  await expect(cell(page, 'mabangOrder', 4).locator('[data-production-edit-trigger]')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(f.records.length, { timeout: 20_000 })
  for (let row = 0; row < 4; row++) await expect(cell(page, 'mabangOrder', row)).toContainText('NEW-MB-' + row)
  expect(f.writes.map((write) => write.body)).toEqual([0, 1, 2, 3].map((row) => ({ mabangOrder: 'NEW-MB-' + row })))
  await page.screenshot({ path: info.outputPath('mabang-all-stages.png'), fullPage: true })
})

test('Mabang keeps failed drafts and retries, text zero and clearing survive refresh', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'mabangOrder', 'status'])
  f.records[0]!.status = '工费确认中'
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(f.records.length, { timeout: 20_000 })
  f.fail()
  const input = await edit(page, 'mabangOrder')
  await input.fill('0')
  await input.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(cell(page, 'mabangOrder')).toContainText('0')
  expect(f.records[0]!.mabangOrder).not.toBe('0')
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(f.records.length, { timeout: 20_000 })
  await expect(cell(page, 'mabangOrder')).toContainText('0')
  const clear = await edit(page, 'mabangOrder')
  await clear.fill('')
  await clear.press('Tab')
  await saveChanges(page)
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(f.records.length, { timeout: 20_000 })
  await expect(cell(page, 'mabangOrder')).toContainText('—')
  expect(f.records[0]!.mabangOrder).toBe('')
  expect(f.writes.map((write) => write.body)).toEqual([{ mabangOrder: '0' }, { mabangOrder: '0' }, { mabangOrder: '' }])
})

for (const role of ['order_follower', 'production_reader']) {
  test(role + ' cannot edit Mabang even when assigned as follower', async ({ page }) => {
    await fixture(page, role, false, false, ['mabangOrder'])
    await expect(page.locator('[data-production-field="mabangOrder"] [data-production-edit-trigger]')).toHaveCount(0)
  })
}

test('mobile detail saves only Mabang at later and closed stages, retaining failed input', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' }))
  const detail = {
    id: 'mabang-detail', sku: 'BUSINESS', createMethod: 'manual', orderType: '大货', urgency: '正常交期',
    status: '工费确认中', voided: false, complete: false, handler: { unionId: 'follower', name: '跟单员' },
    salesperson: { unionId: 'sales', name: '业务员' }, canEditSalesFields: false, canEditFollowerFields: false, canEditMabangOrder: true,
    actions: [], productionRequirements: '保留业务要求', payload: { mabangOrder: 'OLD', remark: '保留备注', needsCadConfirmation: false },
    productImages: [], customerLogos: [], dxfFiles: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [], syncStatus: 'local_only',
  }
  const writes: Array<Record<string, unknown>> = []
  let fail = true
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'sales', name: '业务员', roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (path === '/api/production-workspace/mabang-detail') {
      if (route.request().method() !== 'PATCH') return route.fulfill({ json: detail })
      const body = route.request().postDataJSON() as Record<string, unknown>
      writes.push(body)
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      detail.payload.mabangOrder = String(body.mabangOrder)
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/mabang-detail')
  const input = page.getByRole('textbox', { name: '马帮单号', exact: true })
  await input.fill('0')
  await page.getByRole('button', { name: '保存单号', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(input).toHaveValue('0')
  expect(detail.payload.mabangOrder).toBe('OLD')
  await page.getByRole('button', { name: '重试保存单号', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '马帮单号已保存' })).toBeVisible()
  for (const [status, value] of [['已完成', 'COMPLETED'], ['已作废', '']]) {
    Object.assign(detail, { status, complete: status === '已完成', voided: status === '已作废' })
    await page.reload()
    await expect(input).toHaveValue(detail.payload.mabangOrder)
    await input.fill(value)
    await page.getByRole('button', { name: '保存单号', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: '马帮单号已保存' })).toBeVisible()
    await page.reload()
    await expect(input).toHaveValue(value)
  }
  expect(writes).toEqual([{ mabangOrder: '0' }, { mabangOrder: '0' }, { mabangOrder: 'COMPLETED' }, { mabangOrder: '' }])
  expect(detail.productionRequirements).toBe('保留业务要求')
  expect(detail.payload.remark).toBe('保留备注')
  await input.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('mobile-mabang-cleared.png'), fullPage: true })
  detail.canEditMabangOrder = false
  await page.reload()
  await expect(input).toHaveCount(0)
})
