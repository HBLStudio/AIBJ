import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { mockEmptyQuoteComments } from './mockComments'

async function mockSyncSave(page: Page, failFirst?: 'pricing' | 'sync', sourceType: 'quote' | 'labor' = 'quote', sourceWeight = '2.8', sourceBusinessId?: string) {
  let goldPrice = ''
  let castingWeight = '2.8'
  let applied = false
  let failed = false
  const writes: string[] = []
  const draftIds: string[] = []
  const calculation = () => calculateQuoteCost('14K', { 材质: '14K', 款式: '耳钉', 倒模重量: castingWeight, 足金金价: goldPrice }, [])
  const quote = () => ({
    feishuRecordId: 'e2e-sync-target', localId: 'e2e-sync-local', item: '14K 耳钉',
    material: '14K', style: '耳钉', customer: 'Cha Diamonds', status: '报价审核',
    amount: '', image: null, images: [], submittedAt: '', description: '14K 白金/实验室培育钻石',
    salesperson: '测试业务员', salespersonUnionId: 'e2e-sales-union',
    quoter: '测试报价员', quoterUnionId: 'e2e-quoter-union',
    recognitionResult: JSON.stringify({ 倒模重量: castingWeight, 品质要求: '高品质' }),
    canEdit: true, calculation: calculation(),
  })
  await mockEmptyQuoteComments(page)
  await page.route('**/api/quotes/e2e-sync-target/comments', (route) => route.fulfill({ json: { comments: applied ? [
    { id: 'synced-note', body: '同步报价员备注', authorName: '原报价员', authorUnionId: 'e2e-quoter-union', commentType: 'quoter_note', createdAt: '2026-10-23T00:00:00Z', attachments: [], mentions: [] },
  ] : [] } }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: {
    user: { unionId: 'e2e-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] },
  } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-sync-target', (route) => route.fulfill({ json: quote() }))
  await page.route('**/api/quotes/e2e-sync-target/operation-records**', (route) => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/e2e-sync-target/detail-rows', (route) => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route('**/api/quotes/e2e-sync-target/pricing-inputs**', async (route) => {
    if (route.request().method() === 'PUT') {
      writes.push('pricing')
      if (failFirst === 'pricing' && !failed) {
        failed = true
        await route.fulfill({ status: 400, json: { error: 'quote_pricing_save_failed', requestId: 'pricing-failed' } })
        return
      }
      goldPrice = String(route.request().postDataJSON().goldPrice)
    }
    await route.fulfill({ json: {
      semiFinishedWeight: '0', silverPrice: '', silverPriceSource: 'auto', goldPrice, quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: calculation(), canEdit: true, canEditGoldPrice: true, canEditLinks: true,
      showLinks: true, showSemiFinishedWeight: true, showSilverPrice: false, showGoldPrice: true, canManageSilverPrice: false,
    } })
  })
  await page.route('**/api/quotes/e2e-sync-target/sync-candidates**', (route) => {
    const matches = !sourceBusinessId || new URL(route.request().url()).searchParams.get('query') === sourceBusinessId
    return route.fulfill({ json: {
      candidates: matches ? [{ recordId: 'e2e-sync-source', businessId: sourceBusinessId, customer: '来源客户', status: '业务确认', description: '来源明细', updatedAt: '2026-10-15T00:00:00Z' }] : [],
      page: 1, pageSize: 20, total: matches ? 1 : 0,
    } })
  })
  await page.route('**/api/quotes/e2e-sync-target/sync-drafts', (route) => {
    expect(route.request().postDataJSON()).toEqual({ sourceRecordId: 'e2e-sync-source', sourceType })
    return route.fulfill({ json: {
    draftId: 'e2e-sync-draft', source: { recordId: 'e2e-sync-source', customer: '来源客户', updatedAt: '2026-10-15T00:00:00Z' },
    product: { customer: 'Cha Diamonds', specification: '', qualityRequirement: '高品质', castingWeight: sourceWeight },
    rows: [], pricing: { silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [] },
    } })
  })
  await page.route('**/api/quotes/e2e-sync-target/sync-drafts/apply', async (route) => {
    writes.push('sync')
    draftIds.push(route.request().headers()['idempotency-key'])
    if (failFirst === 'sync' && !failed) {
      failed = true
      await route.fulfill({ status: 400, json: { error: 'sync_draft_apply_failed' } })
      return
    }
    castingWeight = sourceWeight
    applied = true
    await route.fulfill({ json: { applied: true, draftId: 'e2e-sync-draft', version: 2 } })
  })
  await page.goto('/quotes/e2e-sync-target')
  await expect(page.getByLabel('足金金价')).toHaveValue('')
  await page.getByLabel('足金金价').fill('898.56')
  await page.getByRole('button', { name: '从其他报价同步' }).click()
  if (sourceType === 'labor') {
    const candidatesRequest = page.waitForRequest((request) => request.url().includes('/sync-candidates?sourceType=labor&'))
    await page.getByRole('dialog').getByRole('button', { name: '工费审核', exact: true }).click()
    await candidatesRequest
    await expect(page.getByRole('dialog')).toContainText('全部报价员、所有状态')
    await expect(page.getByRole('dialog').getByRole('button', { name: '工费审核', exact: true })).toHaveAttribute('aria-pressed', 'true')
  }
  if (sourceBusinessId) {
    await page.getByRole('dialog').getByRole('textbox', { name: '搜索候选报价' }).fill(sourceBusinessId)
    await expect(page.getByRole('dialog').getByText(sourceBusinessId, { exact: true })).toBeVisible()
  }
  await page.getByRole('dialog', { name: '从其他报价同步' }).getByRole('button', { name: `选择${sourceBusinessId || 'e2e-sync-source'}` }).click()
  await expect(page.getByText('已载入倒模重量、报价明细和备注，请点击保存后写入报价')).toBeVisible()
  await expect(page.getByLabel('足金金价')).toHaveValue('898.56')
  return { writes, draftIds, savedGoldPrice: () => goldPrice }
}

for (const sourceType of ['quote', 'labor'] as const) {
  test(`searches ${sourceType} business ID and submits the original source key when syncing`, async ({ page }) => {
    const businessId = sourceType === 'quote' ? 'BJ202610260131' : 'GF202610260131'
    const state = await mockSyncSave(page, undefined, sourceType, '2.8', businessId)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
    expect(state.writes).toEqual(['pricing', 'sync'])
  })
}

test('saves an entered gold price before applying a sync draft to a quote with no saved gold price', async ({ page }) => {
  const state = await mockSyncSave(page)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(state.writes).toEqual(['pricing', 'sync'])
  expect(state.savedGoldPrice()).toBe('898.56')
  await expect(page.getByLabel('足金金价')).toHaveValue('898.56')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
})

test('keeps source casting weight after save and refreshes synced notes immediately', async ({ page }) => {
  const state = await mockSyncSave(page, undefined, 'quote', '8.6')
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('8.6')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('8.6')
  await expect(page.getByRole('complementary', { name: '评论区' })).toContainText('同步报价员备注')
  expect(state.writes).toEqual(['pricing', 'sync'])
  await page.reload()
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('8.6')
})

test('selects labor details across quoters and retains current pricing when a save needs retry', async ({ page }) => {
  const state = await mockSyncSave(page, 'sync', 'labor')
  const save = page.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(page.getByRole('alert').filter({ hasText: '保存报价失败' })).toBeVisible()
  await expect(page.getByLabel('足金金价')).toHaveValue('898.56')
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(state.writes).toEqual(['pricing', 'sync', 'sync'])
  expect(state.draftIds).toEqual(['e2e-sync-draft', 'e2e-sync-draft'])
  expect(state.savedGoldPrice()).toBe('898.56')
})

for (const failure of ['pricing', 'sync'] as const) {
  test(`retains the entered price and sync draft after ${failure} failure and saves on retry`, async ({ page }) => {
    const state = await mockSyncSave(page, failure)
    const save = page.getByRole('button', { name: '保存', exact: true })
    await save.click()
    await expect(page.getByRole('alert').filter({ hasText: '保存报价失败' })).toBeVisible()
    expect(state.writes).toEqual(failure === 'pricing' ? ['pricing'] : ['pricing', 'sync'])
    if (failure === 'sync') await expect(page.getByRole('alert').filter({ hasText: '保存报价失败' })).toContainText('部分内容保存失败')
    await expect(page.getByLabel('足金金价')).toHaveValue('898.56')
    await expect(save).toBeEnabled()
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
    expect(state.writes).toEqual(failure === 'pricing' ? ['pricing', 'pricing', 'sync'] : ['pricing', 'sync', 'sync'])
    expect(state.draftIds).toEqual(failure === 'pricing' ? ['e2e-sync-draft'] : ['e2e-sync-draft', 'e2e-sync-draft'])
    expect(state.savedGoldPrice()).toBe('898.56')
    await expect(save).toBeDisabled()
  })
}
