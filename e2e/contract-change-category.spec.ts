import { expect, test, type Page } from '@playwright/test'
import { OPERATION_SETTINGS_STORAGE_KEY } from '../web/src/operationSettings'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

async function mockContracts(page: Page, extraIssued = 0) {
  const requests: URL[] = []
  const fileRequests: Array<{ action: string; recordIds: string[] }> = []
  let failCategory = false
  const records = [
    ...Array.from({ length: extraIssued }, (_, index) => ({ id: `issued-${index}`, contractStatus: '已下发' })),
    { id: 'pending', contractStatus: '已变更' },
    { id: 'reissued', contractStatus: '已变更已下发' },
    { id: 'withdrawn', contractStatus: '已撤回' },
    { id: 'unchanged', contractStatus: '已下发' },
  ].map((record) => ({
    ...record, feishuRecordId: record.id, sku: `SKU-${record.id}`, quantity: '1',
    material: 'S925', style: '戒指', productionRequirements: `生产要求-${record.id}`,
    image: null, supplierName: '测试供应商', laborType: '原始工费', laborStatus: '审核通过',
    quoter: null, purchaser: null, finalPrice: 10, finalPlateFee: 0,
    ownerConfirmedAt: null, exportedAt: null, syncStatus: 'synced', updatedAt: '2026-10-23T01:00:00.000Z',
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'test-contract-buyer', name: '测试采购员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'purchaser', name: '采购员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    const action = url.pathname.split('/').at(-1) ?? ''
    if (url.pathname === '/api/batch-preflight') {
      const body = route.request().postDataJSON()
      expect(route.request().method()).toBe('POST')
      expect(body.action).toBe('contract.export')
      const selection = records.filter(record => body.ids.includes(record.id))
      expect(selection).toHaveLength(body.ids.length)
      const eligible = selection.filter(record => record.contractStatus === '已变更')
      const ineligible = selection.filter(record => record.contractStatus !== '已变更')
      return route.fulfill({ json: {
        action: body.action, total: selection.length,
        eligible: eligible.map(({ id, sku }) => ({ id, sku, businessNo: id })),
        ineligible: ineligible.map(({ id, sku }) => ({ id, sku, businessNo: id, reason: '合同已下发。' })),
      } })
    }
    if (action === 'issue-image-review') {
      expect(route.request().postDataJSON()).toEqual({ recordIds: ['pending'] })
      return route.fulfill({ json: { versioned: true, contracts: [], totalImages: 0, totalUnavailable: 0 } })
    }
    if (['export-file', 'issue'].includes(action)) {
      const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
      fileRequests.push({ action, recordIds })
      if (action === 'issue') {
        const selection = records.filter(record => recordIds.includes(record.id))
        if (selection.length !== recordIds.length || selection.some(record => !['未下发', '已变更'].includes(record.contractStatus))) {
          return route.fulfill({ status: 403, json: { error: 'contract_issue_status_forbidden' } })
        }
        for (const record of selection) record.contractStatus = record.contractStatus === '已变更' ? '已变更已下发' : '已下发'
      }
      return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers: { 'content-disposition': 'attachment; filename=contract.xlsx' }, body: Buffer.from('xlsx') })
    }
    if (url.pathname === '/api/supplier-contracts') {
      requests.push(url)
      if (failCategory && url.searchParams.get('category') === 'changed') {
        return route.fulfill({ status: 503, json: { error: 'contract_list_unavailable' } })
      }
      const changed = records.filter(record => ['已变更', '已变更已下发'].includes(record.contractStatus))
      const categoryRecords = url.searchParams.get('category') === 'changed' ? changed : records
      const selected = categoryRecords.filter(record => !url.searchParams.get('status') || record.contractStatus === url.searchParams.get('status'))
      const pageNumber = Number(url.searchParams.get('page') || 1)
      const pageSize = Number(url.searchParams.get('pageSize') || 10)
      return route.fulfill({ json: {
        canIssueContracts: true,
        records: selected.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), total: selected.length, page: pageNumber, pageSize,
        summary: { total: records.length, byStatus: categoryRecords.reduce<Record<string, number>>((counts, record) => {
          counts[record.contractStatus] = (counts[record.contractStatus] ?? 0) + 1
          return counts
        }, {}), byCategory: { changed: changed.length } },
        columnFilterFields: [],
      } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return { requests, fileRequests, failNextCategory: () => { failCategory = true }, recover: () => { failCategory = false } }
}

test('contract download and issue are separate and reissue moves to its own tab', async ({ page }) => {
  const { fileRequests } = await mockContracts(page)
  await page.goto('/supplier-contracts')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  const submitMenu = page.getByRole('button', { name: '提交', exact: true })
  const exportMenu = page.getByRole('button', { name: '导出', exact: true })
  const issue = page.getByRole('menuitem', { name: '下发供应商（导出文件）', exact: true })
  const download = page.getByRole('menuitem', { name: '导出合同（不变更状态）', exact: true })
  const select = (id: string) => page.getByRole('checkbox', { name: `选择合同记录 ${id}`, exact: true })
  await expect(select('pending')).toBeVisible({ timeout: 20000 })
  await submitMenu.click()
  await expect(issue).toBeDisabled()
  await exportMenu.click()
  await expect(download).toBeDisabled()
  const issueBox = (await submitMenu.boundingBox())!
  const downloadBox = (await exportMenu.boundingBox())!
  expect(issueBox.x + issueBox.width).toBeLessThan(downloadBox.x)
  expect(issueBox.y).toBe(downloadBox.y)
  await expect(submitMenu).toHaveClass(/bg-brand/)
  await expect(page.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  await select('reissued').check()
  await submitMenu.click()
  await expect(issue).toBeDisabled()
  await exportMenu.click()
  await expect(download).toBeEnabled()
  await select('pending').check()
  await submitMenu.click()
  await issue.click()
  await expect(page.getByRole('dialog')).toContainText('SKU-reissued')
  await expect(page.getByRole('button', { name: '跳过异常项，仅下发合格的 1 条' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(fileRequests).toHaveLength(0)
  await select('reissued').uncheck()
  await exportMenu.click()
  const downloadEvent = page.waitForEvent('download')
  await download.click()
  expect((await downloadEvent).suggestedFilename()).toBe('contract.xlsx')
  await expect(select('pending')).toBeChecked()
  await expect(bar.getByRole('button', { name: /^变更待下发 1$/ })).toBeVisible()
  const issueEvent = page.waitForEvent('download')
  await submitMenu.focus()
  await page.keyboard.press('ArrowDown')
  await expect(issue).toBeFocused()
  await issue.click()
  expect((await issueEvent).suggestedFilename()).toBe('contract.xlsx')
  expect(fileRequests).toEqual([{ action: 'export-file', recordIds: ['pending'] }, { action: 'issue', recordIds: ['pending'] }])
  await bar.getByRole('button', { name: /^变更已重发 2$/ }).click()
  await expect(select('pending')).toBeVisible()
  await expect(select('reissued')).toBeVisible()
  await expect(select('unchanged')).toHaveCount(0)
  await expect(page.locator('[data-status="变更已重发"]')).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('contract-separated-actions.png'), fullPage: true })
})

test('合同右键菜单分别导出合同和下发供应商，只有下发更新状态', async ({ page }) => {
  const { fileRequests } = await mockContracts(page)
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ workspaceActionMode: 'context-menu' })), OPERATION_SETTINGS_STORAGE_KEY)
  await page.goto('/supplier-contracts')
  const row = page.locator('tr[data-production-record="pending"]')
  const selected = row.getByRole('checkbox', { name: '选择合同记录 pending', exact: true })
  const issueLabel = '下发所选合同给供应商（导出文件）'
  const exportLabel = '导出所选合同（不变更状态）'
  await selected.check()
  await expect(row.locator('[data-status="变更待下发"]')).toBeVisible()

  await row.getByRole('button', { name: '单据操作 SKU-pending', exact: true }).click({ button: 'right' })
  await expect(page.getByRole('menu', { name: '单据操作', exact: true })).toBeVisible()
  const exportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  await expect(exportMenu.getByRole('menuitem', { name: issueLabel, exact: true })).toHaveCount(0)
  const [exportDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportMenu.getByRole('menuitem', { name: exportLabel, exact: true }).click(),
  ])
  expect(exportDownload.suggestedFilename()).toBe('contract.xlsx')
  expect(fileRequests).toEqual([{ action: 'export-file', recordIds: ['pending'] }])
  await expect(row.locator('[data-status="变更待下发"]')).toBeVisible()
  await expect(selected).toBeChecked()

  await page.getByRole('button', { name: '菜单', exact: true }).click()
  const submitMenu = await openWorkspaceOperationMenu(page, '提交', 'context')
  await expect(submitMenu.getByRole('menuitem', { name: exportLabel, exact: true })).toHaveCount(0)
  const [issueDownload] = await Promise.all([
    page.waitForEvent('download'),
    submitMenu.getByRole('menuitem', { name: issueLabel, exact: true }).click(),
  ])
  expect(issueDownload.suggestedFilename()).toBe('contract.xlsx')
  expect(fileRequests).toEqual([{ action: 'export-file', recordIds: ['pending'] }, { action: 'issue', recordIds: ['pending'] }])
  await expect(row.locator('[data-status="变更已重发"]')).toBeVisible()
  await expect(selected).not.toBeChecked()
})

test('已下发合同有第二页时保留页码，切换变更合同才回到第一页', async ({ page }) => {
  const { requests } = await mockContracts(page, 10)
  await page.goto('/supplier-contracts?status=已下发&page=2&pageSize=10')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 unchanged', exact: true })).toBeVisible({ timeout: 15_000 })
  expect(requests.at(-1)?.searchParams.get('page')).toBe('2')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 issued-0', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /^变更合同 2$/ }).click()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toBeVisible()
  expect(requests.at(-1)?.searchParams.get('page')).toBe('1')
  expect(requests.at(-1)?.searchParams.get('category')).toBe('changed')
})

test('contract change category excludes pending changes until approved and survives refresh', async ({ page }) => {
  const { requests } = await mockContracts(page)
  await page.goto('/supplier-contracts?status=已下发&page=2')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  const changed = bar.getByRole('button', { name: /^变更合同 2$/ })
  const pending = bar.getByRole('button', { name: /^变更待下发 1$/ })
  await expect(changed).toBeVisible({ timeout: 15000 })
  await expect(pending).toBeVisible()
  expect(requests[0]?.searchParams.get('page')).toBe('2')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')
  expect(requests.at(-1)?.searchParams.get('status')).toBe('已下发')
  const existingSelection = page.getByRole('checkbox', { name: '选择合同记录 unchanged', exact: true })
  await existingSelection.check()
  await changed.click()
  await expect(changed).toHaveAttribute('aria-pressed', 'true')
  await expect(bar.locator('button[aria-pressed="true"]')).toHaveCount(1)
  await expect.poll(() => requests.at(-1)?.searchParams.get('category')).toBe('changed')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')
  expect(requests.at(-1)?.searchParams.get('status') ?? '').toBe('')
  await expect(existingSelection).toHaveCount(0)
  await expect(page.getByRole('button', { name: '取消选择', exact: true })).toHaveCount(0)
  for (const id of ['pending', 'reissued']) {
    await expect(page.getByRole('checkbox', { name: `选择合同记录 ${id}`, exact: true })).toBeVisible()
  }
  await expect(page.getByRole('checkbox', { name: '选择合同记录 withdrawn', exact: true })).toHaveCount(0)
  await expect(bar.getByRole('button', { name: /^待提交变更 0$/ })).toBeVisible()
  await page.reload()
  await expect(changed).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('contract-change-category.png'), fullPage: true })
  await pending.click()
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('已变更')
  expect(requests.at(-1)?.searchParams.get('category')).toBeNull()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toHaveCount(0)
  await expect(changed).toHaveText('变更合同2')
  await changed.click()
  await bar.getByRole('button', { name: /^全部 4$/ }).click()
  await expect(bar.getByRole('button', { name: /^全部 4$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(existingSelection).toBeVisible()
  expect(requests.at(-1)?.searchParams.get('category')).toBeNull()
  await bar.getByRole('button', { name: /^待提交变更 1$/ }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('已撤回')
  await expect(page.getByRole('checkbox', { name: '选择合同记录 withdrawn', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toHaveCount(0)
})

test('contract change category reports a failed load and allows retry', async ({ page }) => {
  const mock = await mockContracts(page)
  await page.goto('/supplier-contracts')
  const bar = page.getByRole('region', { name: '合同工作台分类筛选' })
  await expect(bar.getByRole('button', { name: /^全部 4$/ })).toBeVisible({ timeout: 20000 })
  mock.failNextCategory()
  await bar.getByRole('button', { name: /^变更合同 2$/ }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  mock.recover()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '选择合同记录 reissued', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 unchanged', exact: true })).toHaveCount(0)
})

test('mobile contract list shows both issued outcomes and opens the legacy pending-change link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { requests } = await mockContracts(page)
  await page.goto('/supplier-contracts?status=已撤回')
  await expect(page.getByRole('button', { name: '待提交变更', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const list = page.getByRole('list', { name: '合同管理列表' })
  await expect(list.getByText('待提交变更', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '变更已重发', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('已变更已下发')
  await expect(list.getByText('SKU-reissued', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '已下发', exact: true }).click()
  await expect(list.getByText('SKU-unchanged', { exact: true })).toBeVisible()
})
