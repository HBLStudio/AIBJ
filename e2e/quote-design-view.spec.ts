import { expect, test } from '@playwright/test'
import { mockQuoteListStream } from './quoteListStreamFixture'
import { openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

test('design view sits after production orders, persists across refresh and clears sorting to its own default', async ({ page }, testInfo) => {
  const requests: URLSearchParams[] = []
  let customer = '视图验收'
  await mockQuoteListStream(page, async (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push(params)
    await route.fulfill({ json: {
      quotes: [{
        localId: 'local-design', feishuRecordId: 'rec-design', businessId: 'BJ-设计部',
        item: '戒指 · S925', customer, style: '戒指', material: 'S925',
        sku: 'SN设计', amount: '¥1,280.00', status: '业务确认', image: null,
        orderStatus: '未下发供应商', hasProductionOrder: false,
        submittedAt: '2026-11-11T01:00:00.000Z', description: '视图验收报价',
      }],
      total: 1,
      summary: { all: 27, design: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
    } })
  })
  await page.goto('/quotes')
  const bar = page.getByRole('region', { name: '报价工作台分类筛选', exact: true })
  const design = bar.getByRole('button', { name: '设计部', exact: false })
  await expect(design).toContainText('1')
  await expect(bar.getByRole('button', { name: '全部', exact: false })).toContainText('27')
  await expect(design).not.toContainText('27')
  const previousBox = await bar.getByRole('button', { name: '已下生产单', exact: false }).boundingBox()
  const designBox = await design.boundingBox()
  expect(designBox!.x).toBeGreaterThan(previousBox!.x)
  await design.click()
  await expect.poll(() => requests.at(-1)?.get('status')).toBe('design')
  await expect(design).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: '选择报价 BJ-设计部', exact: true })).toBeVisible()
  const panel = await openWorkspaceFilterSortPanel(page)
  await panel.getByLabel('排序字段').selectOption({ label: 'SKU' })
  await panel.getByRole('button', { name: '降序', exact: true }).click()
  await panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => requests.at(-1)?.get('sortField')).toBe('sku')
  const cleared = await openWorkspaceFilterSortPanel(page)
  await cleared.getByRole('button', { name: '清除排序', exact: true }).click()
  await cleared.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => requests.at(-1)?.get('sortField')).toBeNull()
  expect(requests.at(-1)?.get('status')).toBe('design')
  await page.reload()
  await expect(design).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: '选择报价 BJ-设计部', exact: true })).toBeVisible()
  customer = '实时更新客户'
  const beforeLive = requests.length
  await page.evaluate(() => window.__quoteStream.emit({
    action: 'updated', localId: 'local-design', recordId: 'rec-design',
    quote: {
      localId: 'local-design', feishuRecordId: 'rec-design', businessId: 'BJ-设计部',
      item: '戒指 · S925', customer: '实时更新客户', style: '戒指', material: 'S925',
      sku: 'SN设计', amount: '¥1,280.00', status: '业务确认', image: null,
      orderStatus: '未下发供应商', hasProductionOrder: false,
      submittedAt: '2026-11-11T01:00:00.000Z', description: '视图验收报价',
    },
  }))
  await expect(page.getByRole('cell', { name: '实时更新客户', exact: true })).toBeVisible()
  expect(requests.length).toBeGreaterThan(beforeLive)
  await page.screenshot({ path: testInfo.outputPath('珠宝报价-设计部视图.png') })
  await bar.getByRole('button', { name: '全部', exact: false }).click()
  await expect.poll(() => requests.at(-1)?.get('status')).toBe('all')
})
