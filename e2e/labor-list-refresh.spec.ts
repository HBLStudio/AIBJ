import { expect, test, type Page, type Route } from '@playwright/test'
import { mockUiWorkspaces } from './ui-workspace-fixtures'
import { reloadLaborAfterWorkflow } from './labor-list-workflow-fixture'

const endpoint = '/api/labor-fee-confirmations'
test.setTimeout(60_000)
test.use({ actionTimeout: 15_000 })
type Reply = { total?: number; sku?: string; error?: boolean; hold?: Promise<void> }
const pendingReleases = new Set<() => void>()
test.afterEach(() => {
  for (const release of pendingReleases) release()
  pendingReleases.clear()
})

function gate() {
  let release = () => {}
  const hold = new Promise<void>((resolve) => { release = resolve })
  const finish = () => { release(); pendingReleases.delete(finish) }
  pendingReleases.add(finish)
  return { hold, release: finish }
}

async function mockList(page: Page) {
  const base = await mockUiWorkspaces(page, endpoint)
  await page.route('**/api/labor-fee-confirmations/*/actions', (route) => route.fulfill({ json: { ok: true } }))
  const state = {
    reply: {} as Reply,
    requests: [] as URL[],
    respond: null as ((url: URL) => Reply) | null,
  }
  await page.route('**/api/labor-fee-confirmations?*', async (route: Route) => {
    const url = new URL(route.request().url())
    state.requests.push(url)
    const reply = state.respond?.(url) ?? { ...state.reply }
    if (reply.hold) await reply.hold
    if (reply.error) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    const total = reply.total ?? 21
    const current = Number(url.searchParams.get('page') ?? 1)
    const size = Number(url.searchParams.get('pageSize') ?? 10)
    const records = Array.from({ length: Math.max(0, Math.min(size, total - (current - 1) * size)) }, (_, offset) => {
      const index = (current - 1) * size + offset + 1
      return {
        id: `refresh-${index}`, businessId: `GF20261112${String(index).padStart(4, '0')}`,
        feishuRecordId: null, sku: `${reply.sku ?? '原结果'}-${index}`,
        quantity: '5', material: 'S925', style: '戒指', supplierName: '示例供应商',
        laborType: '原始工费', laborStatus: '审核通过', contractStatus: '未下发',
        quoter: null, image: null, finalAmount: 3.547, purchaseCost: 1,
        updatedAt: '2026-11-12T01:00:00.000Z',
      }
    })
    await route.fulfill({ json: {
      records, total, page: current, pageSize: size,
      summary: { total, byStatus: { 报价处理: total } },
      columnFilterFields: [{ field: 'sku', type: 'text', options: ['原结果-1', '筛选结果'] }],
    } })
  })
  return { ...base, state }
}

const firstRow = (page: Page) => page.getByRole('checkbox', { name: '选择工费记录 GF202611120001', exact: true })
const feedback = (page: Page) => page.getByLabel('工费列表加载反馈')
const pagination = (page: Page) => page.locator('[data-workspace-pagination]')

async function openList(page: Page) {
  await page.goto('/labor-fee')
  // Cold module loading is separate from the mocked list request being exercised.
  await page.getByRole('region', { name: '工费审核工作台分类筛选' }).waitFor({ state: 'visible', timeout: 30_000 })
}

test('first load, empty query and initial failure never announce a false zero result', async ({ page }, info) => {
  const { state } = await mockList(page)
  const pending = gate()
  state.reply = { hold: pending.hold }
  await openList(page)
  await expect(page.getByText('正在加载工费队列...')).toBeVisible()
  await expect(page.getByText('当前没有符合条件的记录', { exact: true })).toHaveCount(0)
  await expect(firstRow(page)).toHaveCount(0)
  pending.release()
  await expect(firstRow(page)).toBeVisible({ timeout: 30_000 })
  state.reply = { total: 0 }
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('空结果')
  await expect(page.getByText('当前没有符合条件的工费记录。')).toBeVisible()
  await expect(feedback(page)).toHaveCount(0)
  state.reply = { error: true }
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: '工费列表加载失败' })).toBeVisible()
  await expect(page.getByText('当前没有符合条件的工费记录。')).toHaveCount(0)
  state.reply = { total: 0 }
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('当前没有符合条件的工费记录。')).toBeVisible()
  await page.screenshot({ path: info.outputPath('empty.png'), fullPage: true })
})

test('same-condition refresh separates counts and retains selection on failure and retry', async ({ page }, info) => {
  const { state, writes } = await mockList(page)
  await openList(page)
  await firstRow(page).check()
  const pending = gate()
  state.reply = { hold: pending.hold, error: true }
  await reloadLaborAfterWorkflow(page)
  await expect(feedback(page)).toContainText('正在刷新')
  await expect(firstRow(page)).toBeChecked()
  await expect(pagination(page)).toContainText('显示 1-10 条，共 21 条')
  await expect(pagination(page)).not.toContainText('正在刷新')
  await page.screenshot({ path: info.outputPath('refreshing.png'), fullPage: true })
  pending.release()
  await expect(feedback(page)).toContainText('未更新')
  await expect(firstRow(page)).toBeChecked()
  await expect(pagination(page)).toContainText('显示 1-10 条，共 21 条')
  await page.screenshot({ path: info.outputPath('refresh-failed.png'), fullPage: true })
  state.reply = { total: 11, sku: '刷新结果' }
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(pagination(page)).toContainText('共 11 条')
  await expect(firstRow(page)).toBeChecked()
  await expect(feedback(page)).toHaveCount(0)
  expect(writes).toEqual([])
})

test('changed search hides prior results and counts through slow query, failure and retry', async ({ page }, info) => {
  const { state } = await mockList(page)
  await openList(page)
  await expect(firstRow(page)).toBeVisible()
  const pending = gate()
  state.reply = { hold: pending.hold, error: true }
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('新的条件')
  await expect(feedback(page)).toContainText('正在查询')
  await expect(firstRow(page)).toHaveCount(0)
  await expect(pagination(page)).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('querying.png'), fullPage: true })
  pending.release()
  await expect(feedback(page)).toContainText('当前条件查询失败')
  await expect(firstRow(page)).toHaveCount(0)
  await expect(page.getByText('当前没有符合条件的工费记录。')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toHaveValue('新的条件')
  await page.screenshot({ path: info.outputPath('query-failed.png'), fullPage: true })
  state.reply = { total: 1, sku: '新的条件' }
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('新的条件-1', { exact: true })).toBeVisible()
  await expect(pagination(page)).toContainText('显示 1-1 条，共 1 条')
})

test('late search responses cannot overwrite the latest fast search or its empty result', async ({ page }) => {
  const { state } = await mockList(page)
  await openList(page)
  await expect(firstRow(page)).toBeVisible()
  const slow = gate()
  state.respond = (url) => url.searchParams.get('query') === '慢查询'
    ? { hold: slow.hold, sku: '迟到结果' }
    : { total: 0 }
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('慢查询')
  await expect.poll(() => state.requests.some((url) => url.searchParams.get('query') === '慢查询')).toBe(true)
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('快查询')
  await expect(page.getByText('当前没有符合条件的工费记录。')).toBeVisible()
  slow.release()
  await expect(page.getByText('迟到结果-1', { exact: true })).toHaveCount(0)
  await expect(feedback(page)).toHaveCount(0)
  await expect(page.getByText('当前没有符合条件的工费记录。')).toBeVisible()
})

test('pagination commits matching data and recovers when the last page disappears', async ({ page }, info) => {
  const { state } = await mockList(page)
  await openList(page)
  await expect(firstRow(page)).toBeVisible()
  const pending = gate()
  state.reply = { hold: pending.hold }
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(feedback(page)).toContainText('正在查询')
  await expect(firstRow(page)).toHaveCount(0)
  await expect(pagination(page)).toHaveCount(0)
  pending.release()
  await expect(page.getByRole('textbox', { name: '页码', exact: true })).toHaveValue('2')
  await expect(pagination(page)).toContainText('显示 11-20 条，共 21 条')
  await expect(page.getByText('原结果-11', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.getByText('原结果-21', { exact: true })).toBeVisible()
  state.reply = { total: 9, sku: '缩减结果' }
  await reloadLaborAfterWorkflow(page)
  await expect(page.getByRole('textbox', { name: '页码', exact: true })).toHaveValue('1')
  await expect(pagination(page)).toContainText('显示 1-9 条，共 9 条')
  await expect(page.getByText('缩减结果-1', { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('page-recovered.png'), fullPage: true })
})

test('status, column sort and page size switches do not expose the previous result', async ({ page }) => {
  const { state } = await mockList(page)
  await openList(page)
  await expect(firstRow(page)).toBeVisible()
  for (const change of [
    () => page.getByRole('button', { name: /^工费终审中/ }).click(),
    async () => {
      await page.locator('[data-workspace-filter-trigger]').click()
      const panel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
      await panel.getByRole('button', { name: '添加条件', exact: true }).click()
      await panel.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
      await page.getByRole('option', { name: 'SKU', exact: true }).click()
      await panel.getByRole('textbox', { name: '输入筛选内容', exact: true }).fill('原结果')
      await page.keyboard.press('Escape')
    },
    async () => {
      await page.locator('[data-workspace-sort-trigger]').click()
      const panel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
      await panel.getByRole('button', { name: '添加排序', exact: true }).click()
      await page.keyboard.press('Escape')
    },
    () => page.getByRole('combobox', { name: '每页条数', exact: true }).selectOption('50'),
  ]) {
    const pending = gate()
    state.reply = { hold: pending.hold }
    await change()
    await expect(feedback(page)).toContainText('正在查询')
    await expect(firstRow(page)).toHaveCount(0)
    await expect(pagination(page)).toHaveCount(0)
    pending.release()
    await expect(firstRow(page)).toBeVisible()
    await expect(feedback(page)).toHaveCount(0)
  }
})

test('page query failure retains off-page selection', async ({ page }) => {
  const { state, writes } = await mockList(page)
  await openList(page)
  await firstRow(page).check()
  state.reply = { error: true }
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(feedback(page)).toContainText('当前条件查询失败')
  await expect(firstRow(page)).toHaveCount(0)
  await expect(page.getByText(/已选.*1/).first()).toBeVisible()
  state.reply = {}
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(pagination(page)).toContainText('显示 11-20 条，共 21 条')
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(firstRow(page)).toBeChecked()
  expect(writes).toEqual([])
})
