import { expectWorkspaceCondition } from './workspace-condition-assertions'
import { expect, test, type Page } from '@playwright/test'
import { mockQuoteListStream } from './quoteListStreamFixture'
import { scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'

const baseRow = {
  feishuRecordId: 'rec-order-status', localId: 'local-order-status', sku: 'MOB24-P-7.5',
  item: '供应商下发状态测试手链', customer: '状态核对客户', material: 'S925', style: '手链（链条+吊坠）',
  status: '审核通过', amount: '¥36.00', image: null, recognitionStatus: '识别成功',
  hasProductionOrder: true, orderStatus: '已下生产单',
}

function listPayload(orderStatus: string, hasProductionOrder = true) {
  return {
    quotes: [{ ...baseRow, orderStatus, hasProductionOrder }], total: 1,
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0,
      recognizing: 0, sent: orderStatus === '已下发供应商' ? 1 : 0, legacyImport: 0, productionOrdered: hasProductionOrder ? 1 : 0 },
  }
}

test('unordered quotes have a distinct filter and leave it after production creation', async ({ page }, testInfo) => {
  let ordered = false
  const requests: URL[] = []
  await mockQuoteListStream(page, async route => {
    const url = new URL(route.request().url())
    requests.push(url)
    const status = ordered ? '已下生产单' : '未下生产单'
    const filters = JSON.parse(url.searchParams.get('columnFilters') || '[]') as Array<{ field: string; values: string[] }>
    const matches = !filters.some(filter => filter.field === 'orderStatus' && !filter.values.includes(status))
    const body = listPayload(status, ordered)
    await route.fulfill({ json: matches ? body : { ...body, quotes: [], total: 0, summary: { ...body.summary, all: 0, approved: 0, productionOrdered: 0 } } })
  })
  await page.goto('/quotes')
  await expect(page.locator('[data-workspace-order-status][data-status="未下生产单"]')).toBeVisible()
  await expect(page.locator('[data-workspace-order-status][data-status="未下发供应商"]')).toHaveCount(0)
  await expect(category(page, '已下生产单')).toHaveText('已下生产单0')
  const trigger = page.getByRole('button', { name: '筛选状态' })
  await scrollWorkspaceFilterTriggerIntoView(trigger)
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '状态筛选' })
  await dialog.getByRole('button', { name: '下单状态', exact: true }).click()
  await dialog.getByRole('checkbox', { name: '未下生产单', exact: true }).check()
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') || '[]')).toEqual([
    { field: 'orderStatus', values: ['未下生产单'] },
  ])
  await page.reload()
  await expectWorkspaceCondition(page, '下单状态：未下生产单')
  await expect(page.locator('[data-workspace-order-status][data-status="未下生产单"]')).toBeVisible()
  await page.locator('[data-workspace-order-status][data-status="未下生产单"]').evaluate(cell => {
    const scroller = cell.closest<HTMLElement>('[data-workspace-table-scroll]')
    if (!scroller) return
    const frozen = [...cell.parentElement!.children].filter(node => (node as HTMLElement).style.left)
    const left = Math.max(scroller.getBoundingClientRect().left, ...frozen.map(node => node.getBoundingClientRect().right))
    scroller.scrollLeft += cell.getBoundingClientRect().left - left - 12
  })
  await page.screenshot({ path: testInfo.outputPath('unordered-quote.png'), fullPage: false })
  ordered = true
  await page.evaluate(quote => window.__quoteStream.emit({ recordId: quote.feishuRecordId, quote }), baseRow)
  await expect(page.getByText(baseRow.sku, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '清除下单状态：未下生产单', exact: true }).click()
  await expect(page.locator('[data-workspace-order-status][data-status="已下生产单"]')).toBeVisible()
  await expectCounts(page, 0)
})

function category(page: Page, label: string) {
  return page.getByRole('region', { name: '报价工作台分类筛选' }).getByRole('button', { name: new RegExp(`^${label}\\s+\\d+$`) })
}

async function expectCounts(page: Page, sent: number) {
  await expect(category(page, '已下发')).toHaveText(`已下发${sent}`)
  await expect(category(page, '已下生产单')).toHaveText('已下生产单1')
}

test('contract progress updates the row while retaining independent production membership', async ({ page }, testInfo) => {
  let current = '已下生产单'
  await mockQuoteListStream(page, async route => route.fulfill({ json: listPayload(current) }))
  await page.goto('/quotes')
  await expect(page.getByText(baseRow.sku, { exact: true })).toBeVisible()
  await expectCounts(page, 0)

  for (const status of ['已下发供应商', '合同已变更', '撤回工费审核', '已下发供应商']) {
    current = status
    await page.evaluate(quote => window.__quoteStream.emit({ recordId: quote.feishuRecordId, quote }), { ...baseRow, orderStatus: status })
    await expect(page.locator(`[data-workspace-order-status][data-status="${status}"]`)).toBeVisible()
    await expectCounts(page, status === '已下发供应商' ? 1 : 0)
  }
  await page.reload()
  await expect(page.locator('[data-workspace-order-status][data-status="已下发供应商"]')).toBeVisible()
  await expectCounts(page, 1)
  await page.locator('[data-workspace-order-status][data-status="已下发供应商"]').scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('quote-supplier-sent.png'), fullPage: false })
})

test('production category and order-status filter retain sent contracts and refresh changed membership', async ({ page }) => {
  let current = '已下发供应商'
  const requests: URL[] = []
  await mockQuoteListStream(page, async route => {
    const url = new URL(route.request().url())
    requests.push(url)
    const filters = JSON.parse(url.searchParams.get('columnFilters') || '[]') as Array<{ field: string; values: string[] }>
    const matches = !filters.some(filter => filter.field === 'orderStatus' && !filter.values.includes(current))
    await route.fulfill({ json: matches ? listPayload(current) : {
      quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0,
        returned: 0, recognizing: 0, sent: 0, legacyImport: 0, productionOrdered: 0 },
    } })
  })
  await page.goto('/quotes')
  await expect(page.locator('[data-workspace-order-status][data-status="已下发供应商"]')).toBeVisible()
  await expectCounts(page, 1)

  await category(page, '已下生产单').click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('production_ordered')
  await expect(page.locator('[data-workspace-order-status][data-status="已下发供应商"]')).toBeVisible()
  await expect(category(page, '已下生产单')).toHaveAttribute('aria-pressed', 'true')

  const trigger = page.getByRole('button', { name: '筛选状态' })
  await scrollWorkspaceFilterTriggerIntoView(trigger)
  await trigger.click()
  const filterDialog = page.getByRole('dialog', { name: '状态筛选' })
  await filterDialog.getByRole('button', { name: '下单状态', exact: true }).click()
  await filterDialog.getByRole('checkbox', { name: '已下发供应商', exact: true }).check()
  await filterDialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') || '[]')).toEqual([
    { field: 'orderStatus', values: ['已下发供应商'] },
  ])
  await expectWorkspaceCondition(page, '下单状态：已下发供应商')
  await expect(page.locator('[data-workspace-order-status][data-status="已下发供应商"]')).toBeVisible()

  current = '合同已变更'
  const previousRequests = requests.length
  await page.evaluate(quote => window.__quoteStream.emit({ recordId: quote.feishuRecordId, quote }), { ...baseRow, orderStatus: current })
  await expect.poll(() => requests.length).toBeGreaterThan(previousRequests)
  await expect(page.getByText(baseRow.sku, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '清除下单状态：已下发供应商', exact: true }).click()
  await expect(page.locator('[data-workspace-order-status][data-status="合同已变更"]')).toBeVisible()
  await expectCounts(page, 0)
  await expect(category(page, '已下生产单')).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.locator('[data-workspace-order-status][data-status="合同已变更"]')).toBeVisible()
  await expectCounts(page, 0)
})

test('an incomplete live update reloads the authoritative row without losing category counts', async ({ page }) => {
  let requests = 0
  await mockQuoteListStream(page, async route => {
    requests += 1
    await route.fulfill({ json: listPayload('已下发供应商') })
  })
  await page.goto('/quotes')
  await expect(page.locator('[data-workspace-order-status][data-status="已下发供应商"]')).toBeVisible()
  const before = requests
  await page.evaluate(quote => {
    const incomplete: Omit<typeof quote, 'hasProductionOrder'> & { hasProductionOrder?: boolean } = { ...quote }
    delete incomplete.hasProductionOrder
    window.__quoteStream.emit({ recordId: quote.feishuRecordId, quote: incomplete })
  }, { ...baseRow, orderStatus: '已下发供应商' })
  await expect.poll(() => requests).toBeGreaterThan(before)
  await expect(page.locator('[data-workspace-order-status][data-status="已下发供应商"]')).toBeVisible()
  await expectCounts(page, 1)
})
