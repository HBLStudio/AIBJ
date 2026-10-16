import { expect, test } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

test.beforeEach(async ({ page }) => {
  await mockEmptyQuoteComments(page)
  await page.route('**/api/workflow/next**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: null }) })
  })
})

const quoterUser = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: 'quoter@example.com',
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const castingRow = {
  id: 'e2e-casting-fee',
  groupKey: '倒模费',
  sourceType: 'custom',
  auxiliaryInfo: '倒模重量 × 0.4',
  unitPrice: '0.4',
  quantity: '9.2',
  subtotal: '3.68',
  note: '',
  fieldValues: { unitPrice: '0.4', quantity: '9.2', subtotal: '3.68' },
}

const stoneChainRow = {
  id: 'e2e-stone-chain-labor',
  groupKey: '石位链工费',
  sourceType: 'reference',
  auxiliaryInfo: '石头材质：锆石；石头形状：圆形；品质要求：普通品质；石头尺寸：3；长度：7.5；石头粒数：62',
  unitPrice: '32.98',
  quantity: '1',
  subtotal: '32.98',
  note: '',
  fieldValues: { unitPrice: '32.98', quantity: '1', subtotal: '32.98' },
}

const calculation = {
  ruleVersion: 'detail-totals-v1' as const,
  breakdown: {
    银值: 147.2, 金值: 0, 倒模费: 3.68, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 32.98, 利润: 0, 珍珠费: 0,
  },
  totals: { 工费合计: 36.66, 电镀费合计: 0, 石头成本合计: 0 },
  subtotal: 183.86,
  multiplier: 1.03,
  result: 189.3758,
  inputs: {
    material: 'S925',
    fields: { 材质: 'S925', 款式: '石位链-手链', 银价: '16', 倒模重量: '9.2' },
    rows: [castingRow, stoneChainRow],
  },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 石位链手链',
  style: '石位链-手链',
  customer: '测试客户',
  material: 'S925',
  amount: '¥189.38',
  status: '报价审核',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '石位链公式子项',
  salesperson: '测试业务员',
  salespersonUnionId: 'e2e-sales-union',
  recognitionStatus: '识别成功',
  recognitionStartedAt: '2026-09-01T08:59:00.000Z',
  recognitionCompletedAt: '2026-09-01T09:00:00.000Z',
  recognitionResult: null,
  recognitionDetails: [],
  canEdit: true,
  calculation,
}

async function mockStoneChainQuote(page: Parameters<typeof test>[0]['page']) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [castingRow, stoneChainRow], calculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
}

test('shows previously hidden S925 stone-chain formula chips including casting fee', async ({ page }) => {
  await mockStoneChainQuote(page)
  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.locator('#quote-product-info').getByLabel('半成品重量', { exact: true })).toBeVisible()

  const formula = page.locator('[data-quote-cost-formula]')
  for (const label of ['倒模费', '执抛费', '链条电镀费', '倒模电镀费', '焊接费', '半成品工费', '利润', '石位链工费']) {
    const chip = formula.locator(`[data-quote-cost-item="${label}"]`)
    await expect(chip).toBeVisible()
    await expect(chip).toHaveAttribute('aria-disabled', 'false')
  }
  await expect(formula.locator('[data-quote-cost-item="胚底费"]')).toHaveCount(0)
  await expect(formula.getByRole('button', { name: /3\.68\s*倒模费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /32\.98\s*石位链工费/ })).toBeVisible()

  await formula.locator('[data-quote-cost-item="倒模费"]').click()
  const castingDialog = page.getByRole('dialog', { name: '倒模费' })
  await expect(castingDialog).toBeVisible()
  await expect(castingDialog.getByText('倒模重量 × 0.4')).toBeVisible()
  await expect(castingDialog.locator('tbody tr').first().locator('input').first()).toHaveValue('3.68')
  await castingDialog.getByRole('button', { name: '关闭费用明细编辑' }).click()
  await expect(castingDialog).toBeHidden()

  await formula.locator('[data-quote-cost-item="执抛费"]').click()
  const polishDialog = page.getByRole('dialog', { name: '执抛费明细' })
  await expect(polishDialog).toBeVisible()
  await polishDialog.getByRole('button', { name: '关闭费用明细编辑' }).click()
  await expect(polishDialog).toBeHidden()
})
