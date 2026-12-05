import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'

test.setTimeout(90_000)

async function fixture(page: Page, options: { canEdit?: boolean; role?: string; complete?: boolean; deferred?: boolean; quantity?: unknown; orderType?: string | null; failOriginal?: boolean; failRefresh?: boolean } = {}) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 iPhone Mobile/15E148' }))
  const detail = {
    id: 'supplier-missing', businessId: null, feishuRecordId: null, image: null, sku: 'BUSINESS', createMethod: 'quote_system', createMethodLabel: '系统创建', orderType: options.orderType ?? null,
    urgency: '正常交期', status: '待确认供应商', voided: false, complete: false,
    canEditAcrossWorkflow: true, canEditSalesFields: options.canEdit ?? true, canEditFollowerFields: true,
    canSeeSupplier: true, followerSkuVisible: true, actions: ['confirm_supplier', 'void'],
    handler: { unionId: 'person', name: '本人' }, salesperson: { unionId: 'person', name: '本人' },
    productionRequirements: '业务要求', payload: {
      workflowChoicesDeferred: options.deferred ?? true, orderQuantity: options.quantity ?? null,
      followerSku: 'FOLLOW', followerRequirements: '跟单要求', remark: '原备注',
    } as Record<string, unknown>,
    finalConfirmationImages: [{ fileToken: 'final', name: '确认.jpg', url: '/final.jpg', contentType: 'image/jpeg' }],
    productImages: [], customerLogos: [], dxfFiles: [], cadImages: [], sampleImages: [], moldImages: [],
    workflowEvents: [], syncStatus: 'local_only', cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    createdAt: '2026-11-11T00:00:00Z', cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, remark: '原备注', quoteDetails: null,
  }
  if (options.complete) { detail.orderType = '样品'; detail.payload.orderQuantity = 0; detail.payload.needsProductImages = false }
  const requests: Array<{ path: string; body: string }> = []
  let fail = true
  let refreshFailures = 0
  let saved = false
  const reads: string[] = []
  const navigations: string[] = []
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations.push(frame.url()) })
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    if (method === 'GET') reads.push(path)
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'person', grayEnabled: true, name: '本人', roles: [{ code: options.role ?? 'design_dev', name: '当前身份' }] } } })
    if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (path === '/api/production-workspace/supplier-missing' && method === 'GET') {
      if (saved && options.failRefresh && refreshFailures < 2) { refreshFailures++; return route.fulfill({ status: 500, json: { error: 'refresh_failed' } }) }
      return route.fulfill({ json: detail })
    }
    if (method === 'PATCH' || method === 'POST') {
      const body = route.request().postData() || ''
      requests.push({ path, body })
      if (path.endsWith('/assignment-draft')) {
        if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
        const input = route.request().postDataJSON()
        detail.orderType = input.orderType
        Object.assign(detail.payload, { orderQuantity: input.orderQuantity }, input.needsMold === undefined ? {} : { needsMold: input.needsMold })
        if (input.needsProductImages !== undefined) detail.payload.needsProductImages = input.needsProductImages
        saved = true
      } else if (method === 'PATCH') {
        if (options.failOriginal) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
        detail.productionRequirements = '未保存业务要求'
        detail.payload.remark = '未保存备注'
      }
      return route.fulfill({ json: { ok: true } })
    }
    if (path.endsWith('/quoters')) return route.fulfill({ json: { users: [{ unionId: 'quoter', name: '报价员甲' }] } })
    if (path.endsWith('/suppliers')) return route.fulfill({ json: { suppliers: [{ name: '供应商甲', purchaserUnionId: 'purchaser', purchaserName: '采购员甲' }] } })
    return route.fulfill({ json: { records: [], users: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/supplier-missing')
  try {
    await expect(page.getByRole('region', { name: '确认供应商', exact: true })).toBeVisible({ timeout: 30_000 })
  } catch (cause) {
    throw new Error(JSON.stringify({ reads, navigations }), { cause })
  }
  return { detail, requests }
}

for (const role of ['sales', 'order_follower']) test(`${role} missing supplier order details block continuation, retain failed inputs and accept zero without assignment or CAD`, async ({ page }, testInfo) => {
  const f = await fixture(page, { role })
  const next = page.getByRole('button', { name: '确认并继续', exact: true })
  await expect(next).toBeDisabled()
  const form = page.getByRole('region', { name: '补齐订单资料', exact: true })
  await expect(form).toBeVisible()
  await expect(form.getByRole('radiogroup', { name: '需要确认CAD图' })).toHaveCount(0)
  await page.getByRole('textbox', { name: '生产要求（业务填写）', exact: true }).fill('未保存业务要求')
  await page.getByRole('textbox', { name: '生产单业务备注', exact: true }).fill('未保存备注')
  await form.getByRole('radio', { name: '大货', exact: true }).click()
  await form.getByRole('spinbutton', { name: '下单数量', exact: true }).fill('0')
  const save = form.getByRole('button', { name: '保存订单资料', exact: true })
  await expect(save).toBeDisabled()
  await form.getByRole('radiogroup', { name: '需要确认版种' }).getByRole('radio', { name: '不需要', exact: true }).click()
  await expect(save).toBeDisabled()
  await form.getByRole('radiogroup', { name: '是否需要提供产品影像' }).getByRole('radio', { name: '不需要', exact: true }).click()
  await form.screenshot({ path: testInfo.outputPath('supplier-details-form.png') })
  await save.click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(form.getByRole('spinbutton', { name: '下单数量', exact: true })).toHaveValue('0')
  await expect(next).toBeDisabled()
  await form.getByRole('button', { name: '重试保存订单资料', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('region', { name: '订单资料', exact: true })).toContainText('是否需要提供产品影像不需要')
  await expect(next).toBeEnabled()
  await expect(page.getByRole('textbox', { name: '生产要求（业务填写）', exact: true })).toHaveValue('未保存业务要求')
  const writes = f.requests.filter(({ path }) => path.endsWith('/assignment-draft'))
  expect(writes).toHaveLength(2)
  expect(JSON.parse(writes[1].body)).toEqual({ inline: true, orderType: '大货', orderQuantity: 0, needsMold: false, needsProductImages: false })
  expect(f.requests[0].path).toBe('/api/production-workspace/supplier-missing')
  expect(f.requests[0].body).toContain('未保存备注')
  expect(f.requests.some(({ path }) => path.endsWith('/actions') || path.endsWith('/handler-assignment'))).toBe(false)
  await page.getByRole('combobox', { name: '供应商', exact: true }).fill('供应商甲')
  await page.getByRole('option', { name: '供应商甲', exact: true }).click()
  await page.getByRole('button', { name: '报价员', exact: true }).click()
  await page.getByRole('listbox', { name: '报价员', exact: true }).getByRole('option', { name: /报价员甲/ }).click()
  await next.click()
  await expect.poll(() => f.requests.filter(({ path }) => path.endsWith('/actions')).length).toBe(1)
  expect(JSON.parse(f.requests.find(({ path }) => path.endsWith('/actions'))!.body).action).toBe('confirm_supplier')
  await page.screenshot({ path: testInfo.outputPath('supplier-details-saved.png'), fullPage: true })
})

test('missing details with insufficient business field permission show guidance and keep continuation disabled', async ({ page }) => {
  await fixture(page, { canEdit: false })
  await expect(page.getByRole('button', { name: '确认并继续', exact: true })).toBeDisabled()
  const details = page.getByRole('region', { name: '订单资料', exact: true })
  await expect(details).toContainText('订单类型未选择')
  await expect(details).toContainText('下单数量未填写')
  await expect(details).toContainText('是否需要提供产品影像未选择')
  await expect(details).toContainText('请由本单业务员／跟单员「本人」补齐标红项并保存。')
  await expect(page.getByRole('button', { name: '保存订单资料', exact: true })).toHaveCount(0)
})

test('a follower identity can fill business details when the server grants this order business editing', async ({ page }) => {
  await fixture(page, { role: 'order_follower' })
  await expect(page.getByRole('button', { name: '确认并继续', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '保存订单资料', exact: true })).toBeVisible()
})

test('already complete supplier details need no supplementary save and zero remains valid', async ({ page }) => {
  await fixture(page, { complete: true })
  await expect(page.getByRole('button', { name: '确认并继续', exact: true })).toBeEnabled()
  await expect(page.getByRole('region', { name: '补齐订单资料', exact: true })).toHaveCount(0)
  const details = page.getByRole('region', { name: '订单资料', exact: true })
  await expect(details).toContainText('下单数量0')
  await expect(details).toContainText('是否需要提供产品影像不需要')
  await expect(details).not.toContainText('需要确认版种')
})

test('failed original draft save prevents supplementary save and preserves both drafts', async ({ page }) => {
  const f = await fixture(page, { failOriginal: true, deferred: false })
  const form = page.getByRole('region', { name: '补齐订单资料', exact: true })
  await form.getByRole('radio', { name: '样品', exact: true }).click()
  await form.getByRole('spinbutton', { name: '下单数量', exact: true }).fill('3')
  await page.getByRole('textbox', { name: '生产要求（业务填写）', exact: true }).fill('未保存业务要求')
  await form.getByRole('button', { name: '保存订单资料', exact: true }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(form.getByRole('spinbutton', { name: '下单数量', exact: true })).toHaveValue('3')
  expect(f.requests.filter(({ path }) => path.endsWith('/assignment-draft'))).toHaveLength(0)
  await expect(page.getByRole('textbox', { name: '生产要求（业务填写）', exact: true })).toHaveValue('未保存业务要求')
})

test('a saved supplementary form retries only the failed refresh before enabling continuation', async ({ page }) => {
  const f = await fixture(page, { failRefresh: true, deferred: false })
  const form = page.getByRole('region', { name: '补齐订单资料', exact: true })
  await form.getByRole('radio', { name: '样品', exact: true }).click()
  await form.getByRole('spinbutton', { name: '下单数量', exact: true }).fill('2')
  await form.getByRole('button', { name: '保存订单资料', exact: true }).click()
  await form.getByRole('button', { name: '重试保存订单资料', exact: true }).click()
  await expect(form.getByRole('button', { name: '重试刷新订单资料', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '确认并继续', exact: true })).toBeDisabled()
  await form.getByRole('button', { name: '重试刷新订单资料', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('button', { name: '确认并继续', exact: true })).toBeEnabled()
  expect(f.requests.filter(({ path }) => path.endsWith('/assignment-draft'))).toHaveLength(2)
})

test('mobile supplementary details remain readable and preserve an unsaved draft when leaving is cancelled', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await fixture(page)
  const form = page.getByRole('region', { name: '补齐订单资料', exact: true })
  await form.getByRole('radio', { name: '样品', exact: true }).click()
  await form.getByRole('spinbutton', { name: '下单数量', exact: true }).fill('4')
  expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await form.screenshot({ path: testInfo.outputPath('supplier-details-mobile.png') })
  await page.getByRole('button', { name: '返回列表', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(form.getByRole('spinbutton', { name: '下单数量', exact: true })).toHaveValue('4')
})
