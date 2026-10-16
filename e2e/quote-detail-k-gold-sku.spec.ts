import { expect, test } from '@playwright/test'
import { selectFieldValue } from './fieldSelect'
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

const calculation = {
  ruleVersion: 'detail-totals-v1' as const,
  breakdown: {
    银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0, 基础工费: 0, 补口费: 0,
  },
  subtotal: 0,
  multiplier: 1,
  result: 0,
  inputs: { material: '18K', fields: { 材质: '18K', 款式: '素链-项链', 足金金价: '500', SKU: 'WRONG-SKU' }, rows: [] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 上架款K金素链',
  style: '素链-项链',
  customer: '测试客户',
  sku: 'WRONG-SKU',
  material: '18K',
  amount: '¥0.00',
  status: '报价审核',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: 'SKU 匹配失败的素链',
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

const catalogRecord = {
  businessId: 'KGSL-0001',
  fields: [
    { label: 'SKU', value: 'FC01-G-0.7-16' },
    { label: '确认工费', value: '30' },
    { label: '电镀费', value: '' },
    { label: '预估金重', value: '0.5' },
    { label: '损耗', value: '1.03' },
    { label: '补口费/克', value: '5.4' },
    { label: '材质', value: '18K' },
  ],
  images: [],
}

async function mockQuoteDetail(page: import('@playwright/test').Page, quote = quotePayload) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quote) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [], calculation }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '500', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: true, canEditSilverPrice: true, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: false,
    showGoldPrice: true, canManageSilverPrice: true,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      category: '上架款K金素链',
      records: [catalogRecord],
      page: 1,
      pageSize: 30,
      total: 1,
      columns: ['SKU', '确认工费', '电镀费', '预估金重', '损耗', '补口费/克', '材质'],
      availableColumns: ['SKU', '确认工费', '电镀费', '预估金重', '损耗', '补口费/克', '材质'],
      filterFields: [{ label: '材质', type: 'select', options: ['18K'] }],
      hiddenColumns: [],
    }),
  }))
}

test('lets a quoter pick an 上架款K金素链 row and only persists it after save', async ({ page }) => {
  let patchBody: Record<string, unknown> | null = null
  await mockQuoteDetail(page)
  await page.unroute('**/api/quotes/e2e-local-001')
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        ...quotePayload,
        sku: 'FC01-G-0.7-16',
        calculation: {
          ...calculation,
          inputs: {
            material: '18K',
            fields: {
              材质: '18K',
              款式: '素链-项链',
              足金金价: '500',
              SKU: 'FC01-G-0.7-16',
              跳过确认工费: true,
              上架款K金素链: { businessId: 'KGSL-0001', sku: 'FC01-G-0.7-16', 确认工费: 30, 电镀费: 0, 预估金重: 0.5, 损耗: 1.03, '补口费/克': 5.4 },
              倒模重量: '0.5',
            },
            rows: [],
          },
        },
      }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes/e2e-local-001')
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByRole('textbox', { name: 'SKU', exact: true })).toHaveValue('WRONG-SKU')
  await productInfo.getByRole('button', { name: '选择上架款K金素链' }).click()
  const dialog = page.getByRole('dialog', { name: '选择上架款K金素链' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('搜索参考记录')).toBeVisible()
  await expect(dialog.getByRole('columnheader', { name: /SKU/ })).toBeVisible()
  await dialog.getByRole('row', { name: '选择KGSL-0001' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(productInfo.getByRole('textbox', { name: 'SKU', exact: true })).toHaveValue('FC01-G-0.7-16')
  await expect(page.locator('[data-quote-cost-item="基础工费"]')).toBeVisible()
  await expect(page.getByRole('button', { name: '添加明细' })).toHaveCount(0)

  await page.reload()
  await expect(productInfo.getByRole('textbox', { name: 'SKU', exact: true })).toHaveValue('WRONG-SKU')
  expect(patchBody).toBeNull()

  await productInfo.getByRole('button', { name: '选择上架款K金素链' }).click()
  await page.getByRole('dialog', { name: '选择上架款K金素链' }).getByRole('row', { name: '选择KGSL-0001' }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(patchBody).toMatchObject({
    sku: 'FC01-G-0.7-16',
    castingWeight: '0.5',
    kGoldPlainChainBusinessId: 'KGSL-0001',
  })
})

test('hides the catalog select unless the quote is a gold 素链', async ({ page }) => {
  const studQuote = {
    ...quotePayload,
    item: 'E2E 耳钉',
    style: '耳钉',
    material: 'S925',
    sku: '',
    description: 'S925 耳钉不应出现上架款选择',
    calculation: {
      ...calculation,
      inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '耳钉' }, rows: [] },
    },
  }
  await mockQuoteDetail(page, studQuote)
  await page.goto('/quotes/e2e-local-001')
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByRole('button', { name: '选择上架款K金素链' })).toHaveCount(0)
  await selectFieldValue(productInfo.getByRole('combobox', { name: '材质' }), '18K')
  await expect(productInfo.getByRole('button', { name: '选择上架款K金素链' })).toHaveCount(0)
  await selectFieldValue(productInfo.getByRole('combobox', { name: '款式' }), '素链-项链')
  await expect(productInfo.getByRole('button', { name: '选择上架款K金素链' })).toBeVisible()
})
