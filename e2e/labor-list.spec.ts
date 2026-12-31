import { expectWorkspaceCondition } from './workspace-condition-assertions'
import { expect, test } from '@playwright/test'
import { clickOpensNewTab } from './newTab'
import { expectMaterialStyleCell, expectWorkspaceIdentityColumnsFrozen, scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'
import { openWorkspaceFieldFilter, openWorkspaceFilterSortPanel, selectWorkspaceFilterOption, selectWorkspaceSortField } from './workspace-condition-assertions'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

const userPayload = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

const quoterPayload = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: 'quoter@example.com',
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const bossPayload = {
  user: {
    unionId: 'e2e-boss-union',
    name: '测试老板',
    enName: null,
    email: 'boss@example.com',
    avatarUrl: null,
    roles: [{ code: 'boss', name: '老板' }],
  },
}

const readerPayload = {
  user: {
    unionId: 'e2e-reader-union',
    name: '确认工费只读',
    enName: null,
    email: 'reader@example.com',
    avatarUrl: null,
    roles: [{ code: 'workspace_reader', name: '确认工费只读' }],
    workspaceScopes: { read: ['labor'], edit: [] },
  },
}

const processingRecord = {
  id: 'labor-processing',
  feishuRecordId: 'recvLaborProcessing',
  productionRecordId: 'prod-processing',
  sku: 'SKU-PROCESSING',
  quantity: '10',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '报价处理',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 0,
  purchaseCost: 81.5,
  plateFee: 80,
  finalPlateFee: null,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T06:54:00.000Z',
}

const approvedRecord = {
  id: 'labor-approved',
  feishuRecordId: 'recvLaborApproved',
  productionRecordId: 'prod-approved',
  sku: 'SKU-APPROVED',
  quantity: '8',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '审核通过',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 120,
  purchaseCost: 81.5,
  plateFee: 80,
  finalPlateFee: 50,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T07:00:00.000Z',
}

const pendingReviewRecord = {
  id: 'labor-pending',
  feishuRecordId: 'recvLaborPending',
  productionRecordId: 'prod-pending',
  sku: 'SKU-PENDING',
  quantity: '6',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '老板审核',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 80,
  purchaseCost: 60,
  plateFee: 40,
  finalPlateFee: 20,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T07:10:00.000Z',
}

const laborPayload = {
  records: [{
    id: 'labor-1',
    feishuRecordId: 'recvLabor1',
    productionRecordId: 'prod-1',
    sku: 'GZR1127-14K-50-2.5U',
    quantity: '15',
    material: 'S925',
    style: '戒指',
    supplierName: '自营纯银',
    laborType: null,
    laborStatus: null,
    quoter: null,
    finalAmount: 0,
    purchaseCost: 81.5,
    plateFee: 30,
    finalPlateFee: null,
    syncStatus: 'synced',
    updatedAt: '2026-09-08T06:54:00.000Z',
  }],
  summary: { total: 1, byStatus: {} },
}

const mixedSummary = { total: 2, byStatus: { 报价处理: 1, 审核通过: 1 } }

test('opens labor details from a selected row and only toggles from the checkbox column', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord, approvedRecord], summary: mixedSummary, total: 2 }),
    })
  })

  await page.goto('/labor-fee')
  const firstRow = page.locator('tbody tr').nth(0)
  const secondRow = page.locator('tbody tr').nth(1)
  const firstCheckbox = firstRow.getByRole('checkbox', { name: '选择工费记录 recvLaborProcessing' })
  const secondCheckbox = secondRow.getByRole('checkbox', { name: '选择工费记录 recvLaborApproved' })

  await firstCheckbox.check()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await secondRow.locator('td').first().click({ position: { x: 4, y: 8 } })
  await expect(secondCheckbox).toBeChecked()
  await expect(page.getByText('已选择 2 条')).toBeVisible()
  await expect(page).toHaveURL(/\/labor-fee$/)

  const popup = await clickOpensNewTab(page, firstRow)
  await expect(popup).toHaveURL(/\/labor-fee\/recvLaborProcessing$/)
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(firstCheckbox).toBeChecked()
  await expect(secondCheckbox).toBeChecked()
  await expect(page.getByText('已选择 2 条')).toBeVisible()
})

test('shows ordered labor operation categories and keeps a row primary submit limited to that row', async ({ page }) => {
  const other = { ...processingRecord, id: 'labor-other-processing', feishuRecordId: 'recvLaborOtherProcessing', sku: 'SKU-OTHER-PROCESSING' }
  const submittedIds: string[] = []
  await page.route('**/api/auth/me', route => route.fulfill({ json: quoterPayload }))
  await page.route('**/api/labor-fee-confirmations**', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ json: { records: [processingRecord, other], total: 2, summary: { total: 2, byStatus: { 报价处理: 2 } } } })
  })
  await page.route('**/api/labor-fee-confirmations/labor-other-processing/actions', async route => {
    submittedIds.push(new URL(route.request().url()).pathname.split('/').at(-2) ?? '')
    expect(route.request().postDataJSON()).toEqual({ action: 'submit_review' })
    await route.fulfill({ json: { ok: true } })
  })

  await page.goto('/labor-fee')
  const selectedRow = page.getByRole('row').filter({ has: page.getByText('SKU-PROCESSING', { exact: true }) })
  await expect(selectedRow).toBeVisible({ timeout: 15_000 })
  const operationBar = page.getByLabel('批量工费操作')
  const categories = operationBar.locator('[data-workspace-operation-category]')
  await expect(categories).toHaveText(['提交', '导出', '修改', '复制', '退回', '删除'])
  await operationBar.getByRole('button', { name: '提交' }).click()
  await expect(page.getByRole('menuitem', { name: '提交所选工费审核', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')

  const targetRow = page.getByRole('row').filter({ hasText: 'SKU-OTHER-PROCESSING' })
  await selectedRow.getByRole('checkbox').check()
  const actionCell = targetRow.locator('[data-workspace-row-actions]')
  const submit = actionCell.getByRole('button', { name: '提交工费审核', exact: true })
  const history = actionCell.getByRole('button', { name: '单据关系与历史', exact: true })
  await expect(submit).toBeVisible()
  await expect(history).toBeInViewport({ ratio: 1 })
  const cellBox = (await actionCell.boundingBox())!
  const submitBox = (await submit.boundingBox())!
  const historyBox = (await history.boundingBox())!
  expect(submitBox.x + submitBox.width).toBeLessThanOrEqual(historyBox.x)
  expect(historyBox.x + historyBox.width).toBeLessThanOrEqual(cellBox.x + cellBox.width)
  await history.click({ trial: true })
  await targetRow.getByRole('button', { name: '提交工费审核', exact: true }).click()
  await expect.poll(() => submittedIds).toEqual(['labor-other-processing'])
  await expect(selectedRow.getByRole('checkbox')).toBeChecked()
})

test('keeps labor filters in the shared toolbar and preserves field editors', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))

  await page.goto('/labor-fee')

  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect(page.getByText(/"type": "text"/)).toHaveCount(0)
  await expect(page.getByText('自营纯银', { exact: true })).toBeVisible()

  const { panel, row } = await openWorkspaceFieldFilter(page, '工费类型')
  await expect(row.getByRole('button', { name: '候选值' })).toBeVisible()
  await row.getByRole('button', { name: '候选值', exact: true }).click()
  await expect(page.getByRole('listbox', { name: '候选值', exact: true }).getByRole('option', { name: '原始工费', exact: true })).toBeVisible()
  const panelBox = await panel.boundingBox()
  expect(panelBox).toBeTruthy()
  expect(panelBox!.x).toBeGreaterThanOrEqual(0)
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('opens the old-system labor record in the shared large dialog by default', async ({ page }) => {
  const legacyLaborPayload = {
    ...laborPayload,
    records: [{
      ...laborPayload.records[0],
      legacyLaborId: 'recLegacyLaborE2E01',
      legacyLaborUrl: 'https://www.u622068.nyat.app:43428/?laborFeeRecordId=recLegacyLaborE2E01',
    }],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(legacyLaborPayload) }))
  await page.route('https://www.u622068.nyat.app:43428/**', async (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Legacy labor</title>' }))

  await page.goto('/labor-fee')
  const legacyLink = page.getByRole('link', { name: 'recLegacyLaborE2E01' })
  await expect(legacyLink).toBeVisible()
  await scrollWorkspaceFilterTriggerIntoView(legacyLink)
  await legacyLink.click()

  const dialog = page.getByRole('dialog', { name: '旧系统工费 · recLegacyLaborE2E01' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://www.u622068.nyat.app:43428/?laborFeeRecordId=recLegacyLaborE2E01')
  await expect(dialog.getByText('旧系统若显示拒绝连接')).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: '在新标签页打开旧系统记录' })).toHaveAttribute('href', 'https://www.u622068.nyat.app:43428/?laborFeeRecordId=recLegacyLaborE2E01')
})

test('filters labor images by empty or not empty and amounts by number', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))

  await page.goto('/labor-fee')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()

  const { row: imageFilter } = await openWorkspaceFieldFilter(page, '产品图')
  await imageFilter.getByRole('button', { name: '第1条筛选操作' }).click()
  const operators = page.getByRole('listbox', { name: '第1条筛选操作' })
  await expect(operators.getByRole('option')).toHaveText(['为空', '不为空'])
  await expect(imageFilter.getByText('包含内容')).toHaveCount(0)
  await operators.getByRole('option', { name: '不为空', exact: true }).click()
  await expect(imageFilter.getByRole('button', { name: '第1条筛选操作' })).toHaveText('不为空')

  const customerPlateFeeHeader = page.locator('th[data-workspace-column="plateFee"]')
  await expect(customerPlateFeeHeader.getByText('客户版费', { exact: true })).toBeAttached()
  await expect(page.getByRole('columnheader', { name: '版费', exact: true })).toHaveCount(0)
  for (const label of ['核定工费', '采购成本', '客户版费', '供应商版费']) {
    const { row } = await openWorkspaceFieldFilter(page, label)
    await expect(row.getByRole('spinbutton', { name: '输入数值', exact: true })).toBeVisible()
    await expect(row.getByText('包含内容')).toHaveCount(0)
  }
})

test('keeps labor status card totals after selecting a status', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    const url = new URL(route.request().url())
    const status = url.searchParams.get('status')
    const records = status === '审核通过' ? [approvedRecord] : status === '报价处理' ? [processingRecord] : [processingRecord, approvedRecord]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records, summary: mixedSummary }) })
  })

  await page.goto('/labor-fee')
  const stats = page.getByRole('region', { name: '工费审核工作台分类筛选', exact: true })
  await expect(stats.getByRole('button', { name: /^全部\s/ })).toContainText('2')
  await expect(stats.getByRole('button', { name: /工费核算中/ })).toContainText('1')
  await expect(stats.getByRole('button', { name: /工费已通过/ })).toContainText('1')
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '批量导出' })).toHaveCount(0)
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByRole('link', { name: 'SKU-PROCESSING' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'SKU-APPROVED' })).toHaveCount(0)
  const table = page.locator('table')
  await expect(table.locator('[data-workspace-status]').filter({ hasText: '工费核算中' })).toHaveClass(/#2d6a7e/)
  await expect(table.locator('[data-workspace-status]').filter({ hasText: '工费已通过' })).toHaveClass(/(^|\s)text-brand(\s|$)/)

  await stats.getByRole('button', { name: /工费已通过/ }).click()
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByText('SKU-PROCESSING')).toHaveCount(0)
  await expect(table.getByText('¥120.000', { exact: true })).toBeVisible()
  await expect(table.getByText('¥50.00', { exact: true })).toBeVisible()
  await expect(stats.getByRole('button', { name: /^全部\s/ })).toContainText('2')
  await expect(stats.getByRole('button', { name: /工费核算中/ })).toContainText('1')
  await expect(stats.getByRole('button', { name: /工费已通过/ })).toContainText('1')
})

test('switches to the Bitable source view and filters its own workflow states', async ({ page }) => {
  const localRecord = { ...approvedRecord, id: 'labor-local', feishuRecordId: null, sku: 'SKU-LOCAL' }
  const legacyRecord = { ...approvedRecord, id: 'labor-legacy', feishuRecordId: null, sku: 'SKU-LEGACY' }
  await page.route('**/api/auth/me', route => route.fulfill({ json: userPayload }))
  await page.route('**/api/labor-fee-confirmations?*', async route => {
    const params = new URL(route.request().url()).searchParams
    const category = params.get('category')
    const inBitable = category === 'bitable'
    const categoryRecords = inBitable ? [processingRecord, approvedRecord]
      : category === 'legacy' ? [legacyRecord] : [processingRecord, approvedRecord, localRecord, legacyRecord]
    const records = categoryRecords.filter(record => !params.has('status') || record.laborStatus === params.get('status'))
    return route.fulfill({ json: { records, total: records.length, summary: {
      total: 4,
      byCategory: { bitable: 2, legacy: 1 },
      byStatus: { 报价处理: category === 'legacy' ? 0 : 1, 审核通过: category ? 1 : 3 },
    } } })
  })

  await page.goto('/labor-fee')
  const stats = page.getByRole('region', { name: '工费审核工作台分类筛选', exact: true })
  const source = stats.getByRole('button', { name: /^来源：多维表格/ })
  const approved = stats.getByRole('button', { name: /^工费已通过/ })
  const rows = page.locator('tbody')
  await expect(source).toContainText('2')
  await expect(rows.getByText('SKU-LOCAL')).toBeVisible()
  await source.focus()
  await page.keyboard.press('Enter')
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.getByText('SKU-APPROVED')).toBeVisible()
  await expect(rows.getByText('SKU-PROCESSING')).toBeVisible()
  await expect(rows.getByText('SKU-LOCAL')).toHaveCount(0)
  await expect(rows.getByText('SKU-LEGACY')).toHaveCount(0)
  await expect(approved).toContainText('1')

  await approved.click()
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await expect(approved).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.getByText('SKU-APPROVED')).toBeVisible()
  await expect(rows.getByText('SKU-PROCESSING')).toHaveCount(0)
  await expect(rows.getByText('SKU-LOCAL')).toHaveCount(0)
  await approved.click()
  await expect(rows.getByText('SKU-PROCESSING')).toBeVisible()
  await expect(approved).toHaveAttribute('aria-pressed', 'false')

  await stats.getByRole('button', { name: /^历史导入/ }).click()
  await expect(rows.getByText('SKU-LEGACY')).toBeVisible()
  await expect(rows.getByText('SKU-APPROVED')).toHaveCount(0)
  await stats.getByRole('button', { name: /^全部/ }).click()
  await expect(rows.getByText('SKU-LOCAL')).toBeVisible()
  await expect(rows.getByText('SKU-APPROVED')).toBeVisible()
})

test('shows increase labor for a selected approved record and leaves history in its row', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord, approvedRecord], summary: mixedSummary }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByRole('columnheader', { name: '操作' })).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: 'SKU-APPROVED' })
  const actions = row.getByRole('cell').last().getByRole('button')
  await expect(actions).toHaveCount(1)
  await expect(actions.first()).toHaveAccessibleName('单据关系与历史')
  const copy = await openWorkspaceOperationMenu(page, '复制')
  const increase = copy.getByRole('menuitem', { name: '按所选工费单新建涨价工费单', exact: true })
  await expect(increase).toBeDisabled()
  await page.keyboard.press('Escape')
  await row.getByRole('checkbox').check()
  await openWorkspaceOperationMenu(page, '复制')
  await expect(increase).toBeEnabled()
})

for (const contextMenu of [false, true]) {
  test(`quoter updates selected labor from the ${contextMenu ? 'batch menu' : 'toolbar'}`, async ({ page }) => {
    if (contextMenu) await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
    const eligible = { ...approvedRecord, id: 'approved-local', businessId: 'GF-LOCAL', feishuRecordId: null, sku: 'SKU-ELIGIBLE', contractStatus: '已下发' }
    const approved = { ...approvedRecord, contractStatus: '已下发' }
    const other = { ...approved, id: 'other-quoter', businessId: 'GF-OTHER', sku: 'SKU-OTHER' }
    const submitted: string[][] = []
    const updated = new Set<string>()
    await page.route('**/api/auth/me', (route) => route.fulfill({
      json: { user: { ...quoterPayload.user, roles: [...quoterPayload.user.roles, ...bossPayload.user.roles] } },
    }))
    await page.route('**/api/labor-fee-confirmations**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const query = new URL(route.request().url()).searchParams
      const activePage = Number(query.get('page') ?? 1)
      const pageSize = Number(query.get('pageSize') ?? 50)
      const records = (activePage === 1 ? [eligible, other] : [approved]).map((record) => updated.has(record.id)
        ? { ...record, laborStatus: '报价处理', laborType: '更新工费', contractStatus: '已撤回' }
        : record)
      return route.fulfill({ json: {
        canUpdateLabor: true, records, page: activePage, pageSize, total: pageSize + 1,
        summary: { total: pageSize + 1, byStatus: { 审核通过: pageSize + 1 - updated.size, 报价处理: updated.size } },
      } })
    })
    await page.route('**/api/labor-fee-confirmations/batch-update-labor', async (route) => {
      const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
      submitted.push(recordIds)
      if (recordIds.includes(other.id)) return route.fulfill({ status: 409, json: { error: 'labor_bitable_update_not_allowed' } })
      for (const id of recordIds) updated.add(id)
      return route.fulfill({ json: { ok: true, count: recordIds.length } })
    })
    await page.goto('/labor-fee')
    const eligibleRow = page.getByRole('row').filter({ hasText: 'SKU-ELIGIBLE' })
    const openUpdate = async () => {
      if (contextMenu) await page.getByRole('button', { name: '菜单', exact: true }).click()
      const sendBack = await openWorkspaceOperationMenu(page, '退回', contextMenu ? 'context' : 'toolbar')
      await sendBack.getByRole('menuitem', { name: '退回所选工费重新核算', exact: true }).click()
    }
    await expect(eligibleRow).toBeVisible()
    await expect(eligibleRow.getByRole('button', { name: '更新工费', exact: true })).toHaveCount(0)
    if (contextMenu) {
      await eligibleRow.getByRole('button', { name: '单据操作 GF-LOCAL' }).click()
      await expect(page.getByRole('group', { name: '当前单据' }).getByRole('menuitem', { name: '退回所选工费重新核算', exact: true })).toHaveCount(0)
      await page.keyboard.press('Escape')
    } else {
      const sendBack = await openWorkspaceOperationMenu(page, '退回')
      await expect(sendBack.getByRole('menuitem', { name: '退回所选工费重新核算', exact: true })).toBeDisabled()
      const labels = await sendBack.getByRole('menuitem').allTextContents()
      expect(labels.slice(-2)).toEqual(['撤销所选工费的审核通过', '退回所选工费重新核算'])
      await page.keyboard.press('Escape')
    }

    await eligibleRow.getByRole('checkbox').check()
    await openUpdate()
    const dialog = page.getByRole('dialog', { name: '更新工费', exact: true })
    await expect(dialog).toContainText('1 条工费记录')
    await dialog.getByRole('button', { name: '取消' }).click()
    expect(submitted).toEqual([])

    const otherCheckbox = page.getByRole('row').filter({ hasText: 'SKU-OTHER' }).getByRole('checkbox')
    await otherCheckbox.check()
    await openUpdate()
    await dialog.getByRole('button', { name: '更新工费', exact: true }).click()
    await expect(page.getByText('所选工费中有不符合更新条件的记录，本次整批未办理。')).toBeVisible()
    expect(submitted).toEqual([[eligible.id, other.id]])
    await expect(eligibleRow.getByRole('checkbox')).toBeChecked()
    await otherCheckbox.uncheck()

    await page.getByRole('button', { name: '下一页' }).click()
    const approvedRow = page.getByRole('row').filter({ hasText: 'SKU-APPROVED' })
    await approvedRow.getByRole('checkbox').check()
    await openUpdate()
    await expect(dialog).toContainText('2 条工费记录')
    await dialog.getByRole('button', { name: '更新工费', exact: true }).click()
    await expect.poll(() => submitted.at(-1)).toEqual([eligible.id, approved.id])
    await expect(approvedRow.getByText('更新工费', { exact: true })).toBeVisible()
    await expect(approvedRow.getByRole('checkbox')).not.toBeChecked()
    await expect(page).toHaveURL(/\/labor-fee\/?$/)
  })
}

test('a historical import can be selected for the assigned quoter to request a labor update', async ({ page }) => {
  const historicalRecord = {
    ...approvedRecord,
    id: 'legacy-imported-labor',
    businessId: 'GF-HIST-001',
    feishuRecordId: null,
    legacyLaborId: 'OLD-LABOR-001',
    contractStatus: '已下发',
    sku: 'SKU-HISTORICAL',
  }
  const submitted: string[][] = []
  await page.route('**/api/auth/me', route => route.fulfill({ json: quoterPayload }))
  await page.route('**/api/labor-fee-confirmations**', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ json: {
      canUpdateLabor: true,
      records: [historicalRecord],
      total: 1,
      summary: { total: 1, byStatus: { 审核通过: 1 }, byCategory: { legacy: 1 } },
    } })
  })
  await page.route('**/api/labor-fee-confirmations/batch-update-labor', async route => {
    submitted.push((route.request().postDataJSON() as { recordIds: string[] }).recordIds)
    return route.fulfill({ json: { ok: true, count: 1 } })
  })

  await page.goto('/labor-fee')
  await page.getByRole('button', { name: /^历史导入/ }).click()
  const row = page.getByRole('row').filter({ hasText: 'SKU-HISTORICAL' })
  await expect(row).toBeVisible()
  await row.getByRole('checkbox').check()
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  const update = sendBack.getByRole('menuitem', { name: '退回所选工费重新核算', exact: true })
  await expect(update).toBeEnabled()
  await update.click()
  const dialog = page.getByRole('dialog', { name: '更新工费', exact: true })
  await expect(dialog).toContainText('1 条工费记录')
  await dialog.getByRole('button', { name: '更新工费', exact: true }).click()
  await expect.poll(() => submitted).toEqual([[historicalRecord.id]])
})

test('cancelling 涨价工费 for a selected record keeps the list and selection', async ({ page }) => {
  const popups: string[] = []
  page.on('popup', (popup) => { popups.push(popup.url()) })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
    })
  })

  await page.goto('/labor-fee')
  const checkbox = page.getByRole('row').filter({ hasText: 'SKU-APPROVED' }).getByRole('checkbox')
  await checkbox.check()
  const copy = await openWorkspaceOperationMenu(page, '复制')
  const increase = copy.getByRole('menuitem', { name: '按所选工费单新建涨价工费单', exact: true })
  await increase.click()
  const dialog = page.getByRole('dialog', { name: '新建涨价工费单' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('SKU-APPROVED')
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(checkbox).toBeChecked()
  expect(popups).toEqual([])

  await openWorkspaceOperationMenu(page, '复制')
  await increase.click()
  await expect(dialog).toBeVisible()
  await page.locator('.ui-overlay').click({ position: { x: 8, y: 8 } })
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(checkbox).toBeChecked()
  expect(popups).toEqual([])
})

for (const mode of ['toolbar', 'context'] as const) {
  test(`increase labor from the ${mode} sends only the cross-page selection and keeps rejected records checked`, async ({ page }) => {
    if (mode === 'context') await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
    const other = { ...approvedRecord, id: 'labor-another-quoter', businessId: 'GF-OTHER', sku: 'SKU-OTHER-QUOTER', quoter: { unionId: 'another-quoter', name: '其他报价员' } }
    const posted: string[] = []
    await page.route('**/api/auth/me', route => route.fulfill({ json: quoterPayload }))
    await page.route('**/api/labor-fee-confirmations**', async route => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' || url.pathname !== '/api/labor-fee-confirmations') return route.fallback()
      const activePage = Number(url.searchParams.get('page') ?? 1)
      const pageSize = Number(url.searchParams.get('pageSize') ?? 50)
      return route.fulfill({ json: {
        records: activePage === 1 ? [approvedRecord, processingRecord] : [other], page: activePage, pageSize,
        total: pageSize + 1, summary: { total: pageSize + 1, byStatus: { 审核通过: pageSize, 报价处理: 1 } },
      } })
    })
    await page.route('**/api/labor-fee-confirmations/*/actions', async route => {
      const id = new URL(route.request().url()).pathname.split('/').at(-2)!
      expect(route.request().postDataJSON()).toEqual({ action: 'increase_labor' })
      posted.push(id)
      if (id === other.id) return route.fulfill({ status: 403, json: { error: 'labor_action_forbidden' } })
      expect(id).toBe(approvedRecord.id)
      return route.fulfill({ json: { ok: true, laborId: 'labor-increased' } })
    })

    await page.goto('/labor-fee')
    const source = page.getByRole('row').filter({ hasText: approvedRecord.sku })
    await expect(source).toBeVisible({ timeout: 15_000 })
    await source.getByRole('checkbox').check()
    await page.getByRole('button', { name: '下一页' }).click()
    const rejected = page.getByRole('row').filter({ hasText: other.sku })
    await rejected.getByRole('checkbox').check()
    if (mode === 'context') await page.getByRole('button', { name: '菜单', exact: true }).click()
    const copy = await openWorkspaceOperationMenu(page, '复制', mode)
    await copy.getByRole('menuitem', { name: '按所选工费单新建涨价工费单', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建涨价工费单', exact: true })
    await expect(dialog).toContainText('已勾选 2 条工费单')
    await expect(dialog).toContainText('其他页已勾选 1 条')
    await expect(dialog).toContainText('关联的生产单和未下发合同')
    await dialog.getByRole('button', { name: '确认新建涨价工费单', exact: true }).click()
    await expect.poll(() => posted).toEqual([approvedRecord.id, other.id])
    await expect(page.getByText(/成功 1 条，失败 1 条/).first()).toBeVisible()
    await expect(rejected.getByRole('checkbox')).toBeChecked()
    await page.getByRole('button', { name: '上一页' }).click()
    await expect(source.getByRole('checkbox')).not.toBeChecked()
  })
}

test('hides labor row actions from boss', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
  }))
  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toBeVisible()
  const rowActions = page.getByRole('row').filter({ hasText: 'SKU-APPROVED' }).getByRole('cell').last().getByRole('button')
  await expect(rowActions).toHaveCount(1)
  await expect(rowActions.first()).toHaveAccessibleName('单据关系与历史')
  const operationBar = page.getByLabel('批量工费操作')
  await expect(operationBar.getByRole('button')).toHaveText(['提交', '导出', '修改', '退回'])
  await expect(operationBar.getByRole('button', { name: '提交', exact: true })).toHaveClass(/bg-brand/)
  await expect(operationBar.getByRole('button', { name: '退回', exact: true })).toHaveClass(/text-warning/)
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await expect(submit.getByRole('menuitem')).toHaveText(['审核通过所选工费'])
  await expect(submit.getByRole('menuitem', { name: '审核通过所选工费', exact: true })).toBeDisabled()
  const edit = await openWorkspaceOperationMenu(page, '修改')
  await expect(edit.getByRole('menuitem')).toHaveText(['批量修改核定工费、供应商版费与样品费'])
  await expect(edit.getByRole('menuitem', { name: '批量修改核定工费、供应商版费与样品费', exact: true })).toBeDisabled()
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  await expect(sendBack.getByRole('menuitem')).toHaveText(['退回所选工费给报价员', '撤销所选工费的审核通过'])
  await expect(sendBack.getByRole('menuitem', { name: '撤销所选工费的审核通过', exact: true })).toBeDisabled()
})

test('labor fee readers have history and export actions for readable records', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readerPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
  }))
  await page.goto('/labor-fee')
  const row = page.getByRole('row').filter({ hasText: 'SKU-APPROVED' })
  await expect(row).toBeVisible({ timeout: 25_000 })
  await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toBeVisible()
  await expect(row.getByRole('button')).toHaveCount(1)
  await expect(row.getByRole('button', { name: '单据关系与历史', exact: true })).toBeVisible()
  await expect(page.getByLabel('批量工费操作').getByRole('button')).toHaveText(['导出'])
  const exportMenu = await openWorkspaceOperationMenu(page, '导出')
  const exportButton = exportMenu.getByRole('menuitem', { name: '导出全部可查的审核通过工费（不含图片）', exact: true })
  await expect(exportButton).toBeVisible()
  await expect(exportButton).toBeEnabled()
  const customExport = exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true })
  await expect(customExport).toBeDisabled()
  await expect(exportMenu.getByRole('menuitem', { name: /导出勾选（无图）|导出全部（含图）/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await row.getByRole('checkbox').check()
  await openWorkspaceOperationMenu(page, '导出')
  await expect(customExport).toBeEnabled()
  await customExport.click()
  const dialog = page.getByRole('dialog', { name: '自定义导出', exact: true })
  await expect(dialog.getByRole('button', { name: '导出所选 1 条' })).toBeEnabled()
})

test('lets a labor fee reader export all visible records with the confirmation template', async ({ page }) => {
  const exportRequests: Array<{ method: string; body: unknown }> = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readerPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/list-export-all', async (route) => {
    exportRequests.push({ method: route.request().method(), body: route.request().postDataJSON() })
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('确认工费_20260917.xlsx')}` },
      body: Buffer.from('xlsx'),
    })
  })
  await page.goto('/labor-fee')
  await expect(page.getByRole('row').filter({ hasText: 'SKU-APPROVED' })).toBeVisible({ timeout: 15_000 })
  const exportMenu = await openWorkspaceOperationMenu(page, '导出')
  const exportButton = exportMenu.getByRole('menuitem', { name: '导出全部可查的审核通过工费（不含图片）', exact: true })
  await expect(exportButton).toBeEnabled()
  await expect(page.getByText('已选择', { exact: true })).toHaveCount(0)
  const downloadPromise = page.waitForEvent('download')
  await exportButton.click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('确认工费_20260917.xlsx')
  await expect.poll(() => exportRequests.length).toBe(1)
  expect(exportRequests[0]).toEqual({ method: 'POST', body: {} })
})

test('labor list sends page, pageSize, sort and columnFilters to the server', async ({ page }) => {
  const listUrls: string[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions')) return route.fallback()
    listUrls.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) })
  })
  await page.goto('/labor-fee')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect.poll(() => listUrls.length).toBeGreaterThan(0)
  const first = new URL(listUrls[0]!)
  expect(first.searchParams.get('page')).toBe('1')
  expect(first.searchParams.get('pageSize')).toBe('10')
  const panel = await openWorkspaceFilterSortPanel(page, 'sort')
  await panel.getByRole('button', { name: '添加排序', exact: true }).click()
  await selectWorkspaceSortField(panel, 0, '更新时间')
  await panel.getByRole('button', { name: '升序', exact: true }).click()
  await expect.poll(() => listUrls.some((url) => new URL(url).searchParams.get('sortField') === 'updatedAt')).toBe(true)
  expect(listUrls.some((url) => new URL(url).searchParams.get('sortDirection') === 'asc')).toBe(true)
  await expectWorkspaceCondition(page, '更新时间：升序')
  const opened = await openWorkspaceFieldFilter(page, '工费类型')
  await opened.row.getByRole('button', { name: '候选值', exact: true }).click()
  await selectWorkspaceFilterOption(page, '原始工费')
  await expect.poll(() => listUrls.some((url) => {
    const filters = new URL(url).searchParams.get('columnFilters')
    return Boolean(filters && filters.includes('laborType') && filters.includes('原始工费'))
  })).toBe(true)
  await expectWorkspaceCondition(page, '工费类型：原始工费')
  await expectWorkspaceCondition(page, '更新时间：升序')
  const filters = await openWorkspaceFilterSortPanel(page)
  await filters.getByRole('button', { name: '清除', exact: true }).click()
  await expect.poll(() => new URL(listUrls.at(-1)!).searchParams.get('columnFilters')).toBeNull()
  await expectWorkspaceCondition(page, '更新时间：升序')
})

test('shows full labor list headers and keeps the toolbar flush with the table', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [processingRecord, approvedRecord], summary: mixedSummary, total: 2 }),
  }))

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible({ timeout: 15_000 })
  const search = page.getByRole('textbox', { name: '搜索', exact: true })
  await expect(search).toBeVisible()
  await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)

  for (const name of ['材质·款式', '工费类型', '状态', '核定工费', '采购成本', '客户版费', '供应商版费', '样品费', '更新时间', '关联报价']) {
    const header = page.locator('th[data-workspace-column]').filter({ hasText: name }).first()
    await header.scrollIntoViewIfNeeded()
    await expect(header.getByText(name, { exact: true })).toBeVisible()
    expect(await header.evaluate((el) => {
      const inner = el.firstElementChild as HTMLElement | null
      if (!inner) return false
      return inner.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1
    })).toBe(true)
  }

  const batchBar = page.getByLabel('批量工费操作')
  await expect(batchBar.getByRole('button')).toHaveText(['提交', '导出', '修改', '复制', '退回', '删除'])
  const tableTop = page.locator('[data-workspace-table-top-scroll]')
  const batchBox = await batchBar.boundingBox()
  const tableBox = await tableTop.boundingBox()
  expect(batchBox).toBeTruthy()
  expect(tableBox).toBeTruthy()
  expect(tableBox!.y - (batchBox!.y + batchBox!.height)).toBeLessThan(20)
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await expect(submit.getByRole('menuitem')).toHaveText(['提交所选工费审核', '加急提交所选工费审核', '工费终审加急'])
  await expect(submit.getByRole('menuitem', { name: '提交所选工费审核', exact: true })).toBeDisabled()
  const exportMenu = await openWorkspaceOperationMenu(page, '导出')
  await expect(exportMenu.getByRole('menuitem')).toHaveText(['导出所选工费费用明细', '自定义导出'])
  const edit = await openWorkspaceOperationMenu(page, '修改')
  await expect(edit.getByRole('menuitem')).toHaveText(['批量修改核定工费、供应商版费与样品费', '从其他工费单同步明细'])
  await expect(edit.getByRole('menuitem', { name: '批量修改核定工费、供应商版费与样品费', exact: true })).toBeDisabled()
  await expect(edit.getByRole('menuitem', { name: '从其他工费单同步明细', exact: true })).toBeDisabled()
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  await expect(sendBack.getByRole('menuitem')).toHaveText(['退回所选工费给跟单员', '撤回所选工费的终审申请'])
  await expect(sendBack.getByRole('menuitem', { name: '退回所选工费给跟单员', exact: true })).toBeDisabled()
  const listSection = search.locator('xpath=ancestor::section[1]')
  expect(await listSection.evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/rgba\(0,\s*0,\s*0,\s*0\)|transparent/)
})

test('batch sync selects one matching labor record and applies immediately to every labor target', async ({ page }) => {
  const processingRecord2 = {
    ...processingRecord,
    id: 'labor-processing-2',
    feishuRecordId: 'recvLaborProcessing2',
    sku: 'SKU-PROCESSING-2',
    material: 'S925',
    style: '戒指',
  }
  const applyRequests: string[] = []
  const candidateUrls: string[] = []
  let releaseFilteredCandidates: (() => void) | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    const url = route.request().url()
    if (url.includes('/batch-sync') || url.includes('/sync-')) return route.fallback()
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: [{ ...processingRecord, material: 'S925', style: '戒指' }, processingRecord2],
        summary: { total: 2, byStatus: { 报价处理: 2 } },
        total: 2,
      }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-sync/preview', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ recordIds: ['labor-processing', 'labor-processing-2'] })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidateRecordId: 'labor-processing',
        material: 'S925',
        style: '戒指',
        targets: [
          { recordId: 'labor-processing', item: 'SKU-PROCESSING', customer: '测试客户', material: 'S925', style: '戒指' },
          { recordId: 'labor-processing-2', item: 'SKU-PROCESSING-2', customer: '第二位客户', material: 'S925', style: '戒指' },
        ],
      }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/labor-processing/sync-candidates**', async (route) => {
    candidateUrls.push(route.request().url())
    expect(new URL(route.request().url()).searchParams.get('excludedRecordIds')).toBeNull()
    const query = new URL(route.request().url()).searchParams.get('query')
    if (query) await new Promise<void>((resolve) => { releaseFilteredCandidates = resolve })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidates: [{ recordId: 'e2e-source-001', feishuRecordId: 'rec-source-001', businessId: 'GF202609140018', customer: 'APE158-14K', status: '审核通过', description: '同步来源工费', updatedAt: '2026-09-01T09:00:00.000Z' }],
        page: 1,
        pageSize: 20,
        total: 1,
      }),
    })
  })
  for (const recordId of ['labor-processing', 'labor-processing-2']) {
    await page.route(`**/api/labor-fee-confirmations/${recordId}/sync-apply`, async (route) => {
      applyRequests.push(recordId)
      expect(route.request().postDataJSON()).toEqual({ sourceRecordId: 'e2e-source-001' })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    })
  }

  await page.goto('/labor-fee')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const edit = await openWorkspaceOperationMenu(page, '修改')
  await edit.getByRole('menuitem', { name: '从其他工费单同步明细', exact: true }).click()

  const sourceDialog = page.getByRole('dialog', { name: '选择批量同步来源' })
  await expect(sourceDialog).toBeVisible()
  await expect(sourceDialog).toContainText('仅显示相同材质和款式的工费审核记录')
  await expect(sourceDialog).toContainText('报价员备注和有权查看的私密备注')
  await expect(sourceDialog).toContainText('并立即保存到所选工费')
  await expect(sourceDialog).not.toContainText('珠宝报价')
  await expect(sourceDialog.getByRole('columnheader', { name: /系统 ID/ })).toBeVisible()
  await expect(sourceDialog.getByRole('columnheader', { name: /多维表格记录 ID/ })).toBeVisible()
  await expect(sourceDialog.getByText('GF202609140018')).toBeVisible()
  await expect(sourceDialog.getByText('rec-source-001')).toBeVisible()
  const filteredRequest = page.waitForRequest((request) => request.url().includes('/sync-candidates?') && new URL(request.url()).searchParams.get('query') === 'GF202609140018')
  await sourceDialog.getByRole('textbox', { name: '搜索候选报价' }).fill('GF202609140018')
  await filteredRequest
  await expect(sourceDialog.locator('[data-candidate-table-scroller] table')).toHaveCount(0)
  await expect(sourceDialog.getByRole('button', { name: '选择GF202609140018' })).toHaveCount(0)
  releaseFilteredCandidates?.()
  await expect(sourceDialog.locator('[data-candidate-table-scroller] table')).toBeVisible()
  await sourceDialog.getByRole('button', { name: '选择GF202609140018' }).click()
  const confirmDialog = page.getByRole('dialog', { name: '确认批量同步工费' })
  await expect(confirmDialog).toContainText('e2e-source-001')
  await expect(confirmDialog).toContainText('倒模重量（如有）和全部报价明细')
  await expect(confirmDialog).toContainText('保留原有备注')
  await expect(confirmDialog).toContainText('SKU-PROCESSING-2')
  await expect(confirmDialog).toContainText('目标工费')
  await confirmDialog.getByRole('button', { name: '确认同步 2 条' }).click()

  await expect(page.getByRole('dialog', { name: '批量同步结果' })).toContainText('已成功同步 2 条。')
  expect(applyRequests).toEqual(['labor-processing', 'labor-processing-2'])
  expect(candidateUrls.length).toBeGreaterThan(0)
})

test('boss batch approve names SKU and reason when mixed statuses fail', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        results: [
          { recordId: pendingReviewRecord.id, ok: true, sku: pendingReviewRecord.sku, laborStatus: '审核通过' },
          { recordId: approvedRecord.id, ok: false, error: 'labor_status_mismatch', sku: approvedRecord.sku, laborStatus: '审核通过' },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await submit.getByRole('menuitem', { name: '审核通过所选工费', exact: true }).click()
  const warning = page.getByRole('dialog', { name: '部分记录状态不允许此操作' })
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('SKU-APPROVED（审核通过）')
  await warning.getByRole('button', { name: '仍要继续' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'SKU-APPROVED' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('当前状态为「审核通过」，不允许执行此操作')
})

test('quoter can batch return to follower with a shared reason', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord], summary: { total: 1, byStatus: { 报价处理: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: processingRecord.id, ok: true, status: '退回跟单' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  const returnButton = sendBack.getByRole('menuitem', { name: '退回所选工费给跟单员', exact: true })
  await expect(returnButton).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await openWorkspaceOperationMenu(page, '退回')
  await returnButton.click()
  const dialog = page.getByRole('dialog', { name: '退回跟单' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '退回跟单' })).toBeDisabled()
  await dialog.getByLabel('原因').fill('跟单资料不全')
  await dialog.getByRole('button', { name: '退回跟单' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '批量退回跟单' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [processingRecord.id], action: 'return_to_follower', reason: '跟单资料不全' })
})

test('quoter can batch withdraw review from 老板审核', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord], summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: pendingReviewRecord.id, ok: true, status: '报价处理' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  const withdrawButton = sendBack.getByRole('menuitem', { name: '撤回所选工费的终审申请', exact: true })
  await expect(withdrawButton).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await openWorkspaceOperationMenu(page, '退回')
  await withdrawButton.click()
  await expect(page.getByRole('status').filter({ hasText: /撤回提交.*(成功|完成)/ })).toBeVisible()
  expect(posted).toEqual({ recordIds: [pendingReviewRecord.id], action: 'withdraw_review', reason: '' })
})

test('老板审核 list marks urgent rows with coral fill and batch 加急 posts urgent', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  const urgentRecord = { ...pendingReviewRecord, urgentAt: '2026-09-24T07:00:00.000Z' }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [urgentRecord], summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: urgentRecord.id, ok: true, status: '老板审核' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  const urgentRow = page.locator('tr[data-urgent="true"]')
  await expect(urgentRow).toHaveCount(1)
  await expect(urgentRow).toHaveCSS('background-color', 'rgb(255, 247, 245)')
  await expect(urgentRow).toHaveCSS('border-top-width', '0px')
  const urgentShadow = await urgentRow.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(urgentShadow.replace(/\s/g, '')).not.toMatch(/232,180,168/)
  expect(urgentShadow.replace(/\s/g, '')).not.toMatch(/212,106,84/)
  const thumb = urgentRow.locator('[data-labor-list-thumb]')
  const mark = urgentRow.locator('[data-urgent-mark]')
  await expect(mark).toHaveText('加急')
  await expect(mark).toHaveCSS('background-color', 'rgb(212, 106, 84)')
  const thumbBox = await thumb.boundingBox()
  const markBox = await mark.boundingBox()
  expect(thumbBox).toBeTruthy()
  expect(markBox).toBeTruthy()
  expect(markBox!.x).toBeGreaterThanOrEqual(thumbBox!.x - 1)
  expect(markBox!.x + markBox!.width).toBeLessThanOrEqual(thumbBox!.x + thumbBox!.width + 1)
  expect(markBox!.y).toBeGreaterThanOrEqual(thumbBox!.y - 1)
  expect(markBox!.y + markBox!.height).toBeLessThanOrEqual(thumbBox!.y + thumbBox!.height + 1)
  await expect(page.getByRole('table').getByText('【加急】')).toHaveCount(0)
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await submit.getByRole('menuitem', { name: '工费终审加急', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '批量加急' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [urgentRecord.id], action: 'urgent', reason: '' })
})

test('quoter batch 加急提交 posts submit_review with urgent', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord], summary: { total: 1, byStatus: { 报价处理: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: processingRecord.id, ok: true, status: '老板审核' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await submit.getByRole('menuitem', { name: '加急提交所选工费审核', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '批量加急提交' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [processingRecord.id], action: 'submit_review', reason: '', urgent: true })
})

test('quoter batch withdraw warns when mixed statuses are selected', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, processingRecord], summary: { total: 2, byStatus: { 老板审核: 1, 报价处理: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        results: [
          { recordId: pendingReviewRecord.id, ok: true, sku: pendingReviewRecord.sku, laborStatus: '报价处理' },
          { recordId: processingRecord.id, ok: false, error: 'labor_status_mismatch', sku: processingRecord.sku, laborStatus: '报价处理' },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  await sendBack.getByRole('menuitem', { name: '撤回所选工费的终审申请', exact: true }).click()
  const warning = page.getByRole('dialog', { name: '部分记录状态不允许此操作' })
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('SKU-PROCESSING（报价处理）')
  await warning.getByRole('button', { name: '仍要继续' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'SKU-PROCESSING' })).toBeVisible()
})

test('boss can batch withdraw approval from 审核通过', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: approvedRecord.id, ok: true, status: '老板审核' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '其他', exact: true })).toHaveCount(0)
  const sendBack = await openWorkspaceOperationMenu(page, '退回')
  const withdrawButton = sendBack.getByRole('menuitem', { name: '撤销所选工费的审核通过', exact: true })
  await expect(withdrawButton).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await openWorkspaceOperationMenu(page, '退回')
  await withdrawButton.click()
  await expect(page.getByRole('status').filter({ hasText: /撤销通过.*(成功|完成)/ })).toBeVisible()
  expect(posted).toEqual({ recordIds: [approvedRecord.id], action: 'withdraw_approval', reason: '' })
})

test('super admin batch withdraws approval only for 审核通过 and withdraws submission only for 老板审核', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [approvedRecord, pendingReviewRecord], summary: { total: 2, byStatus: { 审核通过: 1, 老板审核: 1 } }, total: 2 }),
  }))
  await page.goto('/labor-fee')
  const actions = await openWorkspaceOperationMenu(page, '退回')
  const withdraw = actions.getByRole('menuitem', { name: '撤回所选工费的终审申请', exact: true })
  const revoke = actions.getByRole('menuitem', { name: '撤销所选工费的审核通过', exact: true })
  await expect(withdraw).toBeDisabled()
  await expect(revoke).toBeDisabled()
  await page.keyboard.press('Escape')
  const approved = page.getByRole('checkbox', { name: `选择工费记录 ${approvedRecord.feishuRecordId}` })
  await approved.check()
  await openWorkspaceOperationMenu(page, '退回')
  await expect(withdraw).toBeDisabled()
  await expect(revoke).toBeEnabled()
  await page.keyboard.press('Escape')
  await approved.uncheck()
  await page.getByRole('checkbox', { name: `选择工费记录 ${pendingReviewRecord.feishuRecordId}` }).check()
  await openWorkspaceOperationMenu(page, '退回')
  await expect(withdraw).toBeEnabled()
  await expect(revoke).toBeDisabled()
})

test('withdrawn labor rows use a left accent until re-approved', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [
        { ...approvedRecord, id: 'labor-withdrawn', feishuRecordId: 'recvLaborWithdrawn', laborStatus: '老板审核', contractStatus: '已撤回', sku: 'SKU-WITHDRAWN' },
        approvedRecord,
      ],
      summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } },
      total: 2,
    }),
  }))
  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-WITHDRAWN')).toBeVisible()
  await expect(page.locator('tbody tr').filter({ hasText: 'SKU-WITHDRAWN' })).toHaveAttribute('data-withdrawn', 'true')
  await expect(page.locator('tbody tr').filter({ hasText: 'SKU-APPROVED' })).not.toHaveAttribute('data-withdrawn', 'true')
})

test('boss can batch update final price and plate fee', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch/')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch/final-results', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        results: [
          { recordId: pendingReviewRecord.id, ok: true },
          { recordId: approvedRecord.id, ok: true },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  const edit = await openWorkspaceOperationMenu(page, '修改')
  const batchButton = edit.getByRole('menuitem', { name: '批量修改核定工费、供应商版费与样品费', exact: true })
  await expect(batchButton).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await openWorkspaceOperationMenu(page, '修改')
  await batchButton.click()
  const dialog = page.getByRole('dialog', { name: '批量改终价/版费' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '确认修改' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '核定工费增加' })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: '核定工费减少' })).toBeEnabled()
  await dialog.getByRole('button', { name: '核定工费增加' }).click()
  await expect(dialog).toBeVisible()
  expect(posted).toBeNull()
  await dialog.getByRole('button', { name: '核定工费增加' }).click()
  await dialog.getByLabel('核定工费', { exact: true }).fill('88')
  await dialog.getByRole('button', { name: '确认修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '批量修改正在提交' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: /批量修改.*(完成|成功)/ })).toBeVisible()
  expect(posted).toEqual({ recordIds: [pendingReviewRecord.id, approvedRecord.id], finalPrice: 88, requestId: expect.any(String) })
})

test('boss can batch increase selected final prices', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch/')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch/final-results', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        results: [
          { recordId: pendingReviewRecord.id, ok: true },
          { recordId: approvedRecord.id, ok: true },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const edit = await openWorkspaceOperationMenu(page, '修改')
  await edit.getByRole('menuitem', { name: '批量修改核定工费、供应商版费与样品费', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '批量改终价/版费' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '核定工费增加' })).toBeEnabled()
  await dialog.getByRole('button', { name: '核定工费增加' }).click()
  await expect(dialog.getByRole('button', { name: '核定工费增加' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog).toBeVisible()
  expect(posted).toBeNull()
  await dialog.getByLabel('核定工费', { exact: true }).fill('0.5')
  await expect(dialog.getByRole('button', { name: '确认修改' })).toBeEnabled()
  await dialog.getByRole('button', { name: '确认修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-operation-toast]').getByRole('status').filter({ hasText: /批量修改.*(完成|成功)/ })).toBeVisible()
  expect(posted).toEqual({ recordIds: [pendingReviewRecord.id, approvedRecord.id], finalPrice: 0.5, operation: 'add', requestId: expect.any(String) })
})

test('boss can batch set and adjust sample fee', async ({ page }) => {
  const posted: Array<Record<string, unknown>> = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch/')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch/final-results', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        results: [
          { recordId: pendingReviewRecord.id, ok: true },
          { recordId: approvedRecord.id, ok: true },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  const edit = await openWorkspaceOperationMenu(page, '修改')
  await edit.getByRole('menuitem', { name: '批量修改核定工费、供应商版费与样品费', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '批量改终价/版费' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '样品费增加' })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: '样品费减少' })).toBeEnabled()
  await dialog.getByLabel('样品费', { exact: true }).fill('40')
  await dialog.getByRole('button', { name: '样品费增加' }).click()
  await expect(dialog.getByRole('button', { name: '样品费增加' })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: '确认修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-operation-toast]').getByRole('status').filter({ hasText: /批量修改.*(完成|成功)/ })).toBeVisible()
  expect(posted).toEqual([{ recordIds: [pendingReviewRecord.id, approvedRecord.id], sampleFee: 40, operation: 'add', requestId: expect.any(String) }])
})

test('resets labor search from the toolbar without adding filters or sorting', async ({ page }) => {
  const listUrls: string[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions')) return route.fallback()
    listUrls.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) })
  })

  const firstPage = page.waitForResponse(response => new URL(response.url()).pathname === '/api/labor-fee-confirmations' && response.request().method() === 'GET')
  await page.goto('/labor-fee')
  expect((await firstPage).ok()).toBe(true)
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  const search = page.getByRole('textbox', { name: '搜索', exact: true })
  await search.fill('SKU-1')
  await expect.poll(() => listUrls.some((url) => new URL(url).searchParams.get('query') === 'SKU-1')).toBe(true)
  const afterQueryCount = listUrls.length
  await page.getByRole('button', { name: '清空搜索', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect.poll(() => listUrls.length).toBeGreaterThan(afterQueryCount)
  const last = new URL(listUrls[listUrls.length - 1]!)
  expect(last.searchParams.get('query')).toBeNull()
  expect(last.searchParams.get('columnFilters')).toBeNull()
  expect(last.searchParams.get('sortField')).toBeNull()
})

test('downloads the design-dev production order template without leaving the dialog', async ({ page }) => {
  const officeUrls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('officeapps.live.com')) officeUrls.push(request.url())
  })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))
  await page.goto('/labor-fee')
  const create = page.locator('[data-workspace-action-end]').getByRole('button', { name: '新建工费单', exact: true })
  await expect(create).toBeInViewport()
  const toolbar = page.locator('[data-workspace-batch-bar]').filter({ has: create })
  const toolbarBox = (await toolbar.boundingBox())!
  const createBox = (await create.boundingBox())!
  expect(Math.abs(toolbarBox.x + toolbarBox.width - createBox.x - createBox.width)).toBeLessThanOrEqual(1)
  await create.click()
  const dialog = page.getByRole('dialog', { name: '新建工费单' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('填写 SKU，选择订单类型（样品／大货），添加产品图或包装图后创建工费单，进入报价处理，由本人提交老板审核；报价员为本人。其他字段选填。')).toBeVisible()
  await expect(dialog.getByText('不走珠宝报价')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '下载 Excel 模板' })).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载 Excel 模板' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('设计开发工费单模板.xlsx')
  expect(officeUrls).toEqual([])
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('quoter keeps the labor list without the retired creation and template entry', async ({ page }) => {
  const officeUrls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('officeapps.live.com')) officeUrls.push(request.url())
  })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))
  await page.goto('/labor-fee')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await expect(submit.getByRole('menuitem', { name: '提交所选工费审核', exact: true })).toBeVisible()
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '其他', exact: true })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '新建工费单', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '下载 Excel 模板', exact: true })).toHaveCount(0)
  expect(officeUrls).toEqual([])
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
})

test('keeps labor checkbox, product image and material-style columns frozen while scrolling', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))
  await page.goto('/labor-fee')
  await expectMaterialStyleCell(page)
  await expectWorkspaceIdentityColumnsFrozen(page, { checkboxName: '选择当前工费记录', imageHeader: '产品图' })
})
