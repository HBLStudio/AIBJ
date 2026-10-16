import { expect, test } from '@playwright/test'

const adminPayload = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 测试戒指',
  style: '戒指',
  customer: '测试客户',
  material: 'S925',
  amount: '¥0.00',
  status: '业务确认',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '详情无权限回列表',
  salesperson: '测试管理员',
  salespersonUnionId: 'e2e-admin-union',
  recognitionStatus: '识别成功',
  canEdit: true,
}

const emptyQuoteList = {
  quotes: [],
  total: 0,
  summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 },
}

async function mockQuoteWorkspace(page: Parameters<typeof test>[0]['page']) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(adminPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptyQuoteList) }))
}

test('returns to the quote list when the quote is not visible to the current identity', async ({ page }) => {
  await mockQuoteWorkspace(page)
  await page.route('**/api/quotes/missing-quote/comments', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments: [{ id: 'c-1', authorName: '测试管理员', body: '111', createdAt: '2026-09-11T06:49:49.000Z', attachments: [], mentions: [] }] }),
    })
  })
  await page.route('**/api/quotes/missing-quote', async (route) => route.fulfill({
    status: 404,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'quote_not_found' }),
  }))

  await page.goto('/quotes/missing-quote')
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page.getByText('报价记录不存在')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: '评论区' })).toHaveCount(0)
  await expect(page.getByText('无法查看该记录，已返回列表')).toBeVisible()
  await expect(page.getByText('当前没有符合条件的报价记录。')).toBeVisible()
})

test('returns to the quote list after switching to a quoter without access', async ({ page }) => {
  let actingRole: string | null = null
  await mockQuoteWorkspace(page)
  await page.route('**/api/admin/users', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) }))
  await page.route('**/api/auth/acting-role', async (route) => {
    actingRole = (route.request().postDataJSON() as { roleCode: string | null }).roleCode
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ actingRoleCode: actingRole }) })
  })
  await page.route('**/api/quotes/e2e-local-001/comments', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments: [{ id: 'c-1', authorName: '测试管理员', body: '111', createdAt: '2026-09-11T06:49:49.000Z', attachments: [], mentions: [] }] }),
    })
  })
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (actingRole === 'quoter') {
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'quote_not_found' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: null, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: '评论区' }).getByText('111')).toBeVisible()

  await page.getByRole('button', { name: '身份切换' }).click()
  await page.getByRole('button', { name: /测试管理员.*报价员/ }).click()

  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page.getByText('当前身份为“测试管理员 · 报价员”')).toBeVisible()
  await expect(page.getByText('报价记录不存在')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: '评论区' })).toHaveCount(0)
  await expect(page.getByText('无法查看该记录，已返回列表')).toBeVisible()
  await expect(page.getByText('当前没有符合条件的报价记录。')).toBeVisible()
})

test('returns to the labor list when the labor record is unavailable', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-quoter-union',
        name: '测试报价员',
        enName: null,
        email: 'quoter@example.com',
        avatarUrl: null,
        roles: [{ code: 'quoter', name: '报价员' }],
      },
    }),
  }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [], summary: { total: 0, byStatus: {} }, total: 0 }),
  }))
  await page.route('**/api/labor-fee-confirmations/missing-labor', async (route) => route.fulfill({
    status: 404,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'labor_not_found' }),
  }))

  await page.goto('/labor-fee/missing-labor')
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(page.getByText('工费记录不存在')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: '评论区' })).toHaveCount(0)
  await expect(page.getByText('无法查看该记录，已返回列表')).toBeVisible()
  await expect(page.getByText('当前没有符合条件的工费记录。')).toBeVisible()
})

test('returns to the contract list when the contract record is unavailable', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-purchaser-union',
        name: '测试采购员',
        enName: null,
        email: 'purchaser@example.com',
        avatarUrl: null,
        roles: [{ code: 'purchaser', name: '采购员' }],
      },
    }),
  }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route((url) => url.pathname === '/api/supplier-contracts', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [], summary: { total: 0, byStatus: {} }, total: 0 }),
  }))
  await page.route('**/api/supplier-contracts/missing-contract', async (route) => route.fulfill({
    status: 404,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'contract_not_found' }),
  }))

  await page.goto('/supplier-contracts/missing-contract')
  await expect(page).toHaveURL(/\/supplier-contracts$/)
  await expect(page.getByText('合同记录不存在')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: '评论区' })).toHaveCount(0)
  await expect(page.getByText('无法查看该记录，已返回列表')).toBeVisible()
  await expect(page.getByText('当前没有符合条件的合同记录。')).toBeVisible()
})
