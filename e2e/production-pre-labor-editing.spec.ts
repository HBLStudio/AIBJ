import { expect } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64')
const beforeLabor = ['待提交CAD', '待确认CAD', '待确认供应商']
test.setTimeout(60_000)

test('follower edits SKU, requirements and CAD across all pre-labor list stages', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower', false, false, ['followerSku', 'followerRequirements', 'cadImages', 'status'])
  for (let row = 0; row < beforeLabor.length; row++) f.records[row].status = beforeLabor[row]
  f.records[3].status = '工费确认中'
  f.records[4].handler = { unionId: 'other', name: '其他跟单' }
  await page.reload()
  const uploads: string[] = []
  await page.route('**/api/production-workspace/*', async (route) => {
    if (!route.request().headers()['content-type']?.includes('multipart/form-data')) return route.fallback()
    uploads.push(route.request().postData() || '')
    return route.fulfill({ json: { ok: true } })
  })
  for (let row = 0; row < beforeLabor.length; row++) {
    const sku = await edit(page, 'followerSku', row)
    await sku.fill('00012-FOLLOW-' + row)
    await sku.press('Tab')
    const requirements = cell(page, 'followerRequirements', row).getByRole('textbox')
    await expect(requirements).toBeEditable()
    await requirements.fill('新跟单生产要求-' + row)
    await requirements.press('Control+Enter')
    await saveChanges(page)
    await expect(cell(page, 'followerSku', row)).toContainText('00012-FOLLOW-' + row)
    await expect(cell(page, 'followerRequirements', row)).toContainText('新跟单生产要求-' + row)
    await cell(page, 'cadImages', row).getByLabel('选择CAD图', { exact: true }).setInputFiles({ name: 'cad-' + row + '.png', mimeType: 'image/png', buffer: png })
    await saveChanges(page)
  }
  expect(uploads).toHaveLength(3)
  expect(uploads.every((body, index) => body.includes('name="cadImages"') && body.includes('cad-' + index + '.png'))).toBe(true)
  for (const row of [3, 4]) {
    for (const field of ['followerSku', 'followerRequirements']) {
      await cell(page, field, row).dblclick({ position: { x: 3, y: 3 } })
      await expect(cell(page, field, row).locator('textarea[readonly]')).not.toBeEditable()
      await cell(page, field, row).locator('textarea[readonly]').press('Escape')
    }
    await expect(cell(page, 'cadImages', row).locator('input[type=file]')).toHaveCount(0)
  }
  await page.screenshot({ path: info.outputPath('pre-labor-list.png'), fullPage: true })
})

test('follower can remove saved CAD while waiting for CAD confirmation', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['followerSku', 'cadImages', 'status'])
  f.records[0].status = '待确认CAD'
  Object.assign(f.records[0], { cadImages: [{ fileToken: 'old-cad', name: 'old-cad.png', url: '/api/test-cad' }] })
  await page.route('**/api/test-cad', (route) => route.fulfill({ contentType: 'image/png', body: png }))
  const uploads: string[] = []
  await page.route('**/api/production-workspace/*', async (route) => {
    if (!route.request().headers()['content-type']?.includes('multipart/form-data')) return route.fallback()
    uploads.push(route.request().postData() || '')
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
  await cell(page, 'cadImages').getByRole('button', { name: '删除 old-cad.png', exact: true }).click()
  await saveChanges(page)
  expect(uploads).toHaveLength(1)
  expect(uploads[0]).toContain('"slot":"cadImages","fileToken":"old-cad"')
})

for (const status of beforeLabor) {
  test('detail keeps follower fields and CAD editable at ' + status, async ({ page }, info) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' }))
    const detail = { id: 'pre-labor', sku: 'BUSINESS', createMethod: 'manual', orderType: '大货', urgency: '正常交期', status, voided: false, complete: false, handler: { unionId: 'follower', name: '跟单' }, salesperson: { unionId: 'sales', name: '业务员' }, canEditSalesFields: false, canEditFollowerFields: true, actions: [], productionRequirements: '业务要求', payload: { followerSku: 'OLD', followerRequirements: '原跟单要求', needsCadConfirmation: true }, productImages: [], customerLogos: [], dxfFiles: [], cadImages: [{ fileToken: 'old-cad', name: 'old-cad.png', url: '/api/test-cad' }], sampleImages: [], workflowEvents: [], syncStatus: 'local_only' }
    const writes: string[] = []
    let fail = true
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'follower', name: '跟单', roles: [{ code: 'order_follower', name: '跟单员' }] } } })
      if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
      if (path === '/api/test-cad') return route.fulfill({ contentType: 'image/png', body: png })
      if (path === '/api/production-workspace/pre-labor') {
        if (route.request().method() !== 'PATCH') return route.fulfill({ json: detail })
        const body = route.request().postData() || ''
        writes.push(body)
        if (fail) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
        Object.assign(detail.payload, { followerSku: '00012-NEW', followerRequirements: '新跟单生产要求' })
        detail.cadImages = [{ fileToken: 'new-cad', name: 'new-cad.png', url: '/api/test-cad' }]
        return route.fulfill({ json: { ok: true } })
      }
      return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
    })
    await page.goto('/production-orders/pre-labor')
    await page.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('00012-NEW')
    await page.getByRole('textbox', { name: '生产要求（跟单填写）', exact: true }).fill('新跟单生产要求')
    await page.getByLabel('上传CAD图', { exact: true }).setInputFiles({ name: 'new-cad.png', mimeType: 'image/png', buffer: png })
    await page.getByRole('button', { name: '保存资料', exact: true }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveValue('00012-NEW')
    await expect(page.getByRole('img', { name: 'new-cad.png', exact: true })).toBeVisible()
    fail = false
    await page.getByRole('button', { name: '保存资料', exact: true }).click()
    await expect(page.getByRole('button', { name: '保存资料', exact: true })).toHaveCount(0)
    expect(writes).toHaveLength(2)
    expect(writes[1]).toContain('"followerSku":"00012-NEW"')
    expect(writes[1]).toContain('name="cadImages"')
    expect(detail.status).toBe(status)
    await page.screenshot({ path: info.outputPath('pre-labor-detail.png'), fullPage: true })
    detail.status = '工费确认中'
    detail.canEditFollowerFields = false
    await page.reload()
    await expect(page.getByLabel('上传CAD图', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: '生产要求（跟单填写）', exact: true })).not.toBeEditable()
  })
}
