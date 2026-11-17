import { expect, test, type Page } from '@playwright/test'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'
import { scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'

const workspace = scopeWorkspaces.find(item => item.key === 'labor')!
const first = (page: Page) => page.getByRole('checkbox', { name: '选择工费记录 formal-1', exact: true })
test.setTimeout(60_000)

async function setup(page: Page, status: number) {
  const state = await mockTestScopes(page, workspace)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const reads = { hold: false, started: false, sent: false, ids: 0 }
  await page.route('**' + workspace.api + '?**', async route => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('idsOnly') === '1') {
      reads.ids++
      return route.fulfill({
        status, headers: { 'x-request-id': `labor-selection-${status}` },
        json: { error: status === 401 ? 'unauthenticated' : status === 403 ? 'labor_workspace_forbidden' : 'service_unavailable' },
      })
    }
    if (reads.hold) {
      reads.started = true
      await gate
    }
    await route.fulfill({ json: {
      records: [{ id: reads.hold ? 'late' : 'formal-1', businessId: 'formal-1', sku: reads.hold ? '迟到旧主列表' : '原资料', material: 'S925', laborStatus: '报价处理', contractStatus: '未下发' }],
      total: 12, testTotal: 8, summary: { total: 12, byStatus: { 报价处理: 12 } },
      columnFilterFields: [{ field: 'supplier', type: 'select', options: ['仅旧候选'] }],
    } })
    if (reads.hold) reads.sent = true
  })
  await page.goto(workspace.path)
  await expect(first(page)).toBeVisible()
  return { state, reads, release }
}

async function supplierCandidates(page: Page) {
  const trigger = page.getByRole('button', { name: '筛选供应商', exact: true })
  await scrollWorkspaceFilterTriggerIntoView(trigger)
  await trigger.click()
  return page.getByRole('dialog', { name: '列筛选' })
}

for (const status of [401, 403]) {
  test(`selection itself ${status} clears rows, counts, candidates and selection before a held main read returns`, async ({ page }) => {
    const { state, reads, release } = await setup(page, status)
    const candidates = await supplierCandidates(page)
    await expect(candidates.getByRole('checkbox', { name: '仅旧候选', exact: true })).toBeVisible()
    await candidates.getByRole('button', { name: '取消', exact: true }).click()
    await page.locator('[data-workspace-table-scroll]').evaluate(element => { element.scrollLeft = 0 })
    const header = page.locator('[data-workspace-select-all="labor"]')
    await header.click()
    await expect(first(page)).toBeChecked()
    try {
      reads.hold = true
      await page.getByRole('button', { name: '刷新工费列表', exact: true }).click()
      await expect.poll(() => reads.started).toBe(true)
      await header.click()
      await expect.poll(() => reads.ids).toBe(1)
      if (status === 401) {
        await expect(page.getByRole('dialog', { name: '登录已失效' })).toContainText('labor-selection-401')
      } else {
        await expect(page.getByLabel('工费列表加载反馈')).toContainText('labor-selection-403')
        await expect(page.getByLabel('工费列表加载反馈')).toContainText('当前账号没有工费审核工作台权限')
        const clearedCandidates = await supplierCandidates(page)
        await expect(clearedCandidates).not.toContainText('仅旧候选')
        await clearedCandidates.getByRole('button', { name: '取消', exact: true }).click()
      }
      // Raw DOM checks also cover the inert business subtree behind the 401 recovery dialog.
      await expect(page.locator('input[aria-label="选择工费记录 formal-1"]')).toHaveCount(0)
      await expect(page.locator('[data-workspace-pagination]')).toHaveCount(0)
      await expect(page.getByText(/已选择 \d+ 条|正在全选/)).toHaveCount(0)
      await expect(page.locator('button').filter({ hasText: /^测试\s*8$/ })).toHaveCount(0)
      release()
      await expect.poll(() => reads.sent).toBe(true)
      await expect(page.locator('input[aria-label="选择工费记录 late"]')).toHaveCount(0)
      await expect(page.locator('input[aria-label="选择工费记录 formal-1"]')).toHaveCount(0)
      await expect(page.locator('[data-workspace-pagination]')).toHaveCount(0)
      await expect(page.getByText(/已选择 \d+ 条|正在全选/)).toHaveCount(0)
      expect(state.exports).toEqual([])
    } finally { release() }
  })
}

test('selection itself 503 retains successful rows, counts, candidates and selected records', async ({ page }) => {
  const { reads } = await setup(page, 503)
  const header = page.locator('[data-workspace-select-all="labor"]')
  await header.click()
  await expect(first(page)).toBeChecked()
  await header.click()
  await expect.poll(() => reads.ids).toBe(1)
  await expect(page.getByText(/labor-selection-503/)).toBeVisible()
  await expect(first(page)).toBeChecked()
  await expect(page.locator('[data-workspace-pagination]')).toContainText('共 12 条')
  await expect(page.getByRole('button', { name: /^测试\s+8$/ })).toBeVisible()
  await expect(header).toHaveAttribute('data-select-state', 'page')
  const candidates = await supplierCandidates(page)
  await expect(candidates.getByRole('checkbox', { name: '仅旧候选', exact: true })).toBeVisible()
})
