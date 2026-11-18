import { expect, test, type Page } from '@playwright/test'
import type { QuoteRow } from '../web/src/quoteTypes'
import { mockQuoteListStream } from './quoteListStreamFixture'
import { openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

const sales = { unionId: 'stream-sales-union', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] }
const quoter = { unionId: 'stream-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] }

function quote(id: string, overrides: Partial<QuoteRow> = {}): QuoteRow {
  return {
    localId: `local-${id}`, feishuRecordId: id, businessId: id,
    item: '戒指 · S925', customer: '顺序验收客户', style: '戒指', material: 'S925',
    sku: id, amount: '¥1,280.00', status: '业务确认', image: null,
    submittedAt: '2026-10-01T09:00:00.000Z', description: `排序验收 ${id}`,
    canCopy: true, canDelete: true, ...overrides,
  }
}

const historicalIds = Array.from({ length: 11 }, (_, index) => `BJ-历史-${String(11 - index).padStart(2, '0')}`)
const visibleRows = (page: Page) => page.locator('tbody tr:not([aria-hidden])')
const visibleIds = (page: Page) => visibleRows(page).getByRole('checkbox')
const pagination = (page: Page) => page.locator('[data-workspace-pagination]')

async function expectPage(page: Page, start: number, ids: string[]) {
  await expect(visibleIds(page)).toHaveCount(ids.length)
  for (const [index, id] of ids.entries()) {
    const row = visibleRows(page).nth(index)
    await expect(row.getByRole('checkbox')).toHaveAccessibleName(`选择报价 ${id}`)
    await expect(row.getByRole('cell').nth(1)).toHaveText(String(start + index))
  }
}

async function mockOrder(page: Page, records: QuoteRow[], user = sales, canSee = (_row: QuoteRow) => true) {
  const requests: URLSearchParams[] = []
  await mockQuoteListStream(page, async (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push(params)
    const pageIndex = Number(params.get('page') ?? '1') - 1
    const size = Number(params.get('pageSize') ?? '10')
    const visible = records.filter(canSee)
    const reviews = visible.filter((row) => row.status === '报价审核').length
    const filter = params.get('query')?.trim() ?? ''
    const matching = visible.filter((row) => !filter || row.sku?.includes(filter))
    const explicit = params.get('sortField') === 'sku'
    const urgency = (row: QuoteRow) => Number(row.status === '报价审核' && !!row.urgentAt)
    const ordered = explicit
      ? [...matching].sort((a, b) => (params.get('sortDirection') === 'desc' ? -1 : 1) * a.sku!.localeCompare(b.sku!, 'zh-CN'))
      : [...matching].sort((a, b) => urgency(b) - urgency(a))
    await route.fulfill({ json: {
      quotes: ordered.slice(pageIndex * size, (pageIndex + 1) * size),
      total: matching.length,
      summary: { all: visible.length, businessConfirmation: visible.length - reviews, quoteReview: reviews, approved: 0, returned: 0 },
      // An older API may still send a time cursor. Numbered quote pages must not send it back.
      nextCursor: (pageIndex + 1) * size < matching.length
        ? { afterCreatedAt: '2026-10-01T09:00:00.000Z', afterId: '00000000-0000-4000-8000-000000000010', afterBatchId: null, afterSeq: null }
        : null,
    } })
  }, user)
  return requests
}

async function emit(page: Page, action: 'created' | 'updated' | 'deleted', row: QuoteRow) {
  await page.evaluate((event) => window.__quoteStream.emit(event), {
    action, recordId: row.feishuRecordId, localId: row.localId, ...(action !== 'deleted' ? { quote: row } : {}),
  })
}

async function mockCopy(page: Page, records: QuoteRow[], source: QuoteRow, copy: QuoteRow) {
  await page.route(`**/api/quotes/${encodeURIComponent(source.feishuRecordId!)}/copy`, async (route) => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers()['idempotency-key']).toBeTruthy()
    records.splice(records.indexOf(source) + 1, 0, copy)
    await route.fulfill({ json: { ok: true, recordId: copy.feishuRecordId } })
  })
}

async function copyFromList(page: Page, source: QuoteRow) {
  await page.getByRole('button', { name: `复制 ${source.businessId}`, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '请确认操作' })
  await expect(dialog).toContainText('确认复制这条报价吗？')
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
}

test('copies below a source across a page boundary, puts new quotes first and refills after deletion', async ({ page }, testInfo) => {
  const records = historicalIds.map((id) => quote(id))
  const source = records[9]!
  const copy = quote('BJ-复制-10')
  const appended = quote('BJ-新增-01')
  const requests = await mockOrder(page, records)
  await mockCopy(page, records, source, copy)

  await page.goto('/quotes?status=design')
  await expectPage(page, 1, historicalIds.slice(0, 10))
  await page.getByRole('checkbox', { name: `选择报价 ${historicalIds[0]}` }).check()
  await copyFromList(page, source)
  await expect(pagination(page)).toContainText('共 12 条')
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expectPage(page, 11, [copy.businessId!, historicalIds[10]!])
  const secondPageRequest = requests.find((params) => params.get('page') === '2')!
  expect([...secondPageRequest.keys()].filter((key) => key.startsWith('after'))).toEqual([])
  await expect(page.getByText('已选择 1 条（含其他页）')).toBeVisible()

  records.unshift(appended)
  await emit(page, 'created', appended)
  await expectPage(page, 11, [source.businessId!, copy.businessId!, historicalIds[10]!])
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expectPage(page, 1, [appended.businessId!, ...historicalIds.slice(0, 9)])
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expectPage(page, 11, [source.businessId!, copy.businessId!, historicalIds[10]!])
  await page.screenshot({ path: testInfo.outputPath('报价第二页-复制后新增.png') })

  await page.getByRole('checkbox', { name: `选择报价 ${copy.businessId}` }).check()
  const deleted = records.splice(1, 1)[0]!
  await emit(page, 'deleted', deleted)
  await expectPage(page, 11, [copy.businessId!, historicalIds[10]!])
  await expect(pagination(page)).toContainText('共 12 条')
  await expect(page.getByRole('checkbox', { name: `选择报价 ${copy.businessId}` })).toBeChecked()
  await expect(page.getByText('已选择 1 条', { exact: true })).toBeVisible()

  records.splice(records.indexOf(copy), 1)
  await emit(page, 'deleted', copy)
  await expectPage(page, 11, [historicalIds[10]!])
  await expect(pagination(page)).toContainText('共 11 条')
  await expect(page.getByRole('button', { name: '取消选择' })).toHaveCount(0)

  const last = records.pop()!
  await emit(page, 'deleted', last)
  await expect(page.getByRole('textbox', { name: '页码' })).toHaveValue('1')
  await expectPage(page, 1, [appended.businessId!, ...historicalIds.slice(1, 10)])
})

test('uses the same order for the visible subset and renumbers search results', async ({ page, context }) => {
  const records = historicalIds.map((id) => quote(id))
  await mockOrder(page, records)
  await page.goto('/quotes?status=design')
  await expectPage(page, 1, historicalIds.slice(0, 10))

  const otherPage = await context.newPage()
  const hidden = new Set([historicalIds[1], historicalIds[5], historicalIds[8]])
  await mockOrder(otherPage, records, quoter, (row) => !hidden.has(row.businessId!))
  await otherPage.goto('/quotes?status=design')
  await expect(otherPage.getByText('测试报价员', { exact: true })).toBeVisible()
  await expectPage(otherPage, 1, historicalIds.filter((id) => !hidden.has(id)))
  await otherPage.getByRole('textbox', { name: '搜索', exact: true }).fill(historicalIds.at(-1)!)
  await expectPage(otherPage, 1, [historicalIds.at(-1)!])
})

test('keeps urgent quotes in shared order, copies into the normal group and restores default sorting', async ({ page }, testInfo) => {
  const first = quote('BJ-A', { sku: 'A' })
  const urgent1 = quote('BJ-B', { sku: 'B', status: '报价审核', urgentAt: '2026-11-09T00:00:00.000Z' })
  const ordinary = quote('BJ-C', { sku: 'C' })
  const urgent2 = quote('BJ-D', { sku: 'D', status: '报价审核', urgentAt: '2026-11-10T00:00:00.000Z' })
  const records = [urgent2, ordinary, urgent1, first]
  const copy = quote('BJ-B-副本', { sku: 'BB' })
  const requests = await mockOrder(page, records)
  await mockCopy(page, records, urgent1, copy)

  await page.goto('/quotes?status=design')
  await expectPage(page, 1, ['BJ-D', 'BJ-B', 'BJ-C', 'BJ-A'])
  await copyFromList(page, urgent1)
  await expectPage(page, 1, ['BJ-D', 'BJ-B', 'BJ-C', 'BJ-B-副本', 'BJ-A'])
  await expect(visibleRows(page).nth(0)).toHaveAttribute('data-urgent', 'true')
  await expect(visibleRows(page).nth(1)).toHaveAttribute('data-urgent', 'true')
  await expect(visibleRows(page).nth(3)).not.toHaveAttribute('data-urgent', 'true')
  await page.screenshot({ path: testInfo.outputPath('报价-加急分组及普通副本.png') })

  first.status = '报价审核'
  first.urgentAt = '2026-11-10T12:00:00.000Z'
  await emit(page, 'updated', first)
  await expectPage(page, 1, ['BJ-D', 'BJ-B', 'BJ-A', 'BJ-C', 'BJ-B-副本'])
  first.urgentAt = null
  await emit(page, 'updated', first)
  await expectPage(page, 1, ['BJ-D', 'BJ-B', 'BJ-C', 'BJ-B-副本', 'BJ-A'])

  const panel = await openWorkspaceFilterSortPanel(page)
  await panel.getByLabel('排序字段').selectOption({ label: 'SKU' })
  await panel.getByRole('button', { name: '降序', exact: true }).click()
  await panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => requests.at(-1)?.get('sortField')).toBe('sku')
  await expectPage(page, 1, ['BJ-D', 'BJ-C', 'BJ-B-副本', 'BJ-B', 'BJ-A'])
  const cleared = await openWorkspaceFilterSortPanel(page)
  await cleared.getByRole('button', { name: '清除排序', exact: true }).click()
  await cleared.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => requests.at(-1)?.get('sortField')).toBeNull()
  await expectPage(page, 1, ['BJ-D', 'BJ-B', 'BJ-C', 'BJ-B-副本', 'BJ-A'])
})
