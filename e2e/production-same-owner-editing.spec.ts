import { expect } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(60_000)

test('same owner and follower saves list fields at later and closed stages and retains failed draft', async ({ page }) => {
  const f = await fixture(page, 'design_dev', false, false, ['businessSku', 'followerRequirements', 'orderQuantity', 'cadImages', 'status'])
  for (const [index, status] of ['工费确认中', '已完成', '已作废'].entries()) {
    Object.assign(f.records[index], { handler: { unionId: 'sales', name: '本人' }, status, complete: status === '已完成', voided: status === '已作废' })
  }
  await page.reload()
  f.fail()
  const first = await edit(page, 'businessSku')
  await first.fill('NEW-SAME')
  await first.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(cell(page, 'businessSku')).toContainText('NEW-SAME')
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  for (let index = 0; index < 3; index++) {
    const requirements = await edit(page, 'followerRequirements', index)
    await requirements.fill('兼任要求-' + index)
    await requirements.press('Control+Enter')
    await saveChanges(page)
    await expect(cell(page, 'cadImages', index).locator('input[type=file]')).toHaveCount(1)
  }
  await page.reload()
  await expect(cell(page, 'businessSku')).toContainText('NEW-SAME')
  for (let index = 0; index < 3; index++) await expect(cell(page, 'followerRequirements', index)).toContainText('兼任要求-' + index)
  await expect(cell(page, 'businessSku', 4).locator('[data-production-edit-trigger]')).toHaveCount(0)
})

for (const role of ['sales', 'order_follower']) test(`${role} mobile same-person detail edits business and follower fields, CAD and business notes after completion and voiding`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 iPhone Mobile/15E148' }))
  const detail = {
    id: 'same-owner', sku: 'OLD', createMethod: 'manual', orderType: '大货', urgency: '正常交期',
    status: '已作废', voided: true, complete: false, canEditAcrossWorkflow: true,
    canEditSalesFields: true, canEditFollowerFields: true, canSeeSupplier: true,
    handler: { unionId: 'person', name: '本人' }, salesperson: { unionId: 'person', name: '本人' },
    actions: [], productionRequirements: '原业务要求', payload: { needsCadConfirmation: false, followerSku: 'OLD-F', followerRequirements: '原跟单要求', remark: '原备注' },
    productImages: [], customerLogos: [], dxfFiles: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [], syncStatus: 'local_only',
  }
  const writes: string[] = []
  let fail = true
  await page.route('**/api/**', (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'person', grayEnabled: true, name: '本人', roles: [{ code: role, name: '当前身份' }] } } })
    if (pathname === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (pathname === '/api/production-workspace/same-owner') {
      if (route.request().method() !== 'PATCH') return route.fulfill({ json: detail })
      const body = route.request().postData() || ''
      writes.push(body)
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      detail.sku = 'NEW'
      Object.assign(detail.payload, { followerRequirements: '兼任跟单要求', remark: '兼任备注' })
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: { records: [], users: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/same-owner')
  await page.getByRole('textbox', { name: '业务 SKU', exact: true }).fill('NEW')
  await page.getByRole('textbox', { name: '生产要求（跟单填写）', exact: true }).fill('兼任跟单要求')
  await page.getByRole('textbox', { name: '生产单业务备注', exact: true }).fill('兼任备注')
  await expect(page.getByLabel('上传CAD图', { exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('textbox', { name: '业务 SKU', exact: true })).toHaveValue('NEW')
  await page.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存资料', exact: true })).toHaveCount(0)
  expect(writes).toHaveLength(2)
  expect(writes[1]).toContain('"remark":"兼任备注"')
  expect(writes[1]).toContain('"followerRequirements":"兼任跟单要求"')
  Object.assign(detail, { status: '已完成', complete: true, voided: false })
  await page.reload()
  await expect(page.getByRole('textbox', { name: '业务 SKU', exact: true })).toBeEditable()
  await expect(page.getByLabel('上传CAD图', { exact: true })).toHaveCount(1)
})

test('mobile detail retains mixed-role authority but rejects stale capabilities for a pure reader', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 iPhone Mobile/15E148' }))
  let roles = ['sales', 'production_reader']
  const writes: string[] = []
  const detail = {
    id: 'stale-owner', sku: 'BUSINESS', createMethod: 'manual', orderType: '大货', urgency: '正常交期',
    status: '待确认供应商', voided: false, complete: false, canEditAcrossWorkflow: true,
    canEditSalesFields: true, canEditFollowerFields: true, canEditMabangOrder: true, canSeeSupplier: true,
    handler: { unionId: 'person', name: '本人' }, salesperson: { unionId: 'person', name: '本人' },
    actions: ['confirm_supplier'], productionRequirements: '业务要求',
    payload: { followerSku: 'FOLLOW', followerRequirements: '跟单要求', orderQuantity: 0, needsMold: false },
    productImages: [], customerLogos: [], dxfFiles: [], cadImages: [], finalConfirmationImages: [],
    sampleImages: [], moldImages: [], workflowEvents: [], syncStatus: 'local_only',
  }
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (!['GET', 'HEAD'].includes(route.request().method())) writes.push(path)
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'person', grayEnabled: true, name: '本人', roles: roles.map((code) => ({ code, name: code })) } } })
    if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (path === '/api/production-workspace/stale-owner') return route.fulfill({ json: detail })
    return route.fulfill({ json: { records: [], users: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/stale-owner')
  for (const nextRoles of [['sales', 'production_reader'], ['order_follower', 'production_reader'], ['super_admin', 'production_reader'], ['production_reader']]) {
    roles = nextRoles
    await page.reload()
    const business = page.getByRole('textbox', { name: '业务 SKU', exact: true })
    const follower = page.getByRole('textbox', { name: '跟单 SKU', exact: true })
    await expect(page.getByRole('region', { name: '生产资料', exact: true })).toBeVisible()
    if (roles.some((role) => ['sales', 'order_follower', 'super_admin'].includes(role))) {
      await expect(business).toHaveValue('BUSINESS')
      await expect(business).toBeEditable()
      await expect(follower).toBeEditable()
      await expect(page.getByRole('region', { name: '确认供应商', exact: true })).toBeVisible()
    } else {
      await expect(business).toHaveCount(0)
      await expect(follower).toHaveCount(0)
      await expect(page.getByRole('group', { name: '业务填写：SKU', exact: true })).toContainText('BUSINESS')
      await expect(page.getByRole('group', { name: '跟单填写：SKU', exact: true })).toContainText('FOLLOW')
      await expect(page.getByRole('textbox', { name: '生产要求（业务填写）', exact: true })).not.toBeEditable()
      await expect(page.getByRole('textbox', { name: '生产要求（跟单填写）', exact: true })).not.toBeEditable()
      await expect(page.getByRole('textbox', { name: '马帮单号', exact: true })).toHaveCount(0)
      await expect(page.getByRole('region', { name: '确认供应商', exact: true })).toHaveCount(0)
      await expect(page.getByLabel('上传CAD图', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '保存资料', exact: true })).toHaveCount(0)
    }
  }
  expect(writes).toEqual([])
})
