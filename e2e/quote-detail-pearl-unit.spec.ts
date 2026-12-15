import { expect, test } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

test.beforeEach(async ({ page }) => {
  await mockEmptyQuoteComments(page)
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

const pearlRow = {
  id: 'e2e-pearl-1',
  groupKey: '珍珠费',
  sourceType: 'reference',
  referenceBusinessId: 'P-100',
  referenceCategory: '珍珠费表',
  auxiliaryInfo: '新库存SKU：P-100\n商品名：淡水珍珠 6mm',
  unitPrice: '1.25',
  quantity: '4',
  subtotal: '',
  note: '',
  fieldValues: { unit: '颗', quantity: '4', unitPrice: '1.25', length: '2.5' },
  referenceSnapshot: { fields: { 新库存SKU: 'P-100', 商品名: '淡水珍珠 6mm', 每颗单价: 1.25, 每厘米单价: 8.5 } },
}

const calculation = {
  ruleVersion: 'detail-totals-v1' as const,
  breakdown: {
    银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 5,
  },
  totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 0 },
  subtotal: 5,
  multiplier: 1.04,
  result: 5.2,
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [pearlRow] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 珍珠戒指',
  style: '戒指',
  customer: '测试客户',
  material: 'S925',
  amount: '¥5.20',
  status: '报价审核',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '珍珠费单位切换',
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

test('toggles pearl pricing between piece and centimeter without converting measures', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [pearlRow], calculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.locator('[data-quote-cost-item="珍珠费"]').click()
  const dialog = page.getByRole('dialog', { name: '珍珠费明细' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('thead').getByText('辅助信息', { exact: true })).toBeVisible()
  await expect(dialog.locator('thead').getByText('规格', { exact: true })).toHaveCount(0)
  await expect(dialog.locator('thead').getByText('单位', { exact: true })).toBeVisible()
  await expect(dialog.locator('thead').getByText('数量', { exact: true })).toBeVisible()
  await expect(dialog.locator('thead').getByText('长度', { exact: true })).toBeVisible()

  const pieceToggle = dialog.getByRole('button', { name: '切换为PCS' })
  const lengthToggle = dialog.getByRole('button', { name: '切换为CM' })
  const numbers = dialog.locator('tbody').getByRole('spinbutton')
  await expect(pieceToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(numbers).toHaveCount(3)
  await expect(numbers.nth(0)).toHaveValue('1.25')
  await expect(numbers.nth(1)).toHaveValue('4')
  await expect(numbers.nth(2)).toHaveValue('5')
  await expect(dialog.locator('tbody td').filter({ hasText: /^—$/ })).toHaveCount(1)

  await lengthToggle.click()
  await expect(lengthToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(numbers.nth(0)).toHaveValue('8.5')
  await expect(numbers.nth(1)).toHaveValue('2.5')
  await expect(numbers.nth(2)).toHaveValue('21.25')
  await expect(dialog.locator('tbody input[value="4"]')).toHaveCount(0)
})

test('rounds pearl catalog prices and keeps the centimeter rate after switching units', async ({ page }) => {
  const emptyCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 珍珠费: 0 },
    subtotal: 0,
    result: 0,
    inputs: { ...calculation.inputs, rows: [] },
  }
  const emptyQuote = {
    ...quotePayload,
    amount: '¥0.00',
    calculation: emptyCalculation,
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptyQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [], calculation: emptyCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: emptyCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      category: '珍珠费表',
      records: [{
        businessId: 'PP24-5A-7-7.5',
        fields: [
          { label: '新库存SKU', value: 'PP24-5A-7-7.5' },
          { label: '商品名', value: '5A 近圆淡水珍珠' },
          { label: '整条单价', value: '160' },
          { label: '每颗单价', value: '3.68' },
          { label: '每厘米单价', value: '5.11111111111111' },
        ],
        images: [],
      }],
      page: 1,
      pageSize: 30,
      total: 1,
      columns: ['新库存SKU', '商品名', '整条单价', '每颗单价', '每厘米单价'],
      availableColumns: ['新库存SKU', '商品名', '整条单价', '每颗单价', '每厘米单价'],
      filterFields: [],
      hiddenColumns: [],
    }),
  }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.locator('[data-quote-cost-item="珍珠费"]').click()
  const dialog = page.getByRole('dialog', { name: '珍珠费明细' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '从参考表添加珍珠费' }).click()
  const picker = page.getByRole('dialog', { name: '添加珍珠费明细' })
  await expect(picker).toBeVisible()
  await expect(picker.getByText('5.11111111111111')).toHaveCount(0)
  await expect(picker.getByRole('cell', { name: '5.11', exact: true })).toBeVisible()
  await expect(picker.getByRole('cell', { name: '3.68', exact: true })).toBeVisible()
  await picker.getByRole('row', { name: '选择PP24-5A-7-7.5' }).click()
  await picker.getByRole('button', { name: '添加已选参考记录' }).click()
  await expect(picker).toBeHidden()

  const numbers = dialog.locator('tbody').getByRole('spinbutton')
  await expect(numbers.nth(0)).toHaveValue('3.68')
  await dialog.getByRole('button', { name: '切换为CM' }).click()
  await expect(dialog.getByRole('button', { name: '切换为CM' })).toHaveAttribute('aria-pressed', 'true')
  await expect(numbers.nth(0)).toHaveValue('5.11')
})
