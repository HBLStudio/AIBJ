import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost, calculateCastingWeight } from '../shared/quote-calculation'
import { readQuoteCastingWeight } from '../shared/quote-casting-weight'

// Reproduce BJ202611090231 using its weight, gold price and saved detail amounts.
// Customer, people and attachments are deliberately synthetic.
async function mockQuote(page: Page, initialWeight?: string, editable = true) {
  let currentWeight = initialWeight
  let customer = '重量核对测试客户'
  let rejectSave = false
  let goldPrice = '899'
  const writes: string[] = []
  const patches: Record<string, unknown>[] = []
  const rows = [
    { id: 'blank', groupKey: '胚底费', sourceType: 'custom', unitPrice: '85', quantity: '1', subtotal: '', auxiliaryInfo: '', note: '' },
    { id: 'setting', groupKey: '镶工费', sourceType: 'custom', unitPrice: '12', quantity: '1', subtotal: '', auxiliaryInfo: '', note: '' },
    { id: 'other', groupKey: '其他费', sourceType: 'custom', unitPrice: '25', quantity: '1', subtotal: '', auxiliaryInfo: '', note: '' },
    { id: 'plate', groupKey: '版费', sourceType: 'custom', unitPrice: '', quantity: '1', subtotal: '80', auxiliaryInfo: '', note: '' },
  ]
  const fields = () => ({
    材质: '10K', 款式: '戒指', 足金金价: goldPrice, 半成品重量: '0',
    识别结果: '{"倒模重量":"2.0g以内","规格":"日本码：15号","品质要求":"普通品质"}',
    ...(currentWeight === undefined ? {} : { 倒模重量: currentWeight }),
  })
  const calculation = () => calculateQuoteCost('10K', fields(), rows)
  const quote = () => ({
    businessId: 'BJ202611090231', localId: 'weight-consistency-local', feishuRecordId: 'weight-consistency',
    item: '倒模重量一致性戒指', material: '10K', style: '戒指', sku: 'WEIGHT-TEST', customer,
    status: '审核通过', submittedAt: '', description: '重量约控制在2.0克以内，请确认具体重量',
    image: null, images: [], recognitionResult: fields().识别结果, recognitionDetails: [],
    // The actual API exposes recognized source text even without a saved top-level weight.
    castingWeight: currentWeight ?? '2.0g以内',
    amount: `¥ ${calculation().result.toFixed(2)}`, purchaseCost: calculation().result.toFixed(2),
    totalWeight: String(calculateCastingWeight(fields())), canEdit: editable, calculation: calculation(),
  })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'weight-test-user', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }],
    } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === '/api/quotes/BJ202611090231') {
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON() as Record<string, unknown>
        writes.push('product')
        patches.push(body)
        if (rejectSave) return route.fulfill({ status: 400, json: { error: 'quote_casting_weight_invalid' } })
        if (Object.hasOwn(body, 'castingWeight')) currentWeight = String(body.castingWeight)
        if (Object.hasOwn(body, 'customer')) customer = String(body.customer)
      }
      return route.fulfill({ json: quote() })
    }
    if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows, calculation: calculation() } })
    if (path.endsWith('/pricing-inputs')) {
      if (request.method() === 'PUT') {
        writes.push('pricing')
        // The server validates saved product weight, not the unsaved browser overlay.
        if (readQuoteCastingWeight(fields()) === null) return route.fulfill({ status: 400, json: { error: 'quote_casting_weight_invalid' } })
        goldPrice = String(request.postDataJSON().goldPrice ?? goldPrice)
      }
      return route.fulfill({ json: {
      semiFinishedWeight: '0', silverPrice: '', silverPriceSource: 'auto', goldPrice,
      quoteQuantity: '', links: [], activeSilverPrice: null, calculation: calculation(), canEdit: editable,
      canEditGoldPrice: editable, canEditLinks: editable, showLinks: editable, showSemiFinishedWeight: false,
      showSilverPrice: false, showGoldPrice: true, canManageSilverPrice: false,
    } })
    }
    if (path === '/api/quotes') return route.fulfill({ json: {
      quotes: [quote()], total: 1, summary: { all: 1, approved: 1, businessConfirmation: 0, quoteReview: 0, returned: 0 },
    } })
    return route.fulfill({ json: { records: [], comments: [], periods: [], active: null, recordId: null } })
  })
  await page.goto('/quotes/BJ202611090231')
  const weight = page.getByLabel('倒模重量', { exact: true })
  const save = page.getByRole('button', { name: '保存', exact: true })
  const cost = page.locator('[data-quote-cost-formula]').getByText('采购成本', { exact: true }).locator('..')
  const warning = page.locator('#quote-product-info').getByRole('alert').filter({ hasText: '倒模重量' })
  return { weight, save, cost, warning, patches, writes, rejectNextSave: () => { rejectSave = true } }
}

test('corrected weight and pending gold price save weight before validating pricing', async ({ page }) => {
  const { weight, save, cost, patches, writes } = await mockQuote(page)
  await expect(weight).toHaveValue('2.0g以内')
  await weight.fill('2.0')
  const goldPrice = page.getByLabel('足金金价', { exact: true })
  await goldPrice.fill('900')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(save).toBeDisabled()
  expect(writes).toEqual(['product', 'pricing'])
  expect(patches).toEqual([{ castingWeight: '2.0' }])
  await expect(goldPrice).toHaveValue('900')
  await expect(cost).toContainText('981.14')
  await page.reload()
  await expect(weight).toHaveValue('2.0')
  await expect(goldPrice).toHaveValue('900')
  await expect(cost).toContainText('981.14')
  await expect(save).toBeDisabled()
})

test('invalid recognized weight stays visible without inflating cost and saves confirmed weight as a change', async ({ page }, testInfo) => {
  const { weight, save, cost, warning, patches } = await mockQuote(page)
  await expect(cost).toContainText('125.66')
  await expect(cost).not.toContainText('980.19')
  await expect(weight).toHaveValue('2.0g以内')
  await expect(warning).toContainText('2.0g以内')
  await expect(warning).toContainText('确认')
  await expect(weight).toHaveAttribute('aria-invalid', 'true')
  await expect(save).toBeDisabled()
  expect(patches).toEqual([])
  await page.screenshot({ path: testInfo.outputPath('invalid-weight-visible.png'), fullPage: true })
  await weight.fill('2.0')
  await expect(warning).toHaveCount(0)
  await expect(cost).toContainText('980.19')
  await expect(save).toBeEnabled()
  await expect(page.getByRole('status', { name: '保存状态' })).toContainText('有未保存修改')
  await save.click()
  await expect(save).toBeDisabled()
  expect(patches).toEqual([{ castingWeight: '2.0' }])
  await page.reload()
  await expect(weight).toHaveValue('2.0')
  await expect(cost).toContainText('980.19')
  await expect(warning).toHaveCount(0)
  await expect(save).toBeDisabled()
  await page.goto('/quotes')
  const row = page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: '选择报价 BJ202611090231', exact: true }) })
  await expect(row).toContainText('980.19')
  const weightColumn = await page.getByRole('columnheader').evaluateAll(headers => headers.findIndex(header => header.textContent?.includes('总重')))
  expect(weightColumn).toBeGreaterThanOrEqual(0)
  await expect(row.getByRole('cell').nth(weightColumn)).toHaveText('2')
})

for (const initial of ['-2g', '1-2g']) {
  test(`invalid current weight ${initial} is preserved for confirmation`, async ({ page }) => {
    const { weight, warning, cost, save, patches } = await mockQuote(page, initial)
    await expect(weight).toHaveValue(initial)
    await expect(warning).toContainText(initial)
    await expect(cost).toContainText('125.66')
    await expect(save).toBeDisabled()
    expect(patches).toEqual([])
  })
}

for (const initial of ['0', '']) {
  test(`explicit ${initial === '' ? 'clearing' : 'zero'} overrides invalid recognition on open and after save`, async ({ page }) => {
    const { weight, warning, cost, save, patches } = await mockQuote(page, initial)
    await expect(weight).toHaveValue(initial)
    await expect(warning).toHaveCount(0)
    await expect(cost).toContainText('125.66')
    await expect(save).toBeDisabled()
    await page.getByLabel('客户名称', { exact: true }).fill('只改客户')
    await save.click()
    await expect(save).toBeDisabled()
    expect(patches).toEqual([{ customer: '只改客户' }])
    await page.reload()
    await expect(weight).toHaveValue(initial)
    await expect(warning).toHaveCount(0)
    await expect(cost).toContainText('125.66')
  })
}

test('read-only invalid weight shows original text and confirmation warning', async ({ page }) => {
  const { weight, warning, cost, save, patches } = await mockQuote(page, '2.0g以内', false)
  await expect(weight).toHaveValue('2.0g以内')
  await expect(weight).toHaveAttribute('readonly', '')
  await expect(warning).toContainText('2.0g以内')
  await expect(cost).toContainText('125.66')
  await expect(save).toHaveCount(0)
  expect(patches).toEqual([])
})

test('rejected invalid weight save explains correction and retains unsaved changes', async ({ page }) => {
  const { weight, warning, cost, save, patches, rejectNextSave } = await mockQuote(page)
  await expect(warning).toContainText('2.0g以内')
  await page.getByLabel('客户名称', { exact: true }).fill('待保存客户')
  rejectNextSave()
  await save.click()
  await expect(page.getByRole('alert').filter({ hasText: '倒模重量必须是明确的非负数字' })).toBeVisible()
  await expect(save).toBeEnabled()
  await expect(weight).toHaveValue('2.0g以内')
  await expect(warning).toBeVisible()
  await expect(cost).toContainText('125.66')
  await expect(page.getByRole('status', { name: '保存状态' })).toContainText('保存未完成')
  expect(patches).toEqual([{ customer: '待保存客户' }])
})

for (const scope of ['labor-fee-confirmations', 'supplier-contracts'] as const) {
  test(`${scope} does not turn a range or negative text into a pricing weight`, async ({ page }) => {
    let currentWeight = '3g'
    const writes: string[] = []
    const calculation = () => calculateQuoteCost('S925', { 材质: 'S925', 款式: '戒指', 银价: '13.5', 倒模重量: currentWeight }, [])
    await page.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (!['GET', 'HEAD'].includes(request.method())) writes.push(path)
      if (path === '/api/auth/me') return route.fulfill({ json: { user: {
        unionId: 'weight-consumer', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }],
      } } })
      if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
      if (path === `/api/${scope}/weight-consumer`) return route.fulfill({ json: {
        id: 'weight-consumer', feishuRecordId: 'weight-consumer', sku: '重量消费边界', material: 'S925', style: '戒指',
        quantity: '1', castingWeight: currentWeight, silverPrice: '13.5', laborType: '原始工费', laborStatus: '审核通过',
        contractStatus: '未下发', supplierName: '测试供应商', productImages: [], packagingImages: [], logoImages: [], cadImages: [],
        relatedQuoteId: null, recognitionResult: null, recognitionDetails: [],
      } })
      if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [], calculation: calculation() } })
      return route.fulfill({ json: { records: [], comments: [], periods: [], active: null } })
    })
    for (const value of ['3g', '2.0g以内', '1-2g', '-2g', '0', '', '2.5000克']) {
      currentWeight = value
      await page.goto(`${scope === 'labor-fee-confirmations' ? '/labor-fee' : '/supplier-contracts'}/weight-consumer`)
      const silver = page.locator('[data-quote-cost-formula] [data-quote-cost-item="银值"]')
      await expect(silver).toContainText(value === '3g' ? '40.50' : value === '2.5000克' ? '33.75' : '0.00')
    }
    expect(writes).toEqual([])
  })
}
