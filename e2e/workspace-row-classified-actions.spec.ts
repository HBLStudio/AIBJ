import { expect, test, type Page } from '@playwright/test'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

const quoter = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: null,
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const processingLabor = {
  id: 'labor-selected',
  feishuRecordId: 'recvLaborSelected',
  businessId: 'GF-SELECTED',
  sku: 'SKU-SELECTED',
  laborStatus: '报价处理',
  laborType: '原始工费',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 20,
  syncStatus: 'synced',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const approvedLabor = {
  id: 'labor-current',
  feishuRecordId: 'recvLaborCurrent',
  businessId: 'GF-CURRENT',
  sku: 'SKU-CURRENT',
  laborStatus: '审核通过',
  laborType: '原始工费',
  contractStatus: '已下发',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 20,
  syncStatus: 'synced',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

async function mockLaborList(page: Page, records: Array<typeof processingLabor | typeof approvedLabor>, secondPage: Array<typeof approvedLabor> = []) {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: quoter }))
  await page.route((url) => url.pathname === '/api/labor-fee-confirmations', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const { searchParams } = new URL(route.request().url())
    const pageNumber = Number(searchParams.get('page') ?? 1)
    const pageSize = Number(searchParams.get('pageSize') ?? 10)
    const total = secondPage.length ? pageSize + secondPage.length : records.length
    return route.fulfill({ json: {
      records: pageNumber === 1 ? records : secondPage,
      total, page: pageNumber, pageSize, canUpdateLabor: true,
      summary: { total, byStatus: { 报价处理: 1, 审核通过: total - 1 } },
    } })
  })
}

test('labor row classification uses the current row and preserves unrelated selection', async ({ page }) => {
  await mockLaborList(page, [processingLabor, approvedLabor])
  const increaseRequests: Array<{ id: string; body: Record<string, unknown> }> = []
  await page.route('**/api/labor-fee-confirmations/*/actions', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    const body = route.request().postDataJSON() as Record<string, unknown>
    increaseRequests.push({ id, body })
    return route.fulfill({ json: { ok: true, laborId: 'labor-new-increase' } })
  })

  await page.goto('/labor-fee')
  const selectedRow = page.getByRole('row').filter({ hasText: 'SKU-SELECTED' })
  const currentRow = page.getByRole('row').filter({ hasText: 'SKU-CURRENT' })
  await expect(currentRow).toBeVisible({ timeout: 15_000 })
  await selectedRow.getByRole('checkbox').check()
  await currentRow.locator('td').nth(2).click({ button: 'right' })

  const currentMenu = page.getByRole('menu', { name: '单据操作' })
  await expect(currentMenu.getByText('当前单据', { exact: true })).toBeVisible()
  await expect(currentMenu).toContainText('GF-CURRENT · SKU-CURRENT')
  const copy = await openWorkspaceOperationMenu(page, '复制', 'context')
  await copy.getByRole('menuitem', { name: '按本工费单新建涨价工费单', exact: true }).click()
  const increaseDialog = page.getByRole('dialog', { name: '新建涨价工费单', exact: true })
  await expect(increaseDialog).toContainText('当前工费单')
  await expect(increaseDialog).toContainText('GF-CURRENT · SKU-CURRENT')
  await increaseDialog.getByRole('button', { name: '确认新建涨价工费单', exact: true }).click()
  await expect.poll(() => increaseRequests).toEqual([{ id: approvedLabor.id, body: { action: 'increase_labor' } }])
  await expect(selectedRow.getByRole('checkbox')).toBeChecked()

  await currentRow.locator('td').nth(2).click({ button: 'right' })
  const returnMenu = await openWorkspaceOperationMenu(page, '退回', 'context')
  await expect(returnMenu.getByRole('menuitem', { name: '退回所选工费重新核算', exact: true })).toBeDisabled()

  await selectedRow.getByRole('checkbox').uncheck()
  await currentRow.getByRole('checkbox').check()
  await currentRow.locator('td').nth(2).click({ button: 'right' })
  const selectedCopy = await openWorkspaceOperationMenu(page, '复制', 'context')
  await expect(selectedCopy.getByRole('menuitem', { name: '按所选工费单新建涨价工费单', exact: true })).toBeEnabled()
  await selectedCopy.getByRole('menuitem', { name: '按所选工费单新建涨价工费单', exact: true }).click()
  const selectedIncreaseDialog = page.getByRole('dialog', { name: '新建涨价工费单', exact: true })
  await expect(selectedIncreaseDialog).toContainText('已勾选 1 条工费单')
  await selectedIncreaseDialog.getByRole('button', { name: '取消', exact: true }).click()
})

test('labor increase from a checked row uses the cross-page selection and retains failed records', async ({ page }) => {
  const otherLabor = {
    ...approvedLabor, id: 'labor-other', businessId: 'GF-OTHER', sku: 'SKU-OTHER',
    quoter: { unionId: 'other-quoter', name: '其他报价员' },
  }
  await mockLaborList(page, [approvedLabor], [otherLabor])
  const posted: string[] = []
  await page.route('**/api/labor-fee-confirmations/*/actions', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    posted.push(id)
    expect(route.request().postDataJSON()).toEqual({ action: 'increase_labor' })
    return id === otherLabor.id
      ? route.fulfill({ status: 403, json: { error: 'labor_action_forbidden' } })
      : route.fulfill({ json: { ok: true, laborId: 'labor-new-increase' } })
  })

  await page.goto('/labor-fee')
  const source = page.getByRole('row').filter({ hasText: approvedLabor.sku })
  await source.getByRole('checkbox').check()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  const rejected = page.getByRole('row').filter({ hasText: otherLabor.sku })
  await rejected.getByRole('checkbox').check()
  await rejected.locator('td').nth(2).click({ button: 'right' })
  const currentMenu = page.getByRole('menu', { name: '单据操作', exact: true })
  await expect(currentMenu.getByRole('group', { name: '批量操作', exact: true })).toContainText('本页 1 条 · 其他页 1 条')
  const copy = await openWorkspaceOperationMenu(page, '复制', 'context')
  await copy.getByRole('menuitem', { name: '按所选工费单新建涨价工费单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建涨价工费单', exact: true })
  await expect(dialog).toContainText('已勾选 2 条工费单')
  await expect(dialog).toContainText('其他页已勾选 1 条')
  await expect(dialog.getByLabel('本次操作对象')).toContainText('GF-CURRENT · SKU-CURRENT')
  await expect(dialog.getByLabel('本次操作对象')).toContainText('GF-OTHER · SKU-OTHER')
  await expect(dialog.getByLabel('本次操作对象').getByRole('listitem')).toHaveCount(2)
  await expect(dialog).toContainText('关联的生产单和未下发合同')
  await dialog.getByRole('button', { name: '确认新建涨价工费单', exact: true }).click()
  await expect.poll(() => posted).toEqual([approvedLabor.id, otherLabor.id])
  await expect(page.getByText(/成功 1 条，失败 1 条.*SKU-OTHER/).first()).toBeVisible()
  await expect(rejected.getByRole('checkbox')).toBeChecked()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(source.getByRole('checkbox')).not.toBeChecked()
})

const contractRecord = {
  id: 'contract-current',
  feishuRecordId: 'contract-current',
  businessId: 'HT-CURRENT',
  contractStatus: '未下发',
  sku: 'SKU-CONTRACT-CURRENT',
  quantity: '1',
  material: 'S925',
  style: '戒指',
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '审核通过',
  finalPrice: 10,
  finalPlateFee: 0,
  syncStatus: 'synced',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const otherContract = { ...contractRecord, id: 'contract-selected', feishuRecordId: 'contract-selected', businessId: 'HT-SELECTED', sku: 'SKU-CONTRACT-SELECTED' }

async function mockContractActions(page: Page) {
  const exports: string[][] = []
  const issues: string[][] = []
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'e2e-contract-purchaser', name: '测试采购员', enName: null, email: null, avatarUrl: null,
    roles: [{ code: 'purchaser', name: '采购员' }],
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route((url) => url.pathname === '/api/supplier-contracts', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ json: {
      canIssueContracts: true,
      records: [contractRecord, otherContract],
      total: 2,
      page: 1,
      pageSize: 10,
      summary: { total: 2, byStatus: { 未下发: 2 } },
      columnFilterFields: [],
    } })
  })
  await page.route('**/api/batch-preflight', async (route) => {
    const body = route.request().postDataJSON() as { action: string; ids: string[] }
    expect(body.action).toBe('contract.export')
    return route.fulfill({ json: {
      action: 'contract.export', total: body.ids.length,
      eligible: body.ids.map((id) => ({ id, businessNo: id, sku: id === contractRecord.id ? contractRecord.sku : otherContract.sku })),
      ineligible: [],
    } })
  })
  await page.route('**/api/supplier-contracts/issue-image-review', async (route) => {
    const body = route.request().postDataJSON() as { recordIds: string[] }
    return route.fulfill({ json: {
      versioned: true, totalImages: 0, totalUnavailable: 0,
      contracts: body.recordIds.map((id) => ({ contractId: id, businessId: id, sku: id, images: [], unavailable: 0 })),
    } })
  })
  await page.route('**/api/supplier-contracts/export-file', async (route) => {
    const body = route.request().postDataJSON() as { recordIds: string[] }
    exports.push(body.recordIds)
    return route.fulfill({
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: { 'content-disposition': 'attachment; filename=contract.xlsx' },
      body: Buffer.from('xlsx'),
    })
  })
  await page.route('**/api/supplier-contracts/issue', async (route) => {
    const body = route.request().postDataJSON() as { recordIds: string[] }
    issues.push(body.recordIds)
    return route.fulfill({
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: { 'content-disposition': 'attachment; filename=contract.xlsx' },
      body: Buffer.from('xlsx'),
    })
  })
  return { exports, issues }
}

test('contract export and issue use the checked list target or the current row target', async ({ page }) => {
  const { exports, issues } = await mockContractActions(page)
  await page.goto('/supplier-contracts')
  const selectedCheckbox = page.getByRole('checkbox', { name: '选择合同记录 HT-SELECTED', exact: true })
  const currentRow = page.locator('tr[data-production-record="contract-current"]')
  await selectedCheckbox.check()

  await page.getByRole('button', { name: '菜单', exact: true }).click()
  const selectedExportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  const selectedExportDownload = page.waitForEvent('download')
  await selectedExportMenu.getByRole('menuitem', { name: '导出所选合同（不变更状态）', exact: true }).click()
  await expect((await selectedExportDownload).suggestedFilename()).toBe('contract.xlsx')
  await expect.poll(() => exports).toEqual([['contract-selected']])
  await expect(selectedCheckbox).toBeChecked()

  await page.getByRole('button', { name: '菜单', exact: true }).click()
  const selectedIssueMenu = await openWorkspaceOperationMenu(page, '提交', 'context')
  const selectedIssueDownload = page.waitForEvent('download')
  await selectedIssueMenu.getByRole('menuitem', { name: '下发所选合同给供应商（导出文件）', exact: true }).click()
  await expect((await selectedIssueDownload).suggestedFilename()).toBe('contract.xlsx')
  await expect.poll(() => issues).toEqual([['contract-selected']])
  await expect(selectedCheckbox).not.toBeChecked()

  await selectedCheckbox.check()
  await currentRow.locator('td').nth(2).click({ button: 'right' })
  const currentExportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  const currentExportDownload = page.waitForEvent('download')
  await currentExportMenu.getByRole('menuitem', { name: '导出合同（不变更状态）', exact: true }).click()
  await expect((await currentExportDownload).suggestedFilename()).toBe('contract.xlsx')
  await expect.poll(() => exports).toEqual([['contract-selected'], ['contract-current']])
  await expect(selectedCheckbox).toBeChecked()

  await currentRow.locator('td').nth(2).click({ button: 'right' })
  const currentIssueMenu = await openWorkspaceOperationMenu(page, '提交', 'context')
  const currentIssueDownload = page.waitForEvent('download')
  await currentIssueMenu.getByRole('menuitem', { name: '下发供应商（导出文件）', exact: true }).click()
  await expect((await currentIssueDownload).suggestedFilename()).toBe('contract.xlsx')
  await expect.poll(() => issues).toEqual([['contract-selected'], ['contract-current']])
  await expect(selectedCheckbox).toBeChecked()

  await currentRow.getByRole('checkbox').check()
  await currentRow.locator('td').nth(2).click({ button: 'right' })
  const checkedRowExportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  const checkedRowExportDownload = page.waitForEvent('download')
  await checkedRowExportMenu.getByRole('menuitem', { name: '导出所选合同（不变更状态）', exact: true }).click()
  await expect((await checkedRowExportDownload).suggestedFilename()).toBe('contract.xlsx')
  await expect.poll(() => exports).toEqual([['contract-selected'], ['contract-current'], ['contract-selected', 'contract-current']])
  await expect(selectedCheckbox).toBeChecked()
  await expect(currentRow.getByRole('checkbox')).toBeChecked()
})
