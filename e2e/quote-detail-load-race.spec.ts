import { expect, test } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

const user = { user: { unionId: 'e2e-quoter-union', name: '测试报价员', enName: null, email: 'quoter@example.com', avatarUrl: null, roles: [{ code: 'quoter', name: '报价员' }] } }
const calculation = {
  ruleVersion: 'detail-totals-v1' as const,
  breakdown: { 银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0, 镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0, 配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0, 基础工费: 0, 补口费: 0 },
  totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 0 }, subtotal: 0, multiplier: 1, result: 0,
  inputs: { material: '铜', fields: { 材质: '铜', 款式: '耳钉' }, rows: [] },
}

test.beforeEach(async ({ page }) => { await mockEmptyQuoteComments(page) })

test('does not allow fee edits until the saved detail rows have loaded', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: user }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/workflow/next**', (route) => route.fulfill({ json: { recordId: null } }))
  await page.route('**/api/quotes/e2e-local-001', (route) => route.fulfill({ json: {
    feishuRecordId: 'e2e-quote-001', localId: 'e2e-local-001', item: '明细加载竞态', style: '耳钉', customer: '测试客户', material: '铜',
    amount: '¥0.00', status: '业务确认', image: null, images: [], submittedAt: '2026-10-20T00:00:00.000Z', description: '明细加载竞态',
    salesperson: '测试业务员', salespersonUnionId: 'e2e-sales-union', recognitionStatus: '识别成功', recognitionStartedAt: null,
    recognitionCompletedAt: null, recognitionResult: null, recognitionDetails: [], canEdit: true, calculation,
  } }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', (route) => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false,
    showSilverPrice: false, showGoldPrice: false, canManageSilverPrice: false,
  } }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', (route) => route.fulfill({ json: { records: [] } }))

  let releaseRows!: () => void
  let markRowsPending!: () => void
  const rowsPending = new Promise<void>((resolve) => { markRowsPending = resolve })
  const rowsGate = new Promise<void>((resolve) => { releaseRows = resolve })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => {
    markRowsPending()
    await rowsGate
    await route.fulfill({ json: { initialized: true, rows: [], calculation } })
  })

  await page.goto('/quotes/e2e-local-001')
  await rowsPending
  const fee = page.locator('[data-quote-cost-formula] [data-quote-cost-item="倒模电镀费"]')
  // Before loading, the formula is a static preview with no editing handler.
  await fee.click()
  await expect(page.getByRole('dialog', { name: '倒模电镀费明细' })).toHaveCount(0)
  releaseRows()
  await expect(page.locator('button[data-quote-cost-item="倒模电镀费"]')).toBeEnabled()
  await fee.click()
  await expect(page.getByRole('dialog', { name: '倒模电镀费明细' })).toBeVisible()
})
