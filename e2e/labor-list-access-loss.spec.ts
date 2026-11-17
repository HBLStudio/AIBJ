import { expect, test, type Page } from '@playwright/test'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'
import { scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'

const workspace = scopeWorkspaces.find(item => item.key === 'labor')!
const first = (page: Page) => page.getByRole('checkbox', { name: '选择工费记录 formal-1', exact: true })
const feedback = (page: Page) => page.getByLabel('工费列表加载反馈')
test.setTimeout(60_000)

async function fixture(page: Page) {
  const state = await mockTestScopes(page, workspace)
  const reply = { status: 200, started: false, sent: false, hold: null as Promise<void> | null }
  await page.route('**' + workspace.api + '?**', async route => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('idsOnly') === '1') {
      reply.started = true
      if (reply.hold) await reply.hold
      await route.fulfill({ json: { ids: Array.from({ length: 12 }, (_, i) => `formal-${i + 1}`), total: 12 } })
      reply.sent = true
      return
    }
    if (reply.status === 200) return route.fallback()
    return route.fulfill({
      status: reply.status, headers: { 'x-request-id': `labor-access-${reply.status}` },
      json: { error: reply.status === 401 ? 'unauthenticated' : reply.status === 403 ? 'labor_workspace_forbidden' : 'service_unavailable' },
    })
  })
  await page.goto(workspace.path)
  await expect(first(page)).toBeVisible()
  return { state, reply }
}

for (const status of [401, 403]) {
  test(`${status}: same-condition denial removes rows, counts, candidates and pending select-all`, async ({ page }) => {
    const { state, reply } = await fixture(page)
    // Include a server-only candidate, so stale candidates cannot be masked by row clearing.
    await page.route('**' + workspace.api + '?**', async route => {
      if (reply.status !== 200 || new URL(route.request().url()).searchParams.get('idsOnly')) return route.fallback()
      return route.fulfill({ json: {
        records: [{ id: 'formal-1', businessId: 'formal-1', sku: '原资料', material: 'S925', laborStatus: '报价处理', contractStatus: '未下发' }],
        total: 12, testTotal: 8, summary: { total: 12, byStatus: { 报价处理: 12 } },
        columnFilterFields: [{ field: 'supplier', type: 'select', options: ['仅旧候选'] }],
      } })
    })
    const [refreshed] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === workspace.api && !url.searchParams.has('idsOnly') && response.status() === 200
      }),
      page.getByRole('button', { name: '刷新工费列表', exact: true }).click(),
    ])
    await refreshed.finished()
    // The same row ID existed before refresh; wait for this response to reach the table.
    await expect(first(page).locator('xpath=ancestor::tr')).toContainText('原资料')
    const supplierFilter = page.getByRole('button', { name: '筛选供应商', exact: true })
    await scrollWorkspaceFilterTriggerIntoView(supplierFilter)
    await supplierFilter.click()
    await expect(page.getByRole('dialog', { name: '列筛选' }).getByRole('checkbox', { name: '仅旧候选' })).toBeVisible()
    await page.getByRole('dialog', { name: '列筛选' }).getByRole('button', { name: '取消', exact: true }).click()
    await page.locator('[data-workspace-table-scroll]').evaluate(element => { element.scrollLeft = 0 })
    const header = page.locator('[data-workspace-select-all="labor"]')
    await header.click()
    let release!: () => void
    reply.hold = new Promise<void>(resolve => { release = resolve })
    await header.click()
    await expect.poll(() => reply.started).toBe(true)
    try {
      reply.status = status
      await page.getByRole('button', { name: '刷新工费列表', exact: true }).click()
      if (status === 401) {
        // The recovery boundary makes business content inert; the query must still remove its DOM rows.
        await expect(page.getByRole('dialog', { name: '登录已失效' })).toBeVisible()
        await expect(page.getByRole('dialog', { name: '登录已失效' })).toContainText('labor-access-401')
        await expect(page.locator('input[aria-label="选择工费记录 formal-1"]')).toHaveCount(0)
        await expect(first(page)).toHaveCount(0)
      } else {
        await expect(feedback(page)).toContainText('当前账号没有工费审核工作台权限')
        await expect(feedback(page)).toContainText('labor-access-403')
        await expect(first(page)).toHaveCount(0)
        await expect(page.locator('[data-workspace-pagination]')).toHaveCount(0)
        await expect(page.getByText(/已选择 \d+ 条|正在全选/)).toHaveCount(0)
        await expect(page.getByRole('button', { name: /^测试\s+8$/ })).toHaveCount(0)
        await scrollWorkspaceFilterTriggerIntoView(supplierFilter)
        await supplierFilter.click()
        await expect(page.getByRole('dialog', { name: '列筛选' })).not.toContainText('仅旧候选')
        await page.getByRole('dialog', { name: '列筛选' }).getByRole('button', { name: '取消', exact: true }).click()
      }
      release()
      await expect.poll(() => reply.sent).toBe(true)
      await expect(first(page)).toHaveCount(0)
      await expect(page.getByText(/已选择 \d+ 条|正在全选/)).toHaveCount(0)
      expect(state.exports).toEqual([])
    } finally { release() }
  })
}

test('503 refresh retains successful rows, counts and selection, including pending select-all', async ({ page }) => {
  const { reply } = await fixture(page)
  const header = page.locator('[data-workspace-select-all="labor"]')
  await header.click()
  let release!: () => void
  reply.hold = new Promise<void>(resolve => { release = resolve })
  await header.click()
  await expect.poll(() => reply.started).toBe(true)
  try {
    reply.status = 503
    await page.getByRole('button', { name: '刷新工费列表', exact: true }).click()
    await expect(feedback(page)).toContainText('labor-access-503')
    await expect(first(page)).toBeChecked()
    await expect(page.locator('[data-workspace-pagination]')).toContainText('共 12 条')
    release()
    await expect(header).toHaveAttribute('data-select-state', 'all')
    await expect(page.getByText('已选择 12 条（全部）', { exact: true })).toBeVisible()
    reply.status = 200
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(feedback(page)).toHaveCount(0)
    await expect(first(page)).toBeChecked()
  } finally { release() }
})

test('a late old list cannot restore records after a newer same-condition refresh is denied', async ({ page }) => {
  const { reply } = await fixture(page)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let started = false, sent = false
  await page.route('**' + workspace.api + '?**', async route => {
    if (reply.status !== 200) return route.fallback()
    started = true
    await gate
    await route.fulfill({ json: {
      records: [{ id: 'late', sku: '失权后的迟到资料', laborStatus: '报价处理' }],
      total: 99, summary: { total: 99, byStatus: {} },
    } })
    sent = true
  })
  try {
    await page.getByRole('button', { name: '刷新工费列表', exact: true }).click()
    await expect.poll(() => started).toBe(true)
    reply.status = 403
    // Reset invokes another read even while the refresh button is locked.
    await page.getByRole('button', { name: '重置筛选', exact: true }).click()
    await expect(feedback(page)).toContainText('labor-access-403')
    release()
    await expect.poll(() => sent).toBe(true)
    await expect(page.getByText('失权后的迟到资料', { exact: true })).toHaveCount(0)
    await expect(page.locator('[data-workspace-pagination]')).toHaveCount(0)
  } finally { release() }
})

test('a timed-out refresh retains successful rows, counts and selection with its request identifier', async ({ page }) => {
  await fixture(page)
  await first(page).check()
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let started = false
  await page.route('**' + workspace.api + '?**', async route => {
    started = true
    await gate
    await route.fulfill({ json: { records: [], total: 0, summary: { total: 0, byStatus: {} } } })
  })
  try {
    await page.getByRole('button', { name: '刷新工费列表', exact: true }).click()
    await expect.poll(() => started).toBe(true)
    await page.clock.runFor(15_000)
    await expect(feedback(page)).toContainText('等待服务响应超时')
    await expect(feedback(page)).toContainText(/请求 ID：[a-z0-9-]+/)
    await expect(first(page)).toBeChecked()
    await expect(page.locator('[data-workspace-pagination]')).toContainText('共 12 条')
    release()
    await expect(first(page)).toBeChecked()
  } finally { release() }
})
