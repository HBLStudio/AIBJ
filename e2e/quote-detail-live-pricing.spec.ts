import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { mockEmptyQuoteComments } from './mockComments'

test('updates uninitialized gold pricing while typing, after save, and after reopening', async ({ page }) => {
  let savedGoldPrice = ''
  let savedWeight = '3'
  let pricingWrites = 0
  let detailWrites = 0
  const rows = [
    { id: 'setting', groupKey: '镶工费', sourceType: 'custom', unitPrice: '55', quantity: '1', subtotal: '', auxiliaryInfo: '', note: '' },
    { id: 'blank', groupKey: '胚底费', sourceType: 'custom', unitPrice: '95', quantity: '1', subtotal: '', auxiliaryInfo: '', note: '' },
  ]
  const recognition = () => JSON.stringify({ 倒模重量: `${savedWeight}g`, 规格: '美码：7.25码', 品质要求: '高品质' })
  const calculation = () => calculateQuoteCost('14K', { 材质: '14K', 款式: '戒指', 足金金价: savedGoldPrice, 识别结果: recognition() }, rows)
  const quote = () => ({
    feishuRecordId: 'e2e-live-gold', localId: 'e2e-live-gold-local', item: '14K 戒指',
    material: '14K', style: '戒指', customer: '测试客户', status: '报价审核', amount: '', image: null, images: [],
    submittedAt: '', description: '金价实时预览回归', salesperson: '测试业务员', salespersonUnionId: 'e2e-sales-union',
    recognitionResult: recognition(), canEdit: true, calculation: calculation(),
  })
  await mockEmptyQuoteComments(page)
  await page.route('**/api/auth/me', route => route.fulfill({ json: {
    user: { unionId: 'e2e-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] },
  } }))
  await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/workflow/next**', route => route.fulfill({ json: { recordId: null } }))
  await page.route('**/api/quotes/e2e-live-gold/operation-records**', route => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/e2e-live-gold', async route => {
    if (route.request().method() === 'PATCH') savedWeight = String(route.request().postDataJSON().castingWeight ?? savedWeight)
    await route.fulfill({ json: quote() })
  })
  await page.route('**/api/quotes/e2e-live-gold/detail-rows**', async route => {
    if (route.request().method() === 'PUT') detailWrites += 1
    await route.fulfill({ json: { initialized: false, rows, calculation: calculation() } })
  })
  await page.route('**/api/quotes/e2e-live-gold/pricing-inputs**', async route => {
    if (route.request().method() === 'PUT') {
      pricingWrites += 1
      savedGoldPrice = String(route.request().postDataJSON().goldPrice)
    }
    await route.fulfill({ json: {
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: savedGoldPrice,
      quoteQuantity: '', links: [], activeSilverPrice: null, calculation: calculation(), canEdit: true,
      canEditGoldPrice: true, canEditLinks: true, showLinks: true, showSemiFinishedWeight: false,
      showSilverPrice: false, showGoldPrice: true, canManageSilverPrice: false,
    } })
  })

  await page.goto('/quotes/e2e-live-gold')
  const formula = page.locator('[data-quote-cost-formula]')
  const cost = formula.getByText('采购成本', { exact: true }).locator('..')
  const gold = formula.locator('[data-quote-cost-item="金值"]')
  const save = page.getByRole('button', { name: '保存', exact: true })
  await expect(cost).toContainText('154.50')
  await expect(save).toBeDisabled()
  await page.getByLabel('足金金价', { exact: true }).fill('896')
  await expect(gold).toContainText('1760.37')
  await expect(cost).toContainText('1910.37')
  await expect(formula.locator('[data-quote-cost-item="镶工费"]')).toContainText('55.00')
  await expect(formula.locator('[data-quote-cost-item="胚底费"]')).toContainText('95.00')
  expect(pricingWrites).toBe(0)
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  await expect(save).toBeDisabled()
  await expect(cost).toContainText('1910.37')
  expect(savedGoldPrice).toBe('896')
  expect(pricingWrites).toBe(1)
  expect(detailWrites).toBe(0)

  await page.reload()
  await expect(page.getByLabel('足金金价', { exact: true })).toHaveValue('896')
  await expect(cost).toContainText('1910.37')
  await page.getByLabel('倒模重量', { exact: true }).fill('4')
  await expect(gold).toContainText('2347.16')
  await expect(cost).toContainText('2497.16')
  await expect(formula.locator('[data-quote-cost-item="镶工费"]')).toContainText('55.00')
  await expect(formula.locator('[data-quote-cost-item="胚底费"]')).toContainText('95.00')
  await save.click()
  await expect(save).toBeDisabled()
  await expect(cost).toContainText('2497.16')
  await page.reload()
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('4')
  await expect(cost).toContainText('2497.16')
})
