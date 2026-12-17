import { expect, test } from '@playwright/test'
import { parseLaborConfirmationAmounts } from '../api/src/labor-money'
import { expectFieldOptions, expectFieldValue, selectFieldValue } from './fieldSelect'
import { openHeaderInbox } from './headerInbox'
import { expectDockedCommentPanel } from './mockComments'
import { clickOpensNewTab } from './newTab'

const userPayload = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: 'quoter@example.com',
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const laborRecord = {
  id: 'e2e-labor-local-001',
  productionQuoteId: 'e2e-pq-001',
  feishuRecordId: 'e2e-labor-001',
  productionRecordId: 'prod-001',
  sku: 'GZR1127-14K-50-2.5U',
  relatedQuoteId: 'recvtnFYS9SK4A',
  quantity: '15',
  productionRequirements: '工费详情页生产要求测试',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '报价处理',
  contractStatus: '未下发',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser-union', name: '测试采购员' },
  finalAmount: 1280,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T02:00:00.000Z',
}

const laborDetail = {
  ...laborRecord,
  salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
  follower: { unionId: 'e2e-follow-union', name: '测试跟单员' },
  salesPrice: '3200',
  customerPlateFee: '80',
  finalPrice: null,
  finalPlateFee: null,
  qualityRequirement: '普通品质',
  laborFee: '1280',
  supplierPlateFee: '50',
  expectedWarehouseTime: '2026-09-20T00:00:00.000Z',
  orderType: '大货',
  followerNote: '跟单备注测试',
  businessNote: null,
  quoteInfo: '银价：15.5\n预估银重：1.8g\n采购成本：81.5\n版费：30元不含样\n报价人：黄晓玲\n报价日期：2026/09/03\n报价员备注：-',
  material: 'S925',
  style: '套链（链条+吊坠）',
  specification: '',
  silverPrice: '',
  semiFinishedWeight: '',
  castingWeight: '9.2g',
  productImages: [],
  packagingImages: [],
  logoImages: [],
  cadImages: [],
}

type LaborUserPayload = { user: typeof userPayload.user & { workspaceScopes?: { read: string[]; edit: string[] } } }

async function mockLaborAuth(page: Parameters<typeof test>[0]['page'], options?: { user?: LaborUserPayload; detail?: typeof laborDetail }) {
  const user = options?.user ?? userPayload
  const detail = options?.detail ?? laborDetail
  const context = page.context()
  await context.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(user),
  }))
  await context.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [laborRecord],
      summary: { total: 1, byStatus: { 报价处理: 1 } },
    }),
  }))
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().url().includes('/e2e-labor-001/')) return route.fallback()
    if (route.request().method() === 'PUT') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(detail),
    })
  })
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001/comments', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments: [] }),
    })
  })
  await context.route('**/api/silver-prices', async (route) => {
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
  await context.route('**/api/workflow/next**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: null }) })
  })
}

test('工费详情三项金额拒绝无效数字，改正后保留零值和有效小数', async ({ page }) => {
  await mockLaborAuth(page)
  const saves: Record<string, string>[] = []
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', route => {
    if (route.request().method() !== 'PUT') return route.fallback()
    saves.push(route.request().postDataJSON().fields)
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const section = page.locator('section[aria-labelledby="labor-fee-confirmation-title"]')
  const price = section.getByRole('spinbutton', { name: /^核定工费/ })
  const plate = section.getByRole('spinbutton', { name: /^供应商版费/ })
  const sample = section.getByRole('spinbutton', { name: /^样品费/ })
  await price.fill('-2.5')
  await plate.pressSequentially('1e2')
  await sample.fill('1.2.3')
  await expect(price).toHaveValue('-2.5')
  await expect(plate).toHaveValue('1e2')
  await expect(sample).toHaveValue('1.2.3')
  await expect(section.getByRole('alert')).toHaveCount(3)
  const save = page.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(page.getByText(/核定工费必须是不小于 0/).first()).toBeVisible()
  expect(saves).toEqual([])
  await price.fill('3.547')
  await plate.fill('0')
  await sample.fill('5.55')
  await save.click()
  await expect.poll(() => saves.length).toBe(1)
  expect(saves[0]).toMatchObject({ 最终价格: '3.547', 最终版费: '0', 样品费: '5.55' })
  expect(parseLaborConfirmationAmounts(saves[0])).toMatchObject({ ok: true, finalPrice: 3.547, finalPlateFee: 0, sampleFee: 5.55 })
})

function laborFeeTotalTrigger(page: Parameters<typeof test>[0]['page']) {
  return page.locator('section[aria-labelledby="labor-fee-confirmation-title"]').locator('[data-labor-fee-total]')
}

async function laborFeeTotalBreakdown(page: Parameters<typeof test>[0]['page']) {
  const trigger = laborFeeTotalTrigger(page)
  await trigger.hover()
  await trigger.focus()
  const breakdown = page.locator('section[aria-labelledby="labor-fee-confirmation-title"]').locator('#labor-fee-total-detail')
  await expect(breakdown).toBeVisible()
  return breakdown
}

test('returns to the labor list from the detail header', async ({ page }) => {
  await mockLaborAuth(page)
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '页面导航' })).toContainText('工费审核')
  await expect(page.getByRole('navigation', { name: '业务工作台' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '管理工作台' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '切换工作台' })).toHaveCount(0)
  await page.getByRole('button', { name: '返回列表' }).click()
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(page.getByText('GZR1127-14K-50-2.5U', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '返回列表' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '业务工作台' }).getByRole('link', { name: '工费审核' })).toBeVisible()
  await expect(page.getByRole('button', { name: '切换工作台' })).toHaveCount(0)
})

test('does not overlay a record-id watermark on labor detail', async ({ page }) => {
  await mockLaborAuth(page)
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.locator('[data-record-id-watermark]')).toHaveCount(0)
  await expect(page.getByLabel('当前记录信息')).toContainText('e2e-labor-001')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
})

test('shows readable SKU text and opens labor detail from the list', async ({ page }) => {
  await mockLaborAuth(page)
  await page.goto('/labor-fee')

  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect(page.getByRole('link', { name: 'GZR1127-14K-50-2.5U' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'recvtnFYS9SK4A' })).toBeVisible()
  await expect(page.getByText('[{"text"')).toHaveCount(0)
  await expect(page.getByText('工费详情页生产要求测试')).toBeVisible()
  await expect(page.locator('[data-record-id-watermark]')).toHaveCount(0)
  await expect(page.locator('thead').getByText('产品图', { exact: true })).toBeVisible()
  await expect(page.locator('thead').getByText('生产要求', { exact: true })).toBeVisible()
  await expect(page.locator('thead').getByText('报价格明细')).toHaveCount(0)

  const detail = await clickOpensNewTab(page, page.getByText('GZR1127-14K-50-2.5U'))
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(detail).toHaveURL(/\/labor-fee\/e2e-labor-001$/)
  await expect(page.getByRole('heading', { name: '产品信息' })).toHaveCount(0)
  await expect(detail.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(detail.locator('[data-record-id-watermark]')).toHaveCount(0)
  await expect(detail.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect(detail.locator('#labor-product-info textarea')).toHaveValue('工费详情页生产要求测试')
  await expect(detail.getByLabel('当前记录信息')).toContainText('e2e-labor-001')
  await expect(detail.locator('#labor-product-info').getByText('测试供应商', { exact: true })).toBeVisible()
  const productInfo = detail.locator('#labor-product-info')
  await expect(productInfo.getByText('原始工费', { exact: true })).toBeVisible()
  await expect(productInfo.getByRole('button', { name: '工费类型' })).toHaveCount(0)
  await expect(productInfo.getByLabel('工费', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByText('给供应商的版费')).toHaveCount(0)
  await expect(productInfo.getByLabel('下单数量', { exact: true })).toHaveValue('15')
  await expect(productInfo.getByLabel('报价数量', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByLabel('数量', { exact: true })).toHaveCount(0)
  await expectFieldValue(productInfo.getByLabel('品质要求', { exact: true }), '普通品质')
  await expectFieldOptions(productInfo.getByLabel('品质要求', { exact: true }), ['普通品质', '高品质'])
  await expect(productInfo.getByLabel('倒模重量', { exact: true })).toHaveValue('9.2')
  await expect(productInfo.getByLabel('倒模重量', { exact: true })).not.toHaveValue(/g/)
  await expect(productInfo.getByText('自动', { exact: true })).toBeVisible()
  await expect(productInfo.getByLabel('银价', { exact: true })).toHaveValue('16')
  await expect(productInfo.getByRole('button', { name: '查看和编辑链接' })).toContainText('暂无链接')
  await expect(productInfo.getByLabel('链接', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByLabel('足金金价', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByLabel('金价', { exact: true })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: /半成品工费/ })).toBeVisible()
  await expect(detail.getByRole('button', { name: /^0\.00\s*链条$/ })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: /^0\.00\s*配件$/ })).toHaveCount(0)
  await expect(detail.getByText('测试业务员')).toBeVisible()
  const peopleRow = productInfo.getByRole('group', { name: '相关人员' })
  await expect(peopleRow.getByText('业务员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('报价员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('跟单员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('采购员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('测试业务员')).toBeVisible()
  await expect(peopleRow.getByText('测试报价员')).toBeVisible()
  await expect(peopleRow.getByText('测试跟单员')).toBeVisible()
  await expect(peopleRow.getByText('测试采购员')).toBeVisible()
  const peopleTops = await Promise.all([
    peopleRow.getByText('业务员', { exact: true }).evaluate((el) => el.getBoundingClientRect().top),
    peopleRow.getByText('报价员', { exact: true }).evaluate((el) => el.getBoundingClientRect().top),
    peopleRow.getByText('跟单员', { exact: true }).evaluate((el) => el.getBoundingClientRect().top),
    peopleRow.getByText('采购员', { exact: true }).evaluate((el) => el.getBoundingClientRect().top),
  ])
  expect(Math.max(...peopleTops) - Math.min(...peopleTops)).toBeLessThan(4)
  await expect(detail.getByRole('tab', { name: '产品图（无）', exact: true })).toBeVisible()
  await expect(detail.getByRole('tab', { name: '产品图（无）', exact: true })).toBeDisabled()
  await expect(detail.getByRole('tab', { name: '包装图（无）', exact: true })).toBeDisabled()
  await expect(detail.getByRole('tab', { name: 'LOGO图（无）', exact: true })).toBeDisabled()
  await expect(detail.getByRole('tab', { name: 'CAD图（无）', exact: true })).toBeDisabled()
  await expect(detail.locator('#labor-product-info').getByText('产品图（无）')).toHaveCount(2)
  const confirmation = detail.locator('section[aria-labelledby="labor-fee-confirmation-title"]')
  await expect(confirmation.getByRole('heading', { name: '工费审核' })).toBeVisible()
  await expect(laborFeeTotalTrigger(detail)).toBeVisible()
  await expect(laborFeeTotalTrigger(detail)).toContainText('总工费')
  await expect(laborFeeTotalTrigger(detail)).toContainText('0.00 元')
  await expect(confirmation.locator('#labor-fee-total-detail')).not.toBeVisible()
  await expect(confirmation.getByRole('heading', { name: '报价格明细' })).toBeVisible()
  await expect(confirmation.getByRole('region', { name: '报价格明细' })).toContainText('银价：15.5')
  await expect(confirmation.getByRole('region', { name: '报价格明细' })).toContainText('版费：30元不含样')
  await expect(productInfo.getByRole('heading', { name: '报价格明细' })).toHaveCount(0)
  await expect(productInfo.getByText('报价信息')).toHaveCount(0)
  await expect(confirmation.locator('label span')).toHaveText(['客户售价', '客户版费', '核定工费', '供应商版费', '样品费'])
  await expect(confirmation.getByText('3200')).toBeVisible()
  await expect(confirmation.getByText('80')).toBeVisible()
  await expect(confirmation.getByLabel('核定工费', { exact: true })).toBeVisible()
  await expect(confirmation.getByLabel('供应商版费', { exact: true })).toBeVisible()
  await expect(confirmation.getByLabel('核定工费', { exact: true })).toHaveAttribute('type', 'number')
  await expect(confirmation.getByLabel('供应商版费', { exact: true })).toHaveAttribute('type', 'number')

  let savedFields: Record<string, unknown> | null = null
  await page.context().route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    savedFields = (route.request().postDataJSON() as { fields?: Record<string, unknown> } | null)?.fields ?? null
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await productInfo.getByRole('button', { name: '查看和编辑链接' }).click()
  const linkDialog = detail.getByRole('dialog', { name: '链接' })
  await expect(linkDialog).toBeVisible()
  await linkDialog.getByLabel('输入链接').fill('https://example.com/labor')
  await linkDialog.getByRole('button', { name: '添加链接' }).click()
  await expect(linkDialog.getByRole('link', { name: 'https://example.com/labor' })).toBeVisible()
  await linkDialog.getByRole('button', { name: '关闭链接弹窗' }).click()
  await expect(linkDialog).toHaveCount(0)
  await expect(productInfo.getByRole('button', { name: '查看和编辑链接' })).toContainText('已添加 1 个链接')
  await confirmation.getByLabel('核定工费', { exact: true }).fill('3.547')
  await confirmation.getByLabel('供应商版费', { exact: true }).fill('70')
  await detail.getByRole('button', { name: '保存' }).click()
  await expect(detail.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(savedFields?.最终价格).toBe('3.547')
  expect(savedFields?.最终版费).toBe('70')
  expect(savedFields?.银价).toBe('16')
  expect(savedFields?.链接).toBe('https://example.com/labor')
  expect(savedFields?.SKU).toBeUndefined()
  expect(savedFields?.生产要求).toBeUndefined()

  const requirements = detail.getByLabel('生产要求')
  await expect(requirements).toHaveValue('工费详情页生产要求测试')
  await expect(requirements).not.toBeEditable()
  await expect(detail.getByRole('dialog', { name: '生产要求' })).toHaveCount(0)

  await detail.getByRole('button', { name: '返回列表' }).click()
  await expect(detail).toHaveURL(/\/labor-fee$/)
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(page.getByText('GZR1127-14K-50-2.5U', { exact: true })).toBeVisible()
  await expect(detail.getByText('GZR1127-14K-50-2.5U', { exact: true })).toBeVisible()
  await expect(detail.getByRole('link', { name: 'GZR1127-14K-50-2.5U' })).toHaveCount(0)
  await expect(detail.getByRole('link', { name: 'recvtnFYS9SK4A' })).toBeVisible()
})

test('labor field save failure shows mapped error and request id', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      headers: { 'x-request-id': '0b149bf7-2546-48cb-ac34-db0da3c61585' },
      body: JSON.stringify({ error: 'labor_save_failed', requestId: '0b149bf7-2546-48cb-ac34-db0da3c61585' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await page.locator('#labor-product-info').getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '保存工费失败' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  const progress = await openHeaderInbox(page)
  await expect(progress).toBeVisible()
  await expect(progress).toContainText('工费审核保存失败，请稍后重试。')
  await expect(progress).toContainText('0b149bf7-2546-48cb-ac34-db0da3c61585')
})

test('long decimal final price keeps entered text and reloads the saved three-decimal value', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/notifications?*', route => route.fulfill({ json: { notifications: [], unreadCount: 0, nextCursor: null } }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records?*', route => route.fulfill({ json: { records: [], total: 0 } }))
  const attempts: Array<{ fields: Record<string, string | number | null>; requestId: string }> = []
  let savedFinalPrice: string | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...laborDetail, finalPrice: savedFinalPrice } })
    if (route.request().method() !== 'PUT') return route.fallback()
    const fields = (route.request().postDataJSON() as { fields: Record<string, string | number | null> }).fields
    const requestId = route.request().headers()['x-aibj-request-id'] ?? ''
    attempts.push({ fields, requestId })
    // Keep the actual amount parser at the simulated HTTP boundary; no database or live API is used.
    const amounts = parseLaborConfirmationAmounts(fields)
    if (!amounts.ok) return route.fulfill({ status: 400, headers: { 'x-request-id': requestId }, json: { error: amounts.error, requestId } })
    savedFinalPrice = amounts.finalPrice == null ? null : amounts.finalPrice.toFixed(3)
    return route.fulfill({ headers: { 'x-request-id': requestId }, json: { ok: true } })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  const price = page.getByLabel('核定工费', { exact: true })
  await price.fill('0.01667')
  await price.blur()
  await expect(price).toHaveValue('0.01667')
  await expect(page.getByRole('status', { name: '保存状态' })).toContainText('有未保存修改')
  expect(attempts).toHaveLength(0)
  await page.locator('section[aria-labelledby="labor-fee-confirmation-title"]').screenshot({ path: test.info().outputPath('long-decimal-entered.png') })

  await page.locator('#labor-product-info').getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  await expect(page.getByRole('status', { name: '保存状态' })).toContainText('已保存到系统')
  expect(attempts).toHaveLength(1)
  expect(attempts[0].fields.最终价格).toBe('0.01667')
  expect(attempts[0].requestId).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  expect(savedFinalPrice).toBe('0.017')
  // Existing detail behavior keeps the entry text until the next read.
  await expect(price).toHaveValue('0.01667')

  await page.reload()
  await expect(price).toHaveValue('0.017')
  await expect(page.getByRole('status', { name: '保存状态' })).not.toContainText('保存未完成')
  expect(attempts).toHaveLength(1)
  await page.locator('section[aria-labelledby="labor-fee-confirmation-title"]').screenshot({ path: test.info().outputPath('long-decimal-reloaded.png') })
})

test('long decimal final price draft survives a separate plate-fee rejection and manual retry', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/notifications?*', route => route.fulfill({ json: { notifications: [], unreadCount: 0, nextCursor: null } }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records?*', route => route.fulfill({ json: { records: [], total: 0 } }))
  const attempts: Array<{ fields: Record<string, string | number | null>; requestId: string }> = []
  let savedFinalPrice: string | null = null
  let savedFinalPlateFee: string | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...laborDetail, finalPrice: savedFinalPrice, finalPlateFee: savedFinalPlateFee } })
    if (route.request().method() !== 'PUT') return route.fallback()
    const fields = (route.request().postDataJSON() as { fields: Record<string, string | number | null> }).fields
    const requestId = route.request().headers()['x-aibj-request-id'] ?? ''
    attempts.push({ fields, requestId })
    // This separate, deliberate plate-fee validation failure tests recovery, not the reported final-price fault.
    const amounts = parseLaborConfirmationAmounts(fields)
    if (!amounts.ok) return route.fulfill({ status: 400, headers: { 'x-request-id': requestId }, json: { error: amounts.error, requestId } })
    savedFinalPrice = amounts.finalPrice == null ? null : amounts.finalPrice.toFixed(3)
    savedFinalPlateFee = amounts.finalPlateFee == null ? null : amounts.finalPlateFee.toFixed(2)
    return route.fulfill({ headers: { 'x-request-id': requestId }, json: { ok: true } })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  const price = page.getByLabel('核定工费', { exact: true })
  const plateFee = page.getByLabel('供应商版费', { exact: true })
  await price.fill('0.01667')
  await plateFee.fill('1.23456')
  await page.locator('#labor-product-info').getByRole('button', { name: '保存', exact: true }).click()
  const failure = page.getByRole('alert').filter({ hasText: '保存工费失败' })
  await expect(failure).toBeVisible()
  await expect(failure).toContainText('供应商版费必须是不小于 0 的数字')
  expect(attempts).toHaveLength(1)
  const failedRequestId = attempts[0].requestId
  expect(failedRequestId).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  await expect(failure).toContainText(failedRequestId)
  await expect(page.getByRole('status', { name: '保存状态' })).toContainText('保存未完成，请重试')
  await expect(price).toHaveValue('0.01667')
  await expect(plateFee).toHaveValue('1.23456')
  expect(savedFinalPrice).toBeNull()
  const progress = await openHeaderInbox(page)
  await expect(progress).toContainText(failedRequestId)
  await expect(progress).toContainText('供应商版费必须是不小于 0 的数字')
  await page.screenshot({ path: test.info().outputPath('long-decimal-separate-400.png'), animations: 'disabled' })
  await page.getByRole('button', { name: '通知', exact: true }).click()
  await expect(progress).toHaveCount(0)
  await page.waitForTimeout(1200)
  expect(attempts).toHaveLength(1)

  await plateFee.fill('1.23')
  await page.locator('#labor-product-info').getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(attempts).toHaveLength(2)
  expect(attempts[1].fields.最终价格).toBe('0.01667')
  expect(attempts[1].fields.最终版费).toBe('1.23')
  expect(attempts[1].requestId).not.toBe(failedRequestId)
  expect(savedFinalPrice).toBe('0.017')
  expect(savedFinalPlateFee).toBe('1.23')
  await page.reload()
  await expect(price).toHaveValue('0.017')
  await expect(plateFee).toHaveValue('1.23')
  expect(attempts).toHaveLength(2)
  await page.locator('section[aria-labelledby="labor-fee-confirmation-title"]').screenshot({ path: test.info().outputPath('long-decimal-retry-reloaded.png') })
})

test('does not auto-save labor edits until the operation setting is turned on', async ({ page }) => {
  await mockLaborAuth(page)
  const puts: Record<string, unknown>[] = []
  await page.context().route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    puts.push((route.request().postDataJSON() as { fields?: Record<string, unknown> } | null)?.fields ?? {})
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByLabel('核定工费', { exact: true }).fill('3100')
  await page.waitForTimeout(1200)
  expect(puts).toEqual([])
  await page.keyboard.press('F5')
  const warning = page.getByRole('dialog', { name: '有未保存的修改', exact: true })
  await expect(warning).toBeVisible()
  await warning.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(page.getByLabel('核定工费', { exact: true })).toHaveValue('3100')
  expect(puts).toEqual([])
  await page.locator('#labor-product-info').getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(puts.at(-1)?.最终价格).toBe('3100')
})

test('auto-saves labor edits after the operation setting is enabled', async ({ page }) => {
  await mockLaborAuth(page)
  const puts: Record<string, unknown>[] = []
  await page.context().route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    puts.push((route.request().postDataJSON() as { fields?: Record<string, unknown> } | null)?.fields ?? {})
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.goto('/settings')
  await expect(page.getByRole('checkbox', { name: '详情自动保存' })).not.toBeChecked()
  await page.getByRole('checkbox', { name: '详情自动保存' }).check()
  await page.goto('/labor-fee/e2e-labor-001')
  await page.getByLabel('核定工费', { exact: true }).fill('3100')
  await expect.poll(() => puts.at(-1)?.最终价格 ?? null).toBe('3100')
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toHaveCount(0)
})

test('formula chips use the page style instead of a stored stone-chain style', async ({ page }) => {
  await mockLaborAuth(page)
  const formulaRows = [
    { id: 'cast-1', groupKey: '倒模费', sourceType: 'custom', auxiliaryInfo: '倒模重量 × 0.4', unitPrice: '0.4', quantity: '9.2', subtotal: '3.68', note: '' },
    { id: 'polish-1', groupKey: '执抛费', sourceType: 'custom', auxiliaryInfo: '品质要求：普通品质', unitPrice: '2.5', quantity: '1', subtotal: '', note: '' },
    { id: 'plate-1', groupKey: '链条电镀费', sourceType: 'custom', auxiliaryInfo: '链条名称：狐尾链', unitPrice: '12', quantity: '1', subtotal: '', note: '' },
    { id: 'chain-1', groupKey: '链条明细', sourceType: 'custom', auxiliaryInfo: '链条名称：软金龙', unitPrice: '', quantity: '', subtotal: '', note: '', fieldValues: { unitWeight: '1.2', unitFee: '7.5', length: '40', unit: 'm' } },
    { id: 'acc-1', groupKey: '配件明细', sourceType: 'custom', auxiliaryInfo: '配件名称：OT扣', unitPrice: '1.8', quantity: '1', subtotal: '', note: '' },
  ]
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: formulaRows,
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 147.2, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 0 },
        subtotal: 147.2,
        multiplier: 1.03,
        result: 151.616,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '石位链-手链', 银价: '16', 倒模重量: '9.2' },
          rows: formulaRows,
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  const formula = page.locator('section[aria-labelledby="quoter-cost-formula-title"]')
  await expect(formula.getByRole('button', { name: /3\.68\s*倒模费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /2\.50\s*执抛费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /12\.00\s*链条电镀费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /4\.80\s*半成品工费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /^0\.00\s*倒模费/ })).toHaveCount(0)
  await expect(formula.locator('div').filter({ hasText: /^10\.98工费合计$/ })).toBeVisible()
  await expect(formula.locator('div').filter({ hasText: /^12\.00电镀费合计$/ })).toBeVisible()
  await expect(page.locator('#labor-product-info label').filter({ hasText: '半成品重量' }).locator('input')).toHaveValue('0.48')

  const totalFee = laborFeeTotalTrigger(page)
  await expect(totalFee).toContainText('22.98 元')
  const breakdown = await laborFeeTotalBreakdown(page)
  await expect(breakdown.getByText('已选 0 项')).toBeVisible()
  await expect(breakdown.getByText('合计 0.00 元')).toBeVisible()
  await expect(breakdown.getByRole('gridcell', { name: /倒模费/ })).toContainText('3.68 元')
  await expect(breakdown.getByRole('gridcell', { name: /执抛费/ })).toContainText('2.50 元')
  await expect(breakdown.getByRole('gridcell', { name: /电镀费/ })).toContainText('12.00 元')
  await expect(breakdown.getByRole('gridcell', { name: /半成品工费/ })).toContainText('4.80 元')
  await expect(breakdown.getByRole('gridcell', { name: /石位链工费/ })).toContainText('0.00 元')
  await breakdown.getByRole('gridcell', { name: /倒模费/ }).click()
  await expect(breakdown.getByText('已选 1 项')).toBeVisible()
  await expect(breakdown.getByText('合计 3.68 元')).toBeVisible()
})

test('labor fee total counts zircon stones only while procurement keeps all stones', async ({ page }) => {
  await mockLaborAuth(page)
  const mixedStoneRows = [
    { id: 'zircon-1', groupKey: '石头明细', sourceType: 'custom', auxiliaryInfo: '石头材质：锆石', unitPrice: '3.2', quantity: '1', subtotal: '', note: '', fieldValues: { unitPrice: '3.2', quantity: '1' } },
    { id: 'other-1', groupKey: '石头明细', sourceType: 'custom', auxiliaryInfo: '石头材质：其他', unitPrice: '88', quantity: '1', subtotal: '', note: '', fieldValues: { unitPrice: '88', quantity: '1' } },
    { id: 'polish-1', groupKey: '执抛费', sourceType: 'custom', auxiliaryInfo: '品质要求：普通品质', unitPrice: '2.5', quantity: '1', subtotal: '', note: '' },
  ]
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: mixedStoneRows,
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 0, 金值: 0, 倒模费: 0, 石头成本: 91.2, 执抛费: 2.5, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 2.5, 电镀费合计: 0, 石头成本合计: 91.2 },
        subtotal: 93.7,
        multiplier: 1.04,
        result: 97.448,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '套链（链条+吊坠）', 银价: '16', 倒模重量: '9.2' },
          rows: mixedStoneRows,
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  const formula = page.locator('section[aria-labelledby="quoter-cost-formula-title"]')
  await expect(formula.locator('div').filter({ hasText: /^91\.20石头成本合计$/ })).toBeVisible()
  const totalFee = laborFeeTotalTrigger(page)
  await expect(totalFee).toContainText('5.70 元')
  const breakdown = await laborFeeTotalBreakdown(page)
  await expect(breakdown.getByRole('gridcell', { name: /石头成本/ })).toContainText('3.20 元')
  await expect(breakdown.getByRole('gridcell', { name: /执抛费/ })).toContainText('2.50 元')
})

test('labor fee total counts custom stone as zircon when auxiliary info contains 锆石', async ({ page }) => {
  await mockLaborAuth(page)
  const customZirconRows = [
    { id: 'custom-zircon-1', groupKey: '石头明细', sourceType: 'custom', auxiliaryInfo: '锆石 圆形 2mm', unitPrice: '2.5', quantity: '2', subtotal: '5', note: '', fieldValues: { unitPrice: '2.5', quantity: '2' } },
    { id: 'custom-other-1', groupKey: '石头明细', sourceType: 'custom', auxiliaryInfo: '自定义明细', unitPrice: '8', quantity: '1', subtotal: '8', note: '', fieldValues: { unitPrice: '8', quantity: '1' } },
  ]
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: customZirconRows,
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 0, 金值: 0, 倒模费: 0, 石头成本: 13, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 13 },
        subtotal: 13,
        multiplier: 1.04,
        result: 13.52,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '套链（链条+吊坠）', 银价: '16', 倒模重量: '9.2' },
          rows: customZirconRows,
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  const formula = page.locator('section[aria-labelledby="quoter-cost-formula-title"]')
  await expect(formula.locator('div').filter({ hasText: /^13\.00石头成本合计$/ })).toBeVisible()
  const totalFee = laborFeeTotalTrigger(page)
  await expect(totalFee).toContainText('5.00 元')
  const breakdown = await laborFeeTotalBreakdown(page)
  await expect(breakdown.getByRole('gridcell', { name: /石头成本/ })).toContainText('5.00 元')
})

test('labor fee total includes base fee', async ({ page }) => {
  await mockLaborAuth(page, { detail: { ...laborDetail, material: '10K', style: '戒指' } })
  const baseFeeRows = [
    { id: 'base-1', groupKey: '胚底费', sourceType: 'custom', auxiliaryInfo: '规格：2.5g', unitPrice: '11', quantity: '1', subtotal: '', note: '' },
    { id: 'set-1', groupKey: '镶工费', sourceType: 'custom', auxiliaryInfo: '', unitPrice: '3', quantity: '1', subtotal: '', note: '' },
  ]
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: baseFeeRows,
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 3, 焊接费: 0, 其他费: 0, 胚底费: 11, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 14, 电镀费合计: 0, 石头成本合计: 0 },
        subtotal: 14,
        multiplier: 1.04,
        result: 14.56,
        inputs: {
          material: '10K',
          fields: { 材质: '10K', 款式: '戒指' },
          rows: baseFeeRows,
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  const totalFee = laborFeeTotalTrigger(page)
  await expect(totalFee).toContainText('14.00 元')
  const breakdown = await laborFeeTotalBreakdown(page)
  await expect(breakdown.getByRole('gridcell', { name: /胚底费/ })).toContainText('11.00 元')
  await expect(breakdown.getByRole('gridcell', { name: /镶工费/ })).toContainText('3.00 元')
})

test('semi-finished weight treats chain length 50 with catalog meter rates as 50cm', async ({ page }) => {
  await mockLaborAuth(page, { detail: { ...laborDetail, specification: '', silverPrice: '16', semiFinishedWeight: '' } })
  const chainRow = {
    id: 'chain-1',
    groupKey: '链条明细',
    sourceType: 'reference',
    auxiliaryInfo: '链条名称：软金龙；链条规格：1.8mm',
    unitPrice: '',
    quantity: '',
    subtotal: '',
    note: '',
    fieldValues: { unitFee: '7.69', length: '50', unit: 'm' },
    referenceSnapshot: { fields: { '单位重量(g)': 7.69, '单位工费(CNY)': 7.69, 链条名称: '软金龙', '链条规格(mm)': '1.8' } },
  }
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: [chainRow],
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 147.2, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 384.5, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 384.5, 电镀费合计: 0, 石头成本合计: 0 },
        subtotal: 531.7,
        multiplier: 1,
        result: 531.7,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '套链（链条+吊坠）', 银价: '16', 倒模重量: '9.2' },
          rows: [chainRow],
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.locator('#labor-product-info label').filter({ hasText: '半成品重量' }).locator('input')).toHaveValue('3.85')
  const formula = page.locator('section[aria-labelledby="quoter-cost-formula-title"]')
  await expect(formula.getByRole('button', { name: /3\.85\s*半成品工费/ })).toBeVisible()
  await expect(page.locator('#labor-product-info label').filter({ hasText: '半成品重量' }).locator('input')).not.toHaveValue('384.5')
  await formula.getByRole('button', { name: /3\.85\s*半成品工费/ }).click()
  const dialog = page.getByRole('dialog', { name: '半成品工费明细' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '切换为CM' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByRole('button', { name: '切换为INCH' })).toHaveAttribute('aria-pressed', 'false')
  const chainInputs = dialog.locator('tbody tr').first().locator('input')
  await expect(chainInputs.nth(0)).toHaveValue('50')
  await expect(chainInputs.nth(1)).toHaveValue('3.85')
})

test('shows stone-chain automatic subtotal and inch length in the formula editor', async ({ page }) => {
  await mockLaborAuth(page, { detail: { ...laborDetail, style: '石位链-手链', specification: '链长: 7.5inch', silverPrice: '16' } })
  const stoneChainRow = {
    id: 'stone-chain-1',
    groupKey: '石位链工费',
    sourceType: 'reference',
    auxiliaryInfo: '石头材质：锆石；石头形状：圆形；石头等级：5A；品质要求：普通品质；石头尺寸：3；长度：7.5；石头粒数：62',
    unitPrice: '32.98',
    quantity: '1',
    subtotal: '',
    note: '',
    fieldValues: { unitPrice: '32.98', quantity: '1' },
    referenceSnapshot: {
      fields: {
        石头材质: ['锆石'],
        石头形状: '圆形',
        石头等级: '5A',
        品质要求: '普通品质',
        石头尺寸: 3,
        长度: 7.5,
        石头粒数: 62,
        '工费(CNY)': 32.98,
      },
    },
  }
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: [stoneChainRow],
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 32.98, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 32.98, 电镀费合计: 0, 石头成本合计: 0 },
        subtotal: 32.98,
        multiplier: 1.04,
        result: 34.2992,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '石位链-手链', 银价: '16', 倒模重量: '9.2' },
          rows: [stoneChainRow],
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.locator('#labor-product-info label').filter({ hasText: '半成品重量' }).locator('input')).toBeVisible()
  const formula = page.locator('section[aria-labelledby="quoter-cost-formula-title"]')
  await expect(formula.getByRole('button', { name: /0\.00\s*倒模费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /32\.98\s*石位链工费/ })).toBeVisible()
  const totalFee = laborFeeTotalTrigger(page)
  await expect(totalFee).toContainText('32.98 元')
  const breakdown = await laborFeeTotalBreakdown(page)
  await expect(breakdown.getByRole('gridcell', { name: /石位链工费/ })).toContainText('32.98 元')
  await formula.getByRole('button', { name: /32\.98\s*石位链工费/ }).click()
  const dialog = page.getByRole('dialog', { name: '石位链工费明细' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('长度(inch)：7.5')).toBeVisible()
  const row = dialog.locator('tbody tr').first()
  const inputs = row.locator('input')
  await expect(inputs.nth(0)).toHaveValue('32.98')
  await expect(inputs.nth(1)).toHaveValue('1')
  await expect(inputs.nth(2)).toHaveValue('32.98')
  await expect(row.getByText('—', { exact: true })).toHaveCount(0)
  await expect(dialog.locator('tbody tr').last()).toContainText('合计')
  await expect(dialog.locator('tbody tr').last()).toContainText('32.98')
})

test('marks labor image tabs without attachments as 无', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().url().includes('/e2e-labor-001/') || route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...laborDetail,
        productImages: [{ url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', name: '产品图.png' }],
      }),
    })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '产品图', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: '产品图', exact: true })).toBeEnabled()
  await expect(page.getByRole('tab', { name: '产品图（无）', exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: '包装图（无）', exact: true })).toBeDisabled()
  await expect(page.getByRole('tab', { name: 'LOGO图（无）', exact: true })).toBeDisabled()
  await expect(page.getByRole('tab', { name: 'CAD图（无）', exact: true })).toBeDisabled()
  await expect(page.getByRole('img', { name: '产品图.png' })).toBeVisible()
  await page.getByRole('button', { name: '放大查看产品图.png' }).click()
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('img', { name: '产品图.png' })).toBeVisible()
  await viewer.getByRole('button', { name: '关闭图片预览' }).click()
  await expect(viewer).toHaveCount(0)

  await page.getByRole('tab', { name: 'CAD图（无）', exact: true }).click({ force: true })
  await expect(page.getByRole('tab', { name: '产品图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'CAD图（无）', exact: true })).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByRole('img', { name: '产品图.png' })).toBeVisible()
})

test('switches labor image categories without mounting hidden category images', async ({ page }) => {
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().url().includes('/e2e-labor-001/') || route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...laborDetail,
        productImages: [{ url: `${pixel}#product`, name: '产品图.png' }],
        packagingImages: [{ url: `${pixel}#packaging`, name: '包装图.png' }],
        logoImages: [{ url: `${pixel}#logo`, name: 'LOGO图.png' }],
        cadImages: [{ url: `${pixel}#cad`, name: 'CAD图.png' }],
      }),
    })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('img', { name: '产品图.png' })).toBeVisible()
  await expect(page.locator('#labor-product-info img[src$="#packaging"]')).toHaveCount(0)
  await expect(page.locator('#labor-product-info img[src$="#logo"]')).toHaveCount(0)
  await expect(page.locator('#labor-product-info img[src$="#cad"]')).toHaveCount(0)

  await page.getByRole('tab', { name: '包装图', exact: true }).click()
  await expect(page.getByRole('tab', { name: '包装图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('img', { name: '包装图.png' })).toBeVisible()

  await page.getByRole('tab', { name: 'CAD图', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'CAD图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('img', { name: 'CAD图.png' })).toBeVisible()
  await expect(page.getByRole('img', { name: '产品图.png' })).toHaveCount(0)

  await page.getByRole('tab', { name: 'LOGO图', exact: true }).click()
  await expect(page.getByRole('img', { name: 'LOGO图.png' })).toBeVisible()
})

test('switches multiple images inside each labor image category', async ({ page }) => {
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().url().includes('/e2e-labor-001/') || route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...laborDetail,
        productImages: [
          { url: `${pixel}#product-1`, name: '产品正面.png' },
          { url: `${pixel}#product-2`, name: '产品侧面.png' },
        ],
        packagingImages: [{ url: `${pixel}#packaging`, name: '包装图.png' }],
        logoImages: [{ url: `${pixel}#logo`, name: 'LOGO图.png' }],
        cadImages: [
          { url: `${pixel}#cad-1`, name: 'CAD正面.png' },
          { url: `${pixel}#cad-2`, name: 'CAD侧面.png' },
        ],
      }),
    })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  const pane = page.locator('#labor-product-info')
  await expect(page.getByRole('tab', { name: '产品图 2', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: '包装图', exact: true })).toBeEnabled()
  await expect(page.getByRole('tab', { name: 'LOGO图', exact: true })).toBeEnabled()
  await expect(page.getByRole('tab', { name: 'CAD图 2', exact: true })).toBeEnabled()
  await expect(pane.getByRole('img', { name: '产品正面.png' })).toBeVisible()
  await expect(pane.getByText('1 / 2')).toBeVisible()
  await expect(pane.locator('img[src$="#product-2"]')).toHaveCount(1)
  await expect(pane.locator('img[src$="#cad-2"]')).toHaveCount(0)

  await pane.getByRole('button', { name: '下一张产品图' }).click()
  await expect(pane.getByRole('img', { name: '产品侧面.png' })).toBeVisible()
  await expect(pane.getByText('2 / 2')).toBeVisible()

  await page.getByRole('tab', { name: 'CAD图 2', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'CAD图 2', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(pane.getByRole('img', { name: 'CAD正面.png' })).toBeVisible()
  await expect(pane.locator('img[src$="#cad-2"]')).toHaveCount(1)
  await expect(pane.getByText('1 / 2')).toBeVisible()
  await pane.getByRole('button', { name: '下一张CAD图' }).click()
  await expect(pane.getByRole('img', { name: 'CAD侧面.png' })).toBeVisible()
  await expect(pane.getByRole('img', { name: '产品侧面.png' })).toHaveCount(0)

  await page.getByRole('tab', { name: 'LOGO图', exact: true }).click()
  await expect(pane.getByRole('img', { name: 'LOGO图.png' })).toBeVisible()
  await expect(pane.getByRole('button', { name: '下一张LOGO图' })).toHaveCount(0)
  await expect(pane.getByText('1 / 2')).toHaveCount(0)
})

test('shows business and follower note tags with assigned people', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/comments', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      comments: [
        { id: 'c-business', authorName: '测试业务员', authorUnionId: 'e2e-sales-union', authorAvatarUrl: null, body: '测试备注', commentType: 'business_note', sourceKey: 'business_note', createdAt: '2026-09-09T05:59:04.000Z', attachments: [], mentions: [] },
        { id: 'c-follower', authorName: '测试跟单员', authorUnionId: 'e2e-follow-union', authorAvatarUrl: null, body: '跟单特殊情况测试', commentType: 'follower_note', sourceKey: 'follower_note', createdAt: '2026-09-09T05:59:04.000Z', attachments: [], mentions: [] },
        { id: 'c-quote', authorName: '测试业务员', authorUnionId: 'e2e-sales-union', authorAvatarUrl: null, body: '历史报价评论', commentType: 'general', source: 'quote', createdAt: '2026-08-01T05:59:04.000Z', attachments: [], mentions: [] },
      ],
    }),
  }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await page.route('**/api/users/*/avatar', async (route) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('img', { name: '测试业务员头像' }).first()).toBeVisible()
  await expect(page.getByRole('img', { name: '测试跟单员头像' }).first()).toBeVisible()
  const panel = await expectDockedCommentPanel(page)
  await expect(panel.getByText('测试业务员')).toHaveCount(2)
  await expect(panel.getByRole('img', { name: '测试业务员头像' })).toHaveCount(2)
  await expect(panel.getByText('测试跟单员')).toBeVisible()
  await expect(panel.getByRole('img', { name: '测试跟单员头像' })).toBeVisible()
  await expect(panel.getByText('业务备注')).toBeVisible()
  await expect(panel.getByText('跟单备注')).toBeVisible()
  await expect(panel.getByText('测试备注')).toBeVisible()
  await expect(panel.getByText('跟单特殊情况测试')).toBeVisible()
  await expect(panel.getByText('历史报价评论')).toBeVisible()
  await expect(panel.getByText('关联报价', { exact: true })).toBeVisible()
  await expect(panel.getByText('业务员', { exact: true })).toHaveCount(0)
  await expect(panel.getByText('跟单员', { exact: true })).toHaveCount(0)
})

test('labor comment mention list can search names', async ({ page }) => {
  await mockLaborAuth(page)
  const mentionUsers = [
    { unionId: 'e2e-quoter-union', name: '测试报价员', avatarUrl: null, roleName: '报价员' },
    { unionId: 'e2e-boss-union', name: '测试老板', avatarUrl: null, roleName: '老板' },
    { unionId: 'e2e-admin-union', name: '黄彬琳', avatarUrl: null, roleName: '超级管理员' },
  ]
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/comments/mention-candidates**', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('query') ?? ''
    const users = mentionUsers.filter((user) => !query || user.name.includes(query))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users }) })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  const panel = await expectDockedCommentPanel(page)
  await panel.locator('[contenteditable="true"]').fill('@')
  const picker = panel.getByRole('listbox', { name: '提及人员' })
  await expect(picker.getByLabel('搜索名字')).toBeVisible()
  await expect(picker.getByText('测试老板')).toBeVisible()
  await expect(picker.getByText('测试报价员')).toBeVisible()
  await picker.getByLabel('搜索名字').fill('老板')
  await expect(picker.getByText('测试老板')).toBeVisible()
  await expect(picker.getByText('测试报价员')).toHaveCount(0)
})

test('shows Chinese status labels for associated quote operation records', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [
        { id: 'op-1', kind: 'approval', label: '提交审核', actorName: '黄彬琳', actorUnionId: 'e2e-admin', beforeStatus: 'business_confirmation', afterStatus: 'quote_review', reason: null, createdAt: '2026-08-26T07:07:44.000Z' },
        { id: 'op-2', kind: 'approval', label: '审核通过', actorName: '黄彬琳', actorUnionId: 'e2e-admin', beforeStatus: 'quote_review', afterStatus: 'approved', reason: null, createdAt: '2026-08-26T07:07:54.000Z' },
      ],
      total: 2,
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '操作记录' })).toBeVisible()
  const operationSection = page.getByRole('heading', { name: '操作记录' }).locator('..').locator('..')
  await expect(operationSection).toContainText('提交审核')
  await expect(operationSection).toContainText('业务确认')
  await expect(operationSection).toContainText('报价审核')
  await expect(operationSection.getByText('审核通过').first()).toBeVisible()
  await expect(operationSection).not.toContainText('business_confirmation')
  await expect(operationSection).not.toContainText('quote_review')
  await expect(operationSection.getByText('approved', { exact: true })).toHaveCount(0)
})

test('reader export is shown as 导出确认工费, not 保存报价 or 审核通过', async ({ page }) => {
  await mockLaborAuth(page)
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [
        { id: 'op-export', kind: 'save', label: '导出确认工费', actorName: '邝春丽', actorUnionId: 'e2e-reader', beforeStatus: '审核通过', afterStatus: '审核通过', reason: null, createdAt: '2026-09-21T08:06:52.000Z' },
      ],
      total: 1,
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '操作记录' })).toBeVisible()
  const operationSection = page.getByRole('heading', { name: '操作记录' }).locator('..').locator('..')
  await expect(operationSection.getByText('导出确认工费')).toBeVisible()
  await expect(operationSection.getByText('保存', { exact: true })).toBeVisible()
  await expect(operationSection.getByText('邝春丽')).toBeVisible()
  await expect(operationSection.getByText('保存报价')).toHaveCount(0)
  await expect(operationSection.getByText('审批')).toHaveCount(0)
  await expect(operationSection.getByText('审核通过')).toHaveCount(0)
})

test('quoter detail shows save, submit review and return to follower', async ({ page }) => {
  await mockLaborAuth(page)
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const actions = page.locator('#labor-product-info')
  await expect(actions.getByRole('button', { name: '保存' })).toHaveCount(1)
  await expect(actions.getByRole('button', { name: '提交审核' })).toBeVisible()
  await expect(actions.getByRole('button', { name: '退回跟单' })).toBeVisible()
  await expect(actions.getByRole('button', { name: '撤回审核' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '通过' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '退回报价' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(page.locator('#labor-product-info [data-workspace-action-bar]').getByRole('button')).toHaveText(['编辑', '同步报价', '保存', '提交审核', '加急提交', '工费退回跟单'])
  await expect(page.locator('#labor-product-info [data-workspace-action-bar]').getByRole('button', { name: '提交审核' })).toHaveCSS('background-color', 'rgb(18, 122, 95)')
  await expect(page.locator('#labor-product-info [data-workspace-action-bar]').getByRole('button', { name: '保存' })).toHaveClass(/border-border-strong/)
})

test('labor type stays read-only and is excluded from ordinary detail saves', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborType: '更新工费' },
  })
  let savedFields: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    savedFields = (route.request().postDataJSON() as { fields?: Record<string, unknown> } | null)?.fields ?? null
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const productInfo = page.locator('#labor-product-info')
  await expect(productInfo.getByText('更新工费', { exact: true })).toBeVisible()
  await expect(productInfo.getByRole('button', { name: '工费类型' })).toHaveCount(0)
  await productInfo.getByLabel('客户名称', { exact: true }).fill('普通编辑测试')
  await productInfo.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(savedFields?.客户名称).toBe('普通编辑测试')
  expect(savedFields).not.toHaveProperty('工费类型')
  await expect(productInfo.getByText('更新工费', { exact: true })).toBeVisible()
})

test('quoter can submit review from the detail page', async ({ page }) => {
  await mockLaborAuth(page)
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '老板审核', laborType: '原始工费', contractStatus: '未下发' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await page.locator('#labor-product-info').getByRole('button', { name: '提交审核' }).click()
  await expect(page.getByRole('status').filter({ hasText: '提交审核已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'submit_review', reason: '' })
  await expect(page.locator('#labor-product-info').getByText('原始工费', { exact: true })).toBeVisible()
})

test('quoter can 加急提交 from the detail split button', async ({ page }) => {
  await mockLaborAuth(page)
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '老板审核', laborType: '原始工费', contractStatus: '未下发', urgentAt: '2026-09-24T08:00:00.000Z' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await page.locator('#labor-product-info').getByRole('button', { name: '加急提交' }).click()
  await page.getByRole('menuitem', { name: '加急提交' }).click()
  await expect(page.getByRole('status').filter({ hasText: '加急提交已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'submit_review', reason: '', urgent: true })
})

test('quoter can withdraw review from the detail page', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborStatus: '老板审核', bossSavedAfterSubmit: false },
  })
  let posted: Record<string, unknown> | null = null
  let saved = false
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    return route.fallback()
  })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '报价处理', laborType: '原始工费', contractStatus: '未下发' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const actions = page.locator('#labor-product-info')
  const withdraw = actions.getByRole('button', { name: '撤回提交', exact: true })
  await expect(withdraw).toBeVisible()
  await expect(actions.getByRole('button', { name: '加急', exact: true })).toBeVisible()
  await expect(actions.getByRole('button', { name: '保存' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '从其他报价同步' })).toHaveCount(0)
  await withdraw.click()
  const dialog = page.getByRole('dialog', { name: '撤回提交' })
  await expect(dialog).toContainText('工费核算中')
  await dialog.getByRole('button', { name: '撤回提交' }).click()
  await expect(page.getByRole('status').filter({ hasText: '撤回提交已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'withdraw_review', reason: '' })
  expect(saved).toBe(false)
  await expect(page).toHaveURL(/\/labor-fee\/e2e-labor-001/)
})

test('quoter can 加急 an in-review labor and the header shows 【加急】', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborStatus: '老板审核', urgentAt: '2026-09-24T07:00:00.000Z', bossSavedAfterSubmit: false },
  })
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '老板审核', laborType: '原始工费', contractStatus: '未下发', urgentAt: '2026-09-24T08:00:00.000Z' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const header = page.getByLabel('当前飞书记录信息')
  await expect(header.getByText('【加急】')).toBeVisible()
  await expect(header).toHaveClass(/border-border-strong/)
  await expect(header).not.toHaveClass(/bg-\[#fff5f2\]/)
  await expect(page.locator('#labor-product-info')).not.toHaveClass(/bg-\[#fff5f2\]/)
  await page.locator('#labor-product-info').getByRole('button', { name: '加急', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '加急已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'urgent', reason: '' })
})

test('quoter cannot withdraw after the boss has saved', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborStatus: '老板审核', bossSavedAfterSubmit: true },
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const withdraw = page.locator('#labor-product-info').getByRole('button', { name: '撤回提交', exact: true })
  await expect(withdraw).toBeVisible({ timeout: 15_000 })
  await expect(withdraw).toBeDisabled()
  await expect(withdraw).toHaveAttribute('title', '老板已保存过该工费，不能撤回审核')
})

test('quoter return to follower requires a reason in the confirm dialog', async ({ page }) => {
  await mockLaborAuth(page)
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '退回跟单', laborType: '原始工费', contractStatus: '未下发' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await page.locator('#labor-product-info').getByRole('button', { name: '退回跟单' }).click()
  const dialog = page.getByRole('dialog', { name: '退回跟单' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '退回跟单' })).toBeDisabled()
  await dialog.getByLabel('原因').fill('跟单资料不全')
  await dialog.getByRole('button', { name: '退回跟单' }).click()
  await expect(page.getByRole('status').filter({ hasText: '退回跟单已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'return_to_follower', reason: '跟单资料不全' })
})

test('boss can approve without final price or plate fee', async ({ page }) => {
  await mockLaborAuth(page, {
    user: {
      user: {
        unionId: 'e2e-boss-union',
        name: '测试老板',
        enName: null,
        email: 'boss@example.com',
        avatarUrl: null,
        roles: [{ code: 'boss', name: '老板' }],
      },
    },
    detail: { ...laborDetail, laborStatus: '老板审核', finalPrice: null, finalPlateFee: null },
  })
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '审核通过', laborType: '原始工费', contractStatus: '未下发' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const actions = page.locator('#labor-product-info')
  await expect(actions.getByRole('button', { name: '保存' })).toBeVisible()
  await expect(actions.getByRole('button', { name: '从其他报价同步' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '通过' })).toBeVisible()
  await expect(actions.getByRole('button', { name: '退回报价' })).toBeVisible()
  await expect(page.locator('#labor-product-info [data-workspace-action-bar]').getByRole('button')).toHaveText(['保存', '通过', '退回报价'])
  await expect(actions.getByRole('button', { name: '加急', exact: true })).toHaveCount(0)
  await expect(page.locator('#labor-product-info [data-workspace-action-bar]').getByRole('button', { name: '通过' })).toHaveCSS('background-color', 'rgb(18, 122, 95)')
  await expect(actions.getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '撤回审核' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '退回跟单' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '涨价工费' })).toHaveCount(0)
  await expect(page.getByLabel('核定工费', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('供应商版费', { exact: true })).toHaveValue('')
  await expect(laborFeeTotalTrigger(page)).toBeVisible()
  await actions.getByRole('button', { name: '通过' }).click()
  await expect(page.getByRole('status').filter({ hasText: '审核通过已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'approve', reason: '' })
})

test('工费详情长生产要求在窗口切换后正确换行和滚动', async ({ page }) => {
  const productionRequirements = '请核对戒圈尺寸和镶石位置。'.repeat(25)
  await mockLaborAuth(page, { detail: { ...laborDetail, productionRequirements } })
  await page.goto('/labor-fee/e2e-labor-001')
  const requirements = page.locator('#labor-product-info').getByLabel('生产要求')
  await expect(requirements).toHaveValue(productionRequirements, { timeout: 15_000 })
  for (const width of [900, 1440, 900]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(requirements).toHaveCSS('overflow-y', width === 1440 ? 'auto' : 'hidden')
    await expect.poll(() => requirements.evaluate(element => element.scrollHeight > element.clientHeight + 2)).toBe(width === 1440)
    await expect(requirements).toHaveValue(productionRequirements)
  }
})

test('boss can withdraw approval from 审核通过 without saving draft', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('error', event => {
      if (event.message.startsWith('ResizeObserver loop')) document.documentElement.dataset.resizeError = event.message
    })
  })
  await mockLaborAuth(page, {
    user: {
      user: {
        unionId: 'e2e-boss-union',
        name: '测试老板',
        enName: null,
        email: 'boss@example.com',
        avatarUrl: null,
        roles: [{ code: 'boss', name: '老板' }],
      },
    },
    detail: { ...laborDetail, laborStatus: '审核通过', contractStatus: '已下发' },
  })
  let posted: Record<string, unknown> | null = null
  let saved = false
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    return route.fallback()
  })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: '老板审核', laborType: '原始工费', contractStatus: '已撤回' }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const actions = page.locator('#labor-product-info')
  const withdraw = actions.getByRole('button', { name: '撤销通过', exact: true })
  await expect(withdraw).toBeVisible()
  await expect(actions.getByRole('button', { name: '审核通过', exact: true })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '退回报价员', exact: true })).toHaveCount(0)
  await withdraw.click()
  const dialog = page.getByRole('dialog', { name: '撤销通过', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('合同管理状态改为待提交变更')
  await dialog.getByRole('button', { name: '撤销通过', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '撤销通过已完成' })).toBeVisible()
  expect(posted).toEqual({ action: 'withdraw_approval', reason: '' })
  expect(saved).toBe(false)
  await expect(page.locator('#labor-product-info')).toHaveAttribute('data-withdrawn', 'true')
  expect(await page.locator('html').getAttribute('data-resize-error')).toBeNull()
})

test('withdrawn labor detail uses a gold product card border', async ({ page }) => {
  await mockLaborAuth(page, {
    user: {
      user: {
        unionId: 'e2e-boss-union',
        name: '测试老板',
        enName: null,
        email: 'boss@example.com',
        avatarUrl: null,
        roles: [{ code: 'boss', name: '老板' }],
      },
    },
    detail: { ...laborDetail, laborStatus: '老板审核', contractStatus: '已撤回' },
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.locator('#labor-product-info')).toHaveAttribute('data-withdrawn', 'true')
})

test('approved quoter detail does not show 更新工费 or 涨价工费', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborStatus: '审核通过' },
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const actions = page.locator('#labor-product-info')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(actions.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '涨价工费' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '保存' })).toHaveCount(0)
})

test('eligible historical multi-dimensional table labor can submit a single update from its detail', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborStatus: '审核通过', contractStatus: '已下发', canUpdateBitableLabor: true },
  })
  let actionBody: Record<string, unknown> | null = null
  let detailSaves = 0
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/actions', async (route) => {
    actionBody = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: '报价处理', laborType: '更新工费', contractStatus: '已撤回' }) })
  })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() === 'PUT') detailSaves += 1
    return route.fallback()
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await page.getByRole('button', { name: '更新工费' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '更新工费' }).click()
  await expect.poll(() => actionBody).toMatchObject({ action: 'update_labor' })
  expect(detailSaves).toBe(0)
  await expect(page.locator('#labor-product-info')).toContainText('更新工费')
})

test('涨价工费 details save 修改供应商 instead of formula 供应商', async ({ page }) => {
  await mockLaborAuth(page, {
    detail: { ...laborDetail, laborType: '涨价工费', laborStatus: '报价处理', modifiedSupplier: '测试供应商' },
  })
  let putBody: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    putBody = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const supplier = page.getByLabel('供应商', { exact: true })
  await expect(supplier).toHaveValue('测试供应商')
  await supplier.fill('新供应商')
  await page.locator('#labor-product-info').getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  const fields = (putBody?.fields ?? {}) as Record<string, string>
  expect(fields.修改供应商).toBe('新供应商')
})

test('labor detail keeps 生产要求 read-only for the quoter', async ({ page }) => {
  await mockLaborAuth(page)
  let putFields: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001**', async (route) => {
    const url = route.request().url()
    if (url.includes('/comments') || url.includes('/operation-records') || url.includes('/actions') || url.includes('/images') || url.includes('/references') || url.includes('/detail-rows')) {
      return route.fallback()
    }
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { fields?: Record<string, unknown> }
      putFields = body.fields ?? null
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(laborDetail),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const product = page.locator('#labor-product-info')
  const requirements = product.getByLabel('生产要求')
  await expect(requirements).toHaveValue('工费详情页生产要求测试')
  await expect(requirements).not.toBeEditable()
  await expect(page.getByRole('dialog', { name: '生产要求' })).toHaveCount(0)
  await product.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(putFields?.生产要求).toBeUndefined()
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.locator('#labor-product-info').getByLabel('生产要求')).toHaveValue('工费详情页生产要求测试')
  await expect(page.locator('#labor-product-info').getByLabel('生产要求')).not.toBeEditable()
})

test('labor detail saves 款式 locally and reopens the saved value', async ({ page }) => {
  const saved = { 材质: 'S925', 款式: '吊坠' }
  await mockLaborAuth(page, {
    detail: { ...laborDetail, material: 'S925', style: '吊坠' },
  })
  let putFields: Record<string, unknown> | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001**', async (route) => {
    const url = route.request().url()
    if (url.includes('/comments') || url.includes('/operation-records') || url.includes('/actions') || url.includes('/images') || url.includes('/references') || url.includes('/detail-rows')) {
      return route.fallback()
    }
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { fields?: Record<string, unknown> }
      putFields = body.fields ?? null
      if (typeof body.fields?.材质 === 'string') saved.材质 = body.fields.材质
      if (typeof body.fields?.款式 === 'string') saved.款式 = body.fields.款式
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...laborDetail, material: saved.材质, style: saved.款式 }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const product = page.locator('#labor-product-info')
  await expectFieldValue(product.getByRole('combobox', { name: '材质' }), 'S925')
  await expectFieldValue(product.getByRole('combobox', { name: '款式' }), '吊坠')
  await selectFieldValue(product.getByRole('combobox', { name: '材质' }), '14K')
  await selectFieldValue(product.getByRole('combobox', { name: '款式' }), '套链（链条+吊坠）')
  await product.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(putFields?.材质).toBe('14K')
  expect(putFields?.款式).toBe('套链（链条+吊坠）')
  await page.goto('/labor-fee/e2e-labor-001')
  await expectFieldValue(page.locator('#labor-product-info').getByRole('combobox', { name: '材质' }), '14K')
  await expectFieldValue(page.locator('#labor-product-info').getByRole('combobox', { name: '款式' }), '套链（链条+吊坠）')
})

test('opens formula stone-row images in the shared preview without closing the editor', async ({ page }) => {
  await mockLaborAuth(page)
  const stoneRow = {
    id: 'stone-1',
    groupKey: '石头明细',
    sourceType: 'reference',
    auxiliaryInfo: '石头材质：锆石',
    unitPrice: '10',
    quantity: '1',
    subtotal: '10',
    note: '',
    imageUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
    fieldValues: { unitPrice: '10', quantity: '1', subtotal: '10' },
  }
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: [stoneRow],
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 0, 金值: 0, 倒模费: 0, 石头成本: 10, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 0, 电镀费合计: 0, 石头成本合计: 10 },
        subtotal: 10,
        multiplier: 1,
        result: 10,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '套链（链条+吊坠）', 银价: '16', 倒模重量: '9.2' },
          rows: [stoneRow],
        },
      },
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await page.getByRole('button', { name: /石头成本/ }).click()
  const formulaDialog = page.getByRole('dialog', { name: '石头明细' })
  await expect(formulaDialog).toBeVisible()
  await formulaDialog.getByRole('button', { name: '放大查看石头明细图片' }).click()
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('img', { name: '石头明细图片' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(formulaDialog).toBeVisible()
  await formulaDialog.getByRole('button', { name: '关闭费用明细编辑' }).click()
  await expect(formulaDialog).toHaveCount(0)
})

test('labor fee reader has no save or workflow actions', async ({ page }) => {
  await mockLaborAuth(page, {
    user: {
      user: {
        unionId: 'e2e-reader-union',
        name: '确认工费只读',
        enName: null,
        email: 'reader@example.com',
        avatarUrl: null,
        roles: [{ code: 'workspace_reader', name: '确认工费只读' }],
        workspaceScopes: { read: ['labor'], edit: [] },
      },
    },
  })
  const loaded = page.waitForResponse(response => response.url().endsWith('/api/labor-fee-confirmations/e2e-labor-001') && response.request().method() === 'GET')
  await page.goto('/labor-fee/e2e-labor-001')
  expect((await loaded).status()).toBe(200)
  const actions = page.locator('#labor-product-info')
  await expect(actions.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(actions).toContainText('工费详情页生产要求测试')
  await expect(actions.getByRole('button', { name: '保存' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '从其他报价同步' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '通过' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '退回报价' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '退回跟单' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: '涨价工费' })).toHaveCount(0)
  await expect(laborFeeTotalTrigger(page)).toHaveCount(0)
})

test('quoter can sync same material and style labor records onto labor detail then save', async ({ page }) => {
  await mockLaborAuth(page)
  let savedFields: Record<string, unknown> | null = null
  let savedRows: unknown[] | null = null
  let savedSource: string | undefined
  let commentsReadAfterSync = false
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/comments', async (route) => {
    if (savedSource) commentsReadAfterSync = true
    return route.fulfill({ json: { comments: [] } })
  })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/sync-candidates**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      candidates: [{ recordId: 'e2e-source-001', customer: 'APE158-14K', status: '审核通过', description: '同源款式工费', updatedAt: '2026-09-16T09:00:00.000Z' }],
      page: 1,
      pageSize: 20,
      total: 1,
    }),
  }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/sync-preview', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      source: { recordId: 'e2e-source-001', customer: '同步源客户', updatedAt: '2026-09-16T09:00:00.000Z' },
      castingWeight: '11.5g',
      rows: [{ id: 's-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '7', quantity: '2', subtotal: '14', auxiliaryInfo: '', note: '' }],
    }),
  }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    savedFields = (route.request().postDataJSON() as { fields?: Record<string, unknown> } | null)?.fields ?? null
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => {
    if (route.request().method() === 'PUT') {
      savedRows = (route.request().postDataJSON() as { rows?: unknown[] } | null)?.rows ?? []
      savedSource = route.request().postDataJSON().syncSourceRecordId
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: savedRows }) })
    }
    return route.fallback()
  })

  await page.goto('/labor-fee/e2e-labor-001')
  const productInfo = page.locator('#labor-product-info')
  await expect(productInfo.getByRole('button', { name: '从其他报价同步' })).toBeVisible()
  await productInfo.getByRole('button', { name: '从其他报价同步' }).click()
  const modal = page.getByRole('dialog', { name: '从其他工费同步' })
  await expect(modal).toContainText('仅显示相同材质和款式的工费审核记录')
  await expect(modal).toContainText('倒模重量（如有）、全部报价明细（含倒模费）')
  await expect(modal).toContainText('报价员备注和有权查看的私密备注')
  await expect(modal).toContainText('SKU')
  await expect(modal).not.toContainText('S925、合金或铜')
  await expect(modal).not.toContainText('珠宝报价')
  await modal.getByRole('button', { name: '选择e2e-source-001' }).click()
  await expect(page.getByText('已载入倒模重量、报价明细和备注，请点击保存')).toBeVisible()
  await expect(productInfo.getByLabel('倒模重量', { exact: true })).toHaveValue('11.5')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' })).toBeVisible()
  expect(savedFields?.倒模重量).toBe('11.5')
  expect(savedSource).toBe('e2e-source-001')
  await expect.poll(() => commentsReadAfterSync).toBe(true)
  expect(savedRows?.some((row) => row && typeof row === 'object' && (row as { id?: string }).id === 's-stone')).toBe(true)
})

test('gold labor quotes still show sync when material and style are set', async ({ page }) => {
  await mockLaborAuth(page, { detail: { ...laborDetail, material: '18K', style: '戒指', castingWeight: '' } })
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.locator('#labor-product-info').getByRole('button', { name: '从其他报价同步' })).toBeVisible()
})

test('hides labor sync when style is empty', async ({ page }) => {
  await mockLaborAuth(page, { detail: { ...laborDetail, style: '' } })
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.locator('#labor-product-info').getByRole('button', { name: '从其他报价同步' })).toHaveCount(0)
})

test('quoter can search and link a jewelry quote from empty related quote id', async ({ page }) => {
  const currentDetail = { ...laborDetail, relatedQuoteId: null as string | null }
  await mockLaborAuth(page, { detail: currentDetail })
  let linkedId: string | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/related-quote-candidates**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      candidates: [{ recordId: 'recvLinkedQuote', customer: 'GSR1546-S-7', status: '审核通过', description: '银戒指', updatedAt: '2026-10-09T09:00:00.000Z' }],
      page: 1,
      pageSize: 20,
      total: 1,
    }),
  }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/related-quote', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    linkedId = (route.request().postDataJSON() as { quoteRecordId?: string }).quoteRecordId ?? null
    currentDetail.relatedQuoteId = 'recvLinkedQuote'
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, relatedQuoteId: 'recvLinkedQuote' }),
    })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const header = page.getByLabel('当前飞书记录信息')
  await expect(header.getByRole('button', { name: '选择关联报价' })).toBeVisible()
  await expect(header.getByText('recvtnFYS9SK4A')).toHaveCount(0)
  await header.getByRole('button', { name: '选择关联报价' }).click()
  const modal = page.getByRole('dialog', { name: '选择关联报价' })
  await expect(modal).toContainText('搜索珠宝报价并关联到当前工费')
  await expect(modal.getByText('GSR1546-S-7')).toBeVisible()
  await modal.getByRole('button', { name: '选择recvLinkedQuote' }).click()
  await expect(page.getByText('已关联报价')).toBeVisible()
  expect(linkedId).toBe('recvLinkedQuote')
  await expect(header).toContainText('recvLinkedQuote')
  await expect(header.getByRole('button', { name: '选择关联报价' })).toHaveCount(0)
  await expect(header.getByRole('button', { name: '修改关联报价' })).toBeVisible()
})

test('boss cannot link an empty related quote id', async ({ page }) => {
  await mockLaborAuth(page, {
    user: {
      user: {
        unionId: 'e2e-boss-union',
        name: '测试老板',
        enName: null,
        email: 'boss@example.com',
        avatarUrl: null,
        roles: [{ code: 'boss', name: '老板' }],
      },
    },
    detail: { ...laborDetail, relatedQuoteId: null, laborStatus: '老板审核' },
  })
  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const header = page.getByLabel('当前飞书记录信息')
  await expect(header.getByText('关联报价 ID')).toBeVisible()
  await expect(header.getByRole('button', { name: '选择关联报价' })).toHaveCount(0)
})

test('already linked related quote id can be changed', async ({ page }) => {
  const currentDetail = { ...laborDetail, relatedQuoteId: 'recvtnFYS9SK4A' as string | null }
  await mockLaborAuth(page, { detail: currentDetail })
  let linkedId: string | null = null
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/related-quote-candidates**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      candidates: [{ recordId: 'recvReplacement', customer: 'MOE57-14K', status: '审核通过', description: '更换后的报价', updatedAt: '2026-10-10T09:00:00.000Z' }],
      page: 1,
      pageSize: 20,
      total: 1,
    }),
  }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/related-quote', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    linkedId = (route.request().postDataJSON() as { quoteRecordId?: string }).quoteRecordId ?? null
    currentDetail.relatedQuoteId = 'recvReplacement'
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, relatedQuoteId: 'recvReplacement' }),
    })
  })

  await page.goto('/labor-fee/e2e-labor-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const header = page.getByLabel('当前飞书记录信息')
  await expect(header.getByRole('button', { name: '修改关联报价' })).toHaveText('recvtnFYS9SK4A')
  await header.getByRole('button', { name: '修改关联报价' }).click()
  const modal = page.getByRole('dialog', { name: '选择关联报价' })
  await expect(modal).toContainText('选错了再点顶栏关联报价 ID 即可更换')
  await modal.getByRole('button', { name: '选择recvReplacement' }).click()
  await expect(page.getByText('已更换关联报价')).toBeVisible()
  expect(linkedId).toBe('recvReplacement')
  await expect(header.getByRole('button', { name: '修改关联报价' })).toHaveText('recvReplacement')
})

test('related quote picker sticky header covers scrolled rows', async ({ page }) => {
  await mockLaborAuth(page, { detail: { ...laborDetail, relatedQuoteId: null } })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/related-quote-candidates**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      candidates: Array.from({ length: 20 }, (_, index) => ({
        recordId: `recvRow${index}`,
        customer: `SKU-${index}`,
        status: '审核通过',
        description: index === 1 ? '1.5mm圆柱镶嵌石2粒颜色漏出表头' : `描述${index}`,
        updatedAt: '2026-10-10T09:00:00.000Z',
      })),
      page: 1,
      pageSize: 20,
      total: 20,
    }),
  }))

  await page.goto('/labor-fee/e2e-labor-001')
  await page.getByLabel('当前飞书记录信息').getByRole('button', { name: '选择关联报价' }).click()
  const modal = page.getByRole('dialog', { name: '选择关联报价' })
  await expect(modal.getByRole('columnheader', { name: /产品描述/ })).toBeVisible()
  const scroller = modal.locator('[data-candidate-table-scroller]')
  await scroller.evaluate((node) => { node.scrollTop = 96 })
  await expect.poll(async () => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  await expect(modal.getByRole('columnheader', { name: '序号' })).toBeVisible()
  await expect(modal.getByRole('columnheader', { name: /产品描述/ })).toBeVisible()
  await expect(modal.getByText('SKU-2')).toBeVisible()
})
