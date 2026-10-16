import { expect, test } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

test.beforeEach(async ({ page }) => {
  await mockEmptyQuoteComments(page)
})

const adminUser = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

const calculation = {
  ruleVersion: 'metal-value-v2' as const,
  breakdown: {
    银值: 136.5, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
  },
  subtotal: 136.5,
  multiplier: 1,
  result: 136.5,
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指', 银价: '16' }, rows: [] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 审核通过戒指',
  style: '戒指',
  customer: 'Luca',
  material: 'S925',
  amount: '¥136.50',
  status: '审核通过',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '审核通过银价冻结',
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

const frozenPricing = {
  semiFinishedWeight: '',
  silverPrice: '16',
  silverPriceSource: 'auto',
  silverPriceFollowsActive: false,
  goldPrice: '',
  quoteQuantity: '10',
  links: [],
  activeSilverPrice: { id: 'active', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null },
  calculation,
  canEdit: true,
  canEditLinks: true,
  canEditGoldPrice: true,
  canEditSilverPrice: true,
  showLinks: true,
  showSemiFinishedWeight: false,
  showSilverPrice: true,
  showGoldPrice: false,
  canManageSilverPrice: true,
}

async function openApprovedQuote(page: import('@playwright/test').Page) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(adminUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(frozenPricing),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
}

test('keeps the approved quote silver price when the live automatic price has changed', async ({ page }) => {
  await openApprovedQuote(page)
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByText('自动', { exact: true })).toBeVisible()
  await expect(productInfo.getByLabel('银价', { exact: true })).toHaveValue('16')
  await expect(productInfo.getByLabel('银价', { exact: true })).not.toHaveValue('15.000000')
})

test('does not apply a new live silver price to an approved quote', async ({ page }) => {
  await openApprovedQuote(page)
  await page.route('**/api/silver-prices', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'new', price: '15', effective_at: '2026-09-11T06:00:00.000Z', ended_at: null }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        active: { id: 'active', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null },
        periods: [{ id: 'active', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null, created_by_name: '黄彬琳' }],
      }),
    })
  })

  const productInfo = page.locator('#quote-product-info')
  await productInfo.getByRole('button', { name: '管理银价' }).click()
  const dialog = page.getByRole('dialog', { name: '银价管理' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('columnheader', { name: '修改人' })).toBeVisible()
  await expect(dialog.getByRole('cell', { name: '黄彬琳' })).toBeVisible()
  await dialog.getByPlaceholder('请输入银价').fill('15')
  await dialog.getByRole('button', { name: '确认生效' }).click()
  await dialog.getByRole('button', { name: '关闭银价管理' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(productInfo.getByLabel('银价', { exact: true })).toHaveValue('16')
})
