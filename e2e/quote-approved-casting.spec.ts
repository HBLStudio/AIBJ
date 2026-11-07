import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import type { DetailRow } from '../web/src/quote-detail-model'

async function openQuote(page: Page, canEdit: boolean, initialized = true, empty = false) {
  let weight = '16.3'
  let rows: DetailRow[] = [{
    id: 'other', groupKey: '其他费', sourceType: 'custom', unitPrice: '28.8', quantity: '1',
    subtotal: '', auxiliaryInfo: '', note: '', fieldValues: { unitPrice: '28.8' },
  }]
  if (empty) rows = []
  const writes: string[] = []
  const fields = () => ({ 材质: '铜', 款式: '手镯', 倒模重量: weight, 识别结果: '{"倒模重量":"16.3g"}' })
  const calculation = () => calculateQuoteCost('铜', fields(), rows)
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(`${request.method()} ${path}`)
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'test-user', name: '测试用户', roles: [{ code: canEdit ? 'quoter' : 'sales', name: canEdit ? '报价员' : '业务员' }],
    } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === '/api/quotes/approved-casting' || path === '/api/quotes/BJ202609230001') {
      if (request.method() === 'PATCH') weight = String(request.postDataJSON().castingWeight ?? weight)
      return route.fulfill({ json: {
        localId: 'approved-casting', feishuRecordId: 'approved-casting', businessId: 'BJ202609230001',
        item: '手镯 · 铜', sku: 'GHB282-18K', material: '铜', style: '手镯', status: '审核通过',
        amount: '¥ 29.95', customer: 'N', description: '历史报价倒模费核对', castingWeight: weight,
        recognitionResult: fields().识别结果, recognitionDetails: [], image: null, images: [],
        canEdit, calculation: calculation(),
      } })
    }
    if (path.endsWith('/detail-rows')) {
      if (request.method() === 'PUT') rows = request.postDataJSON().rows
      return route.fulfill({ json: { initialized, rows, castingFeeSuppressed: false, calculation: calculation() } })
    }
    if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: {
      calculation: calculation(), canEdit, canEditLinks: canEdit, links: [], showLinks: canEdit,
      showSemiFinishedWeight: false, showSilverPrice: false, showGoldPrice: false,
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '600', activeSilverPrice: null,
    } })
    return route.fulfill({ json: { records: [], comments: [], periods: [], active: null } })
  })
  await page.goto('/quotes/approved-casting')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  return { writes }
}

for (const initialized of [true, false]) {
  test(`opening and refreshing approved quotation retain saved fees (${initialized ? 'details' : 'historical calculation'})`, async ({ page }, testInfo) => {
    const { writes } = await openQuote(page, true, initialized)
    const formula = page.locator('[data-quote-cost-formula]')
    const cost = formula.getByText('采购成本', { exact: true }).locator('..')
    const casting = formula.locator('[data-quote-cost-item="倒模费"]')
    const save = page.getByRole('button', { name: '保存', exact: true })
    await expect(cost).toContainText('29.95')
    await expect(casting).toContainText('0.00')
    await expect(save).toBeDisabled()
    await casting.click()
    const dialog = page.getByRole('dialog', { name: '倒模费', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('6.52', { exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(cost).toContainText('29.95')
    await expect(save).toBeDisabled()
    expect(writes.filter(write => !write.endsWith('/recognition-view'))).toEqual([])
    await cost.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath('approved-saved-cost.png') })
  })
}

test('explicit weight changes still preview and save a casting fee', async ({ page }) => {
  const { writes } = await openQuote(page, true)
  const formula = page.locator('[data-quote-cost-formula]')
  const cost = formula.getByText('采购成本', { exact: true }).locator('..')
  await expect(cost).toContainText('29.95')
  await page.getByLabel('倒模重量', { exact: true }).fill('20')
  await expect(formula.locator('[data-quote-cost-item="倒模费"]')).toContainText('8.00')
  await expect(cost).toContainText('38.27')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(writes.some(write => write.startsWith('PUT ') && write.endsWith('/detail-rows'))).toBe(true)
  await page.reload()
  await expect(cost).toContainText('38.27')
})

test('a business user reading an approved quote sees the saved other fee without added casting rows', async ({ page }) => {
  const { writes } = await openQuote(page, false)
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('16.3')
  await expect(page.getByRole('heading', { name: '倒模费', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  expect(writes.filter(write => !write.endsWith('/recognition-view'))).toEqual([])
})

test('empty historical saved details do not fall back to recognition costs', async ({ page }) => {
  const { writes } = await openQuote(page, true, false, true)
  const formula = page.locator('[data-quote-cost-formula]')
  await expect(formula.getByText('采购成本', { exact: true }).locator('..')).toContainText('0.00')
  await expect(formula.locator('[data-quote-cost-item="倒模费"]')).toContainText('0.00')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(writes.filter(write => !write.endsWith('/recognition-view'))).toEqual([])
})

for (const scope of ['labor-fee-confirmations', 'supplier-contracts'] as const) {
  test(`${scope} retains its original casting fee initialization`, async ({ page }) => {
    const mutations: string[] = []
    const calculation = calculateQuoteCost('铜', { 材质: '铜', 款式: '手镯', 倒模重量: '16.3' }, [])
    await page.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (!['GET', 'HEAD'].includes(request.method())) mutations.push(path)
      if (path === '/api/auth/me') return route.fulfill({ json: { user: {
        unionId: 'shared-user', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }],
      } } })
      if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
      if (path === `/api/${scope}/shared-casting`) return route.fulfill({ json: {
        id: 'shared-casting', feishuRecordId: 'shared-casting', sku: '测试手镯', material: '铜', style: '手镯',
        quantity: '1', castingWeight: '16.3', laborType: '原始工费', laborStatus: '审核通过', contractStatus: '未下发',
        supplierName: '测试供应商', productImages: [], packagingImages: [], logoImages: [], cadImages: [],
        relatedQuoteId: null, recognitionResult: null, recognitionDetails: [],
      } })
      if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: false, rows: [], calculation } })
      return route.fulfill({ json: { records: [], comments: [], periods: [], active: null } })
    })
    await page.goto(`${scope === 'labor-fee-confirmations' ? '/labor-fee' : '/supplier-contracts'}/shared-casting`)
    const formula = page.locator('[data-quote-cost-formula]')
    await expect(formula.locator('[data-quote-cost-item="倒模费"]')).toContainText('6.52')
    await expect(formula.getByText('采购成本', { exact: true }).locator('..')).toContainText('6.78')
    expect(mutations).toEqual([])
  })
}
