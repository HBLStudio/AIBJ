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

const calculation = {
  ruleVersion: 'metal-value-v2' as const,
  breakdown: {
    银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0.10, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
  },
  subtotal: 0.10,
  multiplier: 1,
  result: 0.10,
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 多石头戒指',
  style: '戒指',
  customer: '测试客户',
  material: 'S925',
  amount: '¥0.10',
  status: '报价审核',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '公式悬停滚动石头明细',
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

const auxiliaryInfo = '石头材质：锆石；石头形状：长方倒角车平；规格：1.5*3mm；石头等级：5A；颜色：白色；切工：车平；备注说明：用于撑开悬停预览高度'

function stoneRow(id: string, index: number) {
  return {
    id,
    groupKey: '石头明细',
    sourceType: 'reference',
    referenceBusinessId: `ST-0000${index}`,
    referenceCategory: '石头表',
    auxiliaryInfo,
    unitPrice: '0.05',
    quantity: '1',
    subtotal: '0.05',
    note: `石头明细${index}`,
    fieldValues: { unitPrice: '0.05', quantity: '1', subtotal: '0.05' },
  }
}

test('keeps formula hover preview open so later stone rows can be scrolled into view', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [stoneRow('e2e-stone-1', 1), stoneRow('e2e-stone-2', 2)] }),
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
  const stoneCost = page.getByRole('button', { name: /石头成本/ })
  await stoneCost.hover()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toContainText('石头成本明细')
  await expect(tooltip).toContainText('#1 石头明细')
  await tooltip.hover()
  const list = page.locator('[data-formula-preview-list]')
  await expect(list).toBeVisible()
  await expect.poll(async () => list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect.poll(async () => list.evaluate((element) => {
    const item = [...element.querySelectorAll('div')].find((node) => node.textContent?.includes('#2 石头明细'))
    if (!(item instanceof HTMLElement)) return false
    const parent = element.getBoundingClientRect()
    const rect = item.getBoundingClientRect()
    return rect.top >= parent.top - 1 && rect.bottom <= parent.bottom + 1
  })).toBe(true)
  await expect(tooltip).toBeVisible()
})

test('opens the plate-fee editor from the formula totals chip', async ({ page }) => {
  const plateRow = {
    id: 'e2e-plate-fee',
    groupKey: '版费',
    sourceType: 'custom',
    auxiliaryInfo: '规格：戒指',
    unitPrice: '250',
    quantity: '',
    subtotal: '',
    note: '',
    fieldValues: { unitPrice: '250' },
  }
  const plateCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 石头成本: 0, 版费: 250 },
    subtotal: 0,
    result: 0,
    totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 0 },
    inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [plateRow] },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, amount: '¥0.00', calculation: plateCalculation }) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [plateRow], calculation: plateCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: plateCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const plateFee = page.locator('[data-quote-cost-totals] [data-quote-cost-item="版费"]')
  await expect(plateFee).toBeVisible()
  await expect(plateFee).toHaveText(/250\.00/)
  await plateFee.hover()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toContainText('版费明细')
  await expect(tooltip).toContainText('规格：戒指')
  await expect(tooltip).toContainText('小计：250')
  await plateFee.click()
  const dialog = page.getByRole('dialog', { name: '版费明细' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('规格', { exact: true })).toBeVisible()
  await expect(dialog.locator('thead').getByText('小计', { exact: true })).toBeVisible()
  await expect(dialog.locator('thead').getByText('版费', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '从参考表添加版费明细' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '关闭费用明细编辑' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(plateFee).toBeFocused()
})

test('marks a plate-fee subtotal that overrides the queried catalog amount', async ({ page }) => {
  const plateRow = {
    id: 'e2e-plate-fee-override',
    groupKey: '版费',
    sourceType: 'reference',
    referenceBusinessId: 'BF-0001',
    referenceCategory: '版费表',
    auxiliaryInfo: '规格：戒指',
    unitPrice: '250',
    quantity: '1',
    subtotal: '500',
    note: '',
    fieldValues: { unitPrice: '250', quantity: '1', subtotal: '500' },
    referenceSnapshot: { fields: { 规格: '戒指', 版费: 250 } },
  }
  const plateCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 石头成本: 0, 版费: 500 },
    subtotal: 0,
    result: 0,
    totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 0 },
    inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [plateRow] },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, amount: '¥0.00', calculation: plateCalculation }) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [plateRow], calculation: plateCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: plateCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.locator('[data-quote-cost-totals] [data-quote-cost-item="版费"]').click()
  const dialog = page.getByRole('dialog', { name: '版费明细' })
  await expect(dialog).toBeVisible()
  const hint = dialog.getByLabel('小计已手动修改，不是系统查询结果。自动计算值：250')
  await expect(hint).toBeVisible()
  await hint.hover()
  await expect(hint).toHaveAttribute('title', '小计已手动修改，不是系统查询结果。自动计算值：250')
})

test('shows plate-fee catalog 规格(g&pcs) in the specification column', async ({ page }) => {
  const spec = '倒模重量0(含)-4(含)石头数量0(含)-30不含'
  const plateRow = {
    id: 'e2e-plate-fee-spec',
    groupKey: '版费',
    sourceType: 'reference',
    referenceBusinessId: 'BF-0007',
    referenceCategory: '版费表',
    auxiliaryInfo: '',
    unitPrice: '250',
    quantity: '1',
    subtotal: '',
    note: '',
    fieldValues: { unitPrice: '250' },
    referenceSnapshot: { fields: { '规格(g&pcs)': spec, '版费(CNY)': 250, 款式: ['戒指'] } },
  }
  const plateCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 石头成本: 0, 版费: 250 },
    subtotal: 0,
    result: 0,
    totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 0 },
    inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [plateRow] },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, amount: '¥0.00', calculation: plateCalculation }) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [plateRow], calculation: plateCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: plateCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.locator('[data-quote-cost-totals] [data-quote-cost-item="版费"]').click()
  const dialog = page.getByRole('dialog', { name: '版费明细' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(`规格：${spec}`)).toBeVisible()
  await expect(dialog.getByText('—', { exact: true })).toHaveCount(0)
})
