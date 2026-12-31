import { expect, test, type Page } from '@playwright/test'
import { selectFieldValue } from './fieldSelect'

test.use({ viewport: { width: 390, height: 844 } })

async function mockWorkspace(page: Page, role = 'sales') {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'mobile-create-user', name: '手机建单测试', avatarUrl: null, roles: [{ code: role, name: role }] } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/notifications**', (route) => route.fulfill({ json: { notifications: [], unreadCount: 0 } }))
  let listRequests = 0
  await page.route('**/api/quotes?*', (route) => { listRequests += 1; return route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0 } } }) })
  return () => listRequests
}

test('mobile sales can open and close new quote without horizontal overflow', async ({ page }) => {
  await mockWorkspace(page)
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/quotes')
    const trigger = page.getByRole('button', { name: '新建报价', exact: true })
    await expect(trigger).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '关闭弹窗' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  }
})

test('mobile quoter and actual admin do not gain sales quote creation', async ({ page }) => {
  for (const role of ['quoter', 'super_admin']) {
    await page.unrouteAll({ behavior: 'wait' })
    await mockWorkspace(page, role)
    await page.goto('/quotes')
    await expect(page.getByRole('heading', { name: '报价管理', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '新建报价', exact: true })).toHaveCount(0)
  }
})

async function fillQuote(page: Page, grid = false) {
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 64; canvas.height = 64
    const context = canvas.getContext('2d')!
    context.fillStyle = '#087f68'; context.fillRect(0, 0, 64, 64)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'phone-product.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') })
  const fields = grid ? dialog : dialog.locator('[data-product-id]').first()
  await fields.getByRole('textbox', { name: grid ? '第1行 补充描述' : /补充描述/ }).fill('手机新报价')
  await selectFieldValue(fields.getByRole('combobox', { name: grid ? '第1行 材质' : /材质/ }), 'S925')
  await selectFieldValue(fields.getByRole('combobox', { name: grid ? '第1行 款式' : /款式/ }), '戒指')
  await fields.getByRole('textbox', { name: grid ? '第1行 客户名称' : /客户名称/ }).fill('手机测试客户')
  await fields.getByRole('textbox', { name: grid ? '第1行 SKU' : /^SKU$/ }).fill('MOBILE-CREATE')
  return dialog
}

test('mobile image quote submission preserves filter and refreshes cards with an idempotency key', async ({ page }, testInfo) => {
  await mockWorkspace(page)
  let created = false
  let submissions = 0
  const quote = { businessId: 'BJ-MOBILE-NEW', feishuRecordId: 'rec-mobile-new', localId: 'local-mobile-new', item: '手机新报价', customer: '手机测试客户', sku: 'MOBILE-CREATE', material: 'S925', style: '戒指', status: '业务确认', image: null }
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: { quotes: created ? [quote] : [], total: created ? 1 : 0 } }))
  await page.route('**/api/quotes', async (route) => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers()['idempotency-key']).toMatch(/^[\da-f-]{36}$/i)
    expect(route.request().headers()['content-type']).toContain('multipart/form-data')
    const body = route.request().postDataBuffer()!.toString('utf8')
    expect(body).toContain('phone-product.png')
    expect(body).toContain('"description":"手机新报价"')
    expect(body).toContain('"customer":"手机测试客户"')
    expect(body).toContain('"sku":"MOBILE-CREATE"')
    submissions += 1; created = true
    await route.fulfill({ json: { records: [{ recordId: quote.feishuRecordId, localId: quote.localId, quote, status: 'pending' }] } })
  })
  await page.goto('/quotes?status=业务确认')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = await fillQuote(page)
  await dialog.screenshot({ path: testInfo.outputPath('mobile-quote-form.png') })
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: /手机新报价.*BJ-MOBILE-NEW/ })).toBeVisible()
  await expect(page.getByRole('button', { name: '业务确认', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(submissions).toBe(1)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('mobile-quote-created.png') })
})

test('mobile image quote reports expired login without showing a created record', async ({ page }) => {
  await mockWorkspace(page)
  await page.route('**/api/quotes', (route) => route.fulfill({ status: 401, headers: { 'x-request-id': 'mobile-expired' }, json: { error: 'unauthenticated' } }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = await fillQuote(page)
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  await expect(dialog.getByRole('alert', { name: '报价保存结果' })).toContainText('登录已失效，请重新登录。')
  await expect(page.getByRole('status').filter({ hasText: '共 0 条记录' })).toBeVisible()
})

test('mobile respects grid preference and keeps inputs on failure before retry', async ({ page }) => {
  await mockWorkspace(page)
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
  let submissions = 0
  await page.route('**/api/quotes', (route) => {
    submissions += 1
    return submissions === 1
      ? route.fulfill({ status: 400, json: { error: 'product_image_invalid' } })
      : route.fulfill({ json: { records: [{ recordId: 'rec-grid-mobile', localId: 'local-grid-mobile', status: 'pending' }] } })
  })
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  await expect(page.locator('[aria-label="报价编辑表格"]')).toBeVisible()
  const dialog = await fillQuote(page, true)
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('产品图片数据无效')
  await expect(dialog.getByRole('textbox', { name: '第1行 SKU', exact: true })).toHaveValue('MOBILE-CREATE')
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(submissions).toBe(2)
})

test('desktop uses shared quote submission and immediately inserts the created row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockWorkspace(page)
  let created = false
  const quote = { businessId: 'BJ-DESKTOP-CREATED', feishuRecordId: 'rec-desktop-created', localId: 'local-desktop-created', item: '手机新报价', customer: '手机测试客户', sku: 'MOBILE-CREATE', material: 'S925', style: '戒指', status: '业务确认', image: null, amount: '待计算', description: '手机新报价', submittedAt: '刚刚' }
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: { quotes: created ? [quote] : [], total: created ? 1 : 0, summary: { all: created ? 1 : 0 } } }))
  await page.route('**/api/quotes', (route) => {
    created = true
    return route.fulfill({ json: { records: [{ recordId: quote.feishuRecordId, localId: quote.localId, status: 'pending', quote }] } })
  })
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = await fillQuote(page)
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('row').filter({ hasText: 'MOBILE-CREATE' })).toBeVisible()
})
