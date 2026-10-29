import { expect, test, type Page } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

for (const useBusinessId of [false, true]) {
test.describe(useBusinessId ? 'business IDs' : 'legacy IDs', () => {
const calculation = {
  ruleVersion: 'metal-value-v2' as const,
  breakdown: {
    银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
  },
  subtotal: 0,
  multiplier: 1,
  result: 0,
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [] },
}

const salesUser = {
  user: {
    unionId: 'e2e-sales-union',
    name: '测试业务员',
    enName: null,
    email: 'sales@example.com',
    avatarUrl: null,
    roles: [{ code: 'sales', name: '业务员' }],
  },
}

const quoterUser = {
  user: {
    ...salesUser.user,
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    email: 'quoter@example.com',
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const bossUser = {
  user: {
    ...salesUser.user,
    unionId: 'e2e-boss-union',
    name: '测试老板',
    email: 'boss@example.com',
    roles: [{ code: 'boss', name: '老板' }],
  },
}

const currentQuote = {
  ...(useBusinessId ? { businessId: 'BJ202610290001' } : {}),
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 当前戒指',
  style: '戒指',
  customer: '当前客户',
  material: 'S925',
  amount: '¥0.00',
  status: '业务确认',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '当前待处理报价',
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

const nextQuote = {
  ...currentQuote,
  ...(useBusinessId ? { businessId: 'BJ202610290002' } : {}),
  feishuRecordId: 'e2e-quote-002',
  localId: 'e2e-local-002',
  item: 'E2E 下一条戒指',
  customer: '下一条客户',
  description: '下一条待处理报价',
}

const currentLabor = {
  ...(useBusinessId ? { businessId: 'GF202610290001' } : {}),
  id: 'e2e-labor-local-001',
  productionQuoteId: 'e2e-pq-001',
  feishuRecordId: 'e2e-labor-001',
  productionRecordId: 'prod-001',
  sku: 'CURRENT-SKU',
  relatedQuoteId: 'recvtnFYS9SK4A',
  quantity: '15',
  productionRequirements: '当前工费生产要求',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '报价处理',
  contractStatus: '未下发',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser-union', name: '测试采购员' },
  salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
  follower: { unionId: 'e2e-follow-union', name: '测试跟单员' },
  finalAmount: 1280,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T02:00:00.000Z',
  salesPrice: '3200',
  customerPlateFee: '80',
  finalPrice: null,
  finalPlateFee: null,
  qualityRequirement: '普通品质',
  laborFee: '1280',
  supplierPlateFee: '50',
  expectedWarehouseTime: '2026-09-20T00:00:00.000Z',
  orderType: '大货',
  followerNote: null,
  businessNote: null,
  quoteInfo: null,
  material: 'S925',
  style: '套链（链条+吊坠）',
  specification: '',
  silverPrice: '16',
  semiFinishedWeight: '',
  castingWeight: '9.2g',
  productImages: [],
  packagingImages: [],
  logoImages: [],
  cadImages: [],
}

const nextLabor = {
  ...currentLabor,
  ...(useBusinessId ? { businessId: 'GF202610290002' } : {}),
  id: 'e2e-labor-local-002',
  productionQuoteId: 'e2e-pq-002',
  feishuRecordId: 'e2e-labor-002',
  sku: 'NEXT-SKU',
  productionRequirements: '下一条工费生产要求',
}

const currentQuoteId = currentQuote.businessId ?? currentQuote.feishuRecordId
const nextQuoteId = nextQuote.businessId ?? nextQuote.feishuRecordId
const currentLaborId = currentLabor.businessId ?? currentLabor.feishuRecordId
const nextLaborId = nextLabor.businessId ?? nextLabor.feishuRecordId

async function mockQuotePages(page: Page, quotes: Array<typeof currentQuote>) {
  await mockEmptyQuoteComments(page)
  const byId = new Map(quotes.flatMap((quote) => [[quote.businessId ?? quote.feishuRecordId, quote], [quote.feishuRecordId, quote], [quote.localId, quote]] as const))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route(/\/api\/quotes\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const id = decodeURIComponent(route.request().url().split('/api/quotes/')[1]?.split('?')[0] ?? '')
    if (id === 'events') return route.fallback()
    const quote = byId.get(id)
    if (!quote) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'quote_not_found' }) })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quote) })
  })
  await page.route('**/api/quotes/*/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await page.route('**/api/quotes/*/pricing-inputs**', async (route) => {
    if (route.request().method() === 'PUT') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
        calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
        showGoldPrice: false, canManageSilverPrice: false,
      }),
    })
  })
  await page.route('**/api/quotes/*/operation-records', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))
  await page.route('**/api/quote-assignees**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      users: [{ unionId: 'e2e-quoter-union', name: '测试报价员' }],
      defaultUnionId: 'e2e-quoter-union',
    }),
  }))
}

async function mockLaborPages(page: Page, details: Array<typeof currentLabor>) {
  const byId = new Map(details.flatMap((detail) => [[detail.businessId ?? detail.feishuRecordId, detail], [detail.feishuRecordId, detail], [detail.id, detail]] as const))
  await page.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: details, summary: { total: details.length, byStatus: {} } }),
  }))
  await page.route(/\/api\/labor-fee-confirmations\/[^/?]+$/, async (route) => {
    const id = route.request().url().split('/api/labor-fee-confirmations/')[1]?.split('?')[0] ?? ''
    const detail = byId.get(decodeURIComponent(id))
    if (!detail) return route.fallback()
    if (route.request().method() === 'PUT') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
  })
  await page.route('**/api/labor-fee-confirmations/*/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await page.route('**/api/labor-fee-confirmations/*/operation-records', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))
  await page.route('**/api/labor-fee-confirmations/*/comments', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })
  await page.route('**/api/silver-prices', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        active: { id: 'e2e-silver-1', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
        periods: [{ id: 'e2e-silver-1', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null }],
      }),
    })
  })
}

test('salesperson submit review opens the next pending quote', async ({ page }) => {
  const nextQueries: string[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesUser) }))
  await mockQuotePages(page, [currentQuote, nextQuote])
  await page.route('**/api/quotes/' + currentQuoteId + '/actions', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'submit_review', targetUnionId: 'e2e-quoter-union' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'submit_review', status: '报价审核', version: 2 }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    nextQueries.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: nextQuoteId }) })
  })

  await page.goto('/quotes/' + currentQuoteId)
  await page.getByRole('button', { name: '提交审核' }).click()
  await page.getByRole('dialog', { name: '提交审核' }).getByRole('button', { name: '提交审核' }).click()

  await expect(page).toHaveURL(new RegExp('/quotes/' + nextQuoteId + '$'))
  await expect(page.getByRole('status').filter({ hasText: '已打开下一条待处理' })).toBeVisible()
  await expect(page.getByLabel('当前记录信息')).toContainText(nextQuoteId)
  await expect(page.getByLabel('客户名称')).toHaveValue('下一条客户')
  expect(nextQueries.some((url) => url.includes('recordType=quote') && url.includes('currentRecordId=' + currentQuoteId) && url.includes('afterAction=submit_review'))).toBe(true)
})

test('quoter approve opens the next assigned quote under review', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await mockQuotePages(page, [
    { ...currentQuote, status: '报价审核' },
    { ...nextQuote, status: '报价审核' },
  ])
  await page.route('**/api/quotes/' + currentQuoteId + '/actions', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'approve' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'approve', status: '审核通过', version: 2 }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    expect(route.request().url()).toContain('afterAction=approve')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: nextQuoteId }) })
  })

  await page.goto('/quotes/' + currentQuoteId)
  await page.getByRole('button', { name: '处理报价' }).click()
  await page.getByRole('dialog', { name: '处理报价' }).getByRole('button', { name: '确认通过' }).click()

  await expect(page).toHaveURL(new RegExp('/quotes/' + nextQuoteId + '$'))
  await expect(page.getByRole('status').filter({ hasText: '已打开下一条待处理' })).toBeVisible()
  await expect(page.getByLabel('当前记录信息')).toContainText(nextQuoteId)
  await expect(page.getByLabel('客户名称')).toHaveValue('下一条客户')
})

test('stays on the current quote when there is no next pending item', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesUser) }))
  await mockQuotePages(page, [currentQuote])
  await page.route('**/api/quotes/' + currentQuoteId + '/actions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'submit_review', status: '报价审核', version: 2 }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: null }) })
  })

  await page.goto('/quotes/' + currentQuoteId)
  await page.getByRole('button', { name: '提交审核' }).click()
  await page.getByRole('dialog', { name: '提交审核' }).getByRole('button', { name: '提交审核' }).click()

  await expect(page).toHaveURL(new RegExp('/quotes/' + currentQuoteId + '$'))
  await expect(page.getByRole('status').filter({ hasText: '当前没有下一条待处理' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '提交审核已完成' })).toBeVisible()
})

test('does not query next after returning a quote', async ({ page }) => {
  const nextQueries: string[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await mockQuotePages(page, [{ ...currentQuote, status: '报价审核' }])
  await page.route('**/api/quotes/' + currentQuoteId + '/actions', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'return', reason: '材质不符' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'return', status: '退回业务', version: 2 }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    nextQueries.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: nextQuoteId }) })
  })

  await page.goto('/quotes/' + currentQuoteId)
  await page.getByRole('button', { name: '处理报价' }).click()
  const dialog = page.getByRole('dialog', { name: '处理报价' })
  await dialog.getByRole('button', { name: '退回', exact: true }).click()
  await dialog.getByPlaceholder('请输入退回原因，提交后会保存到评论区').fill('材质不符')
  await dialog.getByRole('button', { name: '确认退回' }).click()

  await expect(page.getByRole('status').filter({ hasText: '退回报价已完成' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp('/quotes/' + currentQuoteId + '$'))
  expect(nextQueries).toEqual([])
})

test('labor quoter submit review opens the next pending labor record', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await mockLaborPages(page, [currentLabor, nextLabor])
  await page.route('**/api/labor-fee-confirmations/' + currentLaborId + '/actions', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'submit_review', reason: '' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: '老板审核', laborType: '原始工费', contractStatus: '未下发' }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    expect(route.request().url()).toContain('recordType=laborFee')
    expect(route.request().url()).toContain('afterAction=submit_review')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: nextLaborId }) })
  })

  await page.goto('/labor-fee/' + currentLaborId)
  await page.locator('#labor-product-info').getByRole('button', { name: '提交审核' }).click()

  await expect(page).toHaveURL(new RegExp('/labor-fee/' + nextLaborId + '$'))
  await expect(page.getByRole('status').filter({ hasText: '已打开下一条待处理' })).toBeVisible()
  await expect(page.locator('#labor-product-info textarea')).toHaveValue('下一条工费生产要求')
})

test('boss approve opens the next labor review', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossUser) }))
  await mockLaborPages(page, [
    { ...currentLabor, laborStatus: '老板审核' },
    { ...nextLabor, laborStatus: '老板审核' },
  ])
  await page.route('**/api/labor-fee-confirmations/' + currentLaborId + '/actions', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'approve', reason: '' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: '审核通过', laborType: '原始工费', contractStatus: '未下发' }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    expect(route.request().url()).toContain('afterAction=approve')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: nextLaborId }) })
  })

  await page.goto('/labor-fee/' + currentLaborId)
  await page.locator('#labor-product-info').getByRole('button', { name: '通过' }).click()

  await expect(page).toHaveURL(new RegExp('/labor-fee/' + nextLaborId + '$'))
  await expect(page.getByRole('status').filter({ hasText: '已打开下一条待处理' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.locator('#labor-product-info textarea')).toHaveValue('下一条工费生产要求')
})

test('stays on the current labor record when next lookup fails', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await mockLaborPages(page, [currentLabor])
  await page.route('**/api/labor-fee-confirmations/' + currentLaborId + '/actions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: '老板审核', laborType: '原始工费', contractStatus: '未下发' }) })
  })
  await page.route('**/api/workflow/next**', async (route) => {
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'workflow_next_unavailable', requestId: 'e2e-next-fail' }) })
  })

  await page.goto('/labor-fee/' + currentLaborId)
  await page.locator('#labor-product-info').getByRole('button', { name: '提交审核' }).click()

  await expect(page).toHaveURL(new RegExp('/labor-fee/' + currentLaborId + '$'))
  await expect(page.getByRole('alert').filter({ hasText: '下一条待处理加载失败，可返回列表继续处理' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '提交审核已完成' })).toBeVisible()
})

})
}
