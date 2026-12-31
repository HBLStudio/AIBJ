import { expect, test, type Page } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'
import { clickWorkspaceOperation, openWorkspaceOperationMenu } from './workspace-operation-menu'

const recordId = 'urgent-test'
const user = { user: {
  unionId: 'e2e-sales-union', name: '测试业务员', enName: null, email: null, avatarUrl: null,
  roles: [{ code: 'sales', name: '业务员' }],
} }
const quote = {
  localId: recordId, feishuRecordId: recordId, item: '加急验证戒指', style: '戒指',
  customer: '测试客户', sku: 'URGENT-TEST', material: 'S925', amount: '¥0.00',
  status: '报价审核', image: null, images: [], description: '加急验证',
  salesperson: '测试业务员', salespersonUnionId: 'e2e-sales-union',
  submittedAt: '2026-11-11T01:00:00Z', urgentAt: '2026-11-11T01:00:00Z',
  recognitionStatus: '识别成功', canEdit: false, canCopy: true, canEditForWorkflow: false,
}
const calculation = {
  ruleVersion: 'metal-value-v2', breakdown: {}, subtotal: 0, multiplier: 1, result: 0,
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [] },
}

async function mockIdentity(page: Page) {
  await page.route('**/api/auth/me', route => route.fulfill({ json: user }))
  await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
}

async function mockDetail(page: Page) {
  await mockIdentity(page)
  await mockEmptyQuoteComments(page)
  await page.route(`**/api/quotes/${recordId}`, route => route.fulfill({ json: quote }))
  await page.route(`**/api/quotes/${recordId}/detail-rows`, route => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route(`**/api/quotes/${recordId}/operation-records`, route => route.fulfill({ json: { records: [] } }))
  await page.route(`**/api/quotes/${recordId}/pricing-inputs**`, route => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '',
    links: [], activeSilverPrice: null, calculation, canEdit: false, canEditLinks: false,
    canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: false, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  } }))
}

for (const reconciled of [false, true]) {
  test(`detail duplicate urgent keeps the real remaining quota${reconciled ? ' after a lost response' : ''}`, async ({ page }) => {
    await mockDetail(page)
    let quotaReads = 0
    let actions = 0
    await page.route('**/api/quote-urgent-quota', route => {
      quotaReads++
      return route.fulfill({ json: { limit: 2, used: 1, remaining: 1 } })
    })
    await page.route(`**/api/quotes/${recordId}/actions`, route => {
      actions++
      return route.fulfill(reconciled
        ? { status: 504, json: { error: 'gateway_timeout' } }
        : { json: { ok: true, alreadyUrgent: true } })
    })
    await page.goto(`/quotes/${recordId}`)
    const urgent = page.getByRole('button', { name: '加急', exact: true })
    await expect(urgent).toBeVisible()
    await expect.poll(() => quotaReads).toBeGreaterThan(0)
    const initialReads = quotaReads
    await urgent.click()
    await expect.poll(() => actions).toBe(1)
    await expect.poll(() => quotaReads).toBeGreaterThan(initialReads)
    await expect(urgent).toBeEnabled()
    const nextReads = quotaReads
    await urgent.click()
    await expect.poll(() => actions).toBe(2)
    await expect.poll(() => quotaReads).toBeGreaterThan(nextReads)
    await expect(urgent).toBeEnabled()
  })
}

test('a failed quota refresh keeps the committed urgent successful and can recover', async ({ page }) => {
  await mockDetail(page)
  let quotaReads = 0
  let actions = 0
  let failRefresh = true
  await page.route('**/api/quote-urgent-quota', route => {
    quotaReads++
    return route.fulfill(actions > 0 && failRefresh
      ? { status: 503, json: { error: 'quote_urgent_quota_unavailable' } }
      : { json: { limit: 2, used: 1, remaining: 1 } })
  })
  await page.route(`**/api/quotes/${recordId}/actions`, route => {
    actions++
    return route.fulfill({ json: { ok: true, alreadyUrgent: true } })
  })
  await page.goto(`/quotes/${recordId}`)
  const urgent = page.getByRole('button', { name: '加急', exact: true })
  await expect(urgent).toBeVisible()
  await expect.poll(() => quotaReads).toBeGreaterThan(0)
  const initialReads = quotaReads
  await urgent.click()
  await expect.poll(() => quotaReads).toBeGreaterThan(initialReads)
  await expect(page.getByText('加急已完成', { exact: true })).toBeVisible()
  expect(actions).toBe(1)
  failRefresh = false
  const nextReads = quotaReads
  await urgent.click()
  await expect.poll(() => quotaReads).toBeGreaterThan(nextReads)
  await expect.poll(() => actions).toBe(2)
  await expect(urgent).toBeEnabled()
})

test('mixed batch urgent reads quota instead of charging every successful row again', async ({ page }) => {
  await mockIdentity(page)
  let quotaReads = 0
  const madeUrgent = new Set([recordId])
  let actions = 0
  const second = { ...quote, localId: 'new-urgent', feishuRecordId: 'new-urgent', sku: 'NEW-URGENT', urgentAt: null }
  await page.route('**/api/quotes?*', route => route.fulfill({ json: {
    quotes: [quote, { ...second, urgentAt: madeUrgent.has('new-urgent') ? quote.urgentAt : null }],
    total: 2, summary: { all: 2, businessConfirmation: 0, quoteReview: 2, approved: 0, returned: 0 },
  } }))
  await page.route('**/api/quote-urgent-quota', route => {
    quotaReads++
    return route.fulfill({ json: { limit: 3, used: madeUrgent.size, remaining: 3 - madeUrgent.size } })
  })
  await page.route('**/api/quotes/*/actions', route => {
    actions++
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!
    madeUrgent.add(id)
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/quotes')
  await expect(page.getByRole('table').getByText('NEW-URGENT')).toBeVisible()
  await expect.poll(() => quotaReads).toBeGreaterThan(0)
  await page.getByRole('table').locator('tbody input[type="checkbox"]').first().check()
  await page.getByRole('table').locator('tbody input[type="checkbox"]').nth(1).check()
  const initialReads = quotaReads
  await clickWorkspaceOperation(page, '提交', '加急处理所选报价')
  await expect.poll(() => actions).toBe(2)
  await expect.poll(() => quotaReads).toBeGreaterThan(initialReads)
  const menu = await openWorkspaceOperationMenu(page, '提交')
  const urgent = menu.getByRole('menuitem', { name: '加急处理所选报价', exact: true })
  await expect(urgent).toBeEnabled()
  const nextReads = quotaReads
  await urgent.click()
  await expect.poll(() => actions).toBe(4)
  await expect.poll(() => quotaReads).toBeGreaterThan(nextReads)
  await openWorkspaceOperationMenu(page, '提交')
  await expect(urgent).toBeEnabled()
})
