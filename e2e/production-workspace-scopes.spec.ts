import { expect, test } from '@playwright/test'
import { cell, collapseComments, edit, fixture, saveChanges } from './production-table-fixture'

test('scoped editor maintains other owners and terminal rows without flow buttons', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'followerRequirements', 'handler', 'supplier', 'status'])
  Object.assign(f.permissions, { editSalesFields: true, editFollowerFields: true, canSeeSupplier: true, actions: [] })
  f.records[4].status = '已完成'; f.records[4].complete = true
  f.records[5].status = '已作废'; f.records[5].voided = true
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: 'sales', name: '范围编辑测试', grayEnabled: true,
    roles: [{ code: 'sales', name: '业务员' }, { code: 'workspace_editor', name: '可编辑' }],
    workspaceScopes: { read: [], edit: ['production'] },
  } } }))
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await collapseComments(page)
  await page.getByLabel('业务 SKU字段说明', { exact: true }).focus()
  const help = page.getByRole('tooltip')
  await expect(help).toContainText('已配置生产数据编辑范围')
  await expect(help.getByText('全部状态（含结束）', { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('production-editor-field-help.png') })
  await page.keyboard.press('Escape')
  await expect(cell(page, 'handler', 4).locator('[data-production-edit-trigger]')).toHaveCount(1)
  await expect(cell(page, 'supplier', 4).locator('[data-production-edit-trigger]')).toHaveCount(1)
  const input = await edit(page, 'businessSku', 4)
  await input.fill('范围编辑完成单'); await input.press('Enter')
  await saveChanges(page)
  await expect(cell(page, 'businessSku', 4)).toContainText('范围编辑完成单')
  const requirements = await edit(page, 'followerRequirements', 5)
  await requirements.fill('作废单仅维护资料'); await requirements.press('Control+Enter')
  await saveChanges(page)
  expect(f.writes.map(item => item.body)).toEqual([{ sku: '范围编辑完成单' }, { followerRequirements: '作废单仅维护资料' }])
  await expect(page.getByRole('button', { name: '新建生产单', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('reader with ordinary sales reads other rows and only edits owned rows', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'followerRequirements', 'status'])
  f.permissions.canSeeSupplier = true
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: 'sales', name: '范围阅读测试', grayEnabled: true,
    roles: [{ code: 'sales', name: '业务员' }, { code: 'workspace_reader', name: '仅阅读' }],
    workspaceScopes: { read: ['production'], edit: [] },
  } } }))
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await collapseComments(page)
  await expect(cell(page, 'businessSku', 0).locator('[data-production-edit-trigger]')).toHaveCount(1)
  await expect(cell(page, 'businessSku', 4).locator('[data-production-edit-trigger]')).toHaveCount(0)
  await expect(cell(page, 'followerRequirements', 4).locator('[data-production-edit-trigger]')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

for (const ordinaryRole of [true, false]) {
test(`${ordinaryRole ? 'phone editor' : 'pure phone editor'} saves existing data on another voided order and retains a failed draft`, async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone) Mobile' })
    Object.defineProperty(navigator, 'platform', { get: () => 'iPhone' })
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 })
  })
  const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
  const writes: unknown[] = []
  let sku = 'OTHER-SKU'
  let fail = true
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'sales', name: '手机范围编辑', grayEnabled: true,
      roles: [...(ordinaryRole ? [{ code: 'sales', name: '业务员' }] : []), { code: 'workspace_editor', name: '可编辑' }],
      workspaceScopes: { read: [], edit: ['production'] },
    } } })
    if (url.pathname === `/api/production-workspace/${id}` && request.method() === 'PATCH') {
      writes.push(request.postDataJSON())
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      sku = request.postDataJSON().sku
      return route.fulfill({ json: { ok: true } })
    }
    if (url.pathname === `/api/production-workspace/${id}`) return route.fulfill({ json: {
      id, sku, businessSku: sku, followerSku: 'FOLLOW', feishuRecordId: null, createMethod: 'manual', orderType: '大货',
      status: '已作废', voided: true, complete: false, voidStatus: '作废', actions: [], workspaceEditor: true,
      canEditSalesFields: true, canEditFollowerFields: true, canEditAcrossWorkflow: true, canSeeSupplier: true,
      salesperson: { unionId: 'other', name: '其他业务' }, handler: { unionId: 'other-follow', name: '其他跟单' },
      payload: { sku, followerSku: 'FOLLOW' }, productImages: [], cadImages: [], finalConfirmationImages: [], workflowEvents: [],
    } })
    return route.fulfill({ json: { users: [], suppliers: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto(`/production-orders/${id}`)
  const fields = page.getByRole('region', { name: '生产资料维护' })
  await expect(fields).toBeVisible({ timeout: 30_000 })
  const input = fields.getByRole('textbox', { name: '业务 SKU', exact: true })
  await input.fill('PHONE-NEW')
  await fields.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(fields.getByRole('alert')).toBeVisible()
  await expect(input).toHaveValue('PHONE-NEW')
  await fields.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect.poll(() => sku).toBe('PHONE-NEW')
  expect(writes).toEqual([{ sku: 'PHONE-NEW' }, { sku: 'PHONE-NEW' }])
  await expect(page.getByRole('button', { name: '保存资料', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重新提交已作废生产单（生成新单）', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
}
