import { expect, test, type Page } from '@playwright/test'
import { mockUiWorkspaces } from './ui-workspace-fixtures'
import { fixture } from './production-table-fixture'
import { clickWorkspaceOperation, openWorkspaceOperationMenu } from './workspace-operation-menu'

const laborPath = '/api/labor-fee-confirmations'
const contractPath = '/api/supplier-contracts'
const editLaborResultsLabel = '批量修改核定工费、供应商版费与样品费'
const confirm = (page: Page) => page.getByRole('button', { name: '确认修改', exact: true })
const retry = (page: Page) => page.getByRole('button', { name: '重试未完成修改' })
const selectLabor = (page: Page, index: number) => page.getByRole('checkbox', { name: `选择工费记录 TEST-${index}`, exact: true })

async function mockList(page: Page, path: string, count: number) {
  const state = { total: count, reads: [] as number[] }
  await mockUiWorkspaces(page, path)
  await page.route(url => url.pathname === path, route => {
    const params = new URL(route.request().url()).searchParams
    const current = Number(params.get('page') ?? 1)
    const pageSize = Number(params.get('pageSize') ?? 10)
    state.reads.push(current)
    const offset = (current - 1) * pageSize
    const records = Array.from({ length: Math.min(pageSize, state.total - offset) }, (_, index) => {
      const id = `TEST-${offset + index + 1}`
      return {
        id, businessId: id, feishuRecordId: id, sku: id, quantity: '1', supplierName: '测试厂',
        laborStatus: path === contractPath ? '审核通过' : '老板审核', contractStatus: '未下发',
        finalPrice: 10, finalPlateFee: 2, image: null, syncStatus: 'synced',
      }
    })
    return route.fulfill({ json: {
      records, page: current, pageSize, total: state.total, canIssueContracts: true,
      summary: { total: count, byStatus: { 未下发: state.total, 老板审核: state.total } },
    } })
  })
  return state
}

test('工费金额拒绝改写，低高度窗口的标题和操作完整可见', async ({ page }) => {
  await mockList(page, laborPath, 1)
  await page.goto('/labor-fee')
  await selectLabor(page, 1).check()
  await clickWorkspaceOperation(page, '修改', editLaborResultsLabel)
  const dialog = page.getByRole('dialog', { name: '批量改终价/版费' })
  const price = dialog.getByLabel('核定工费', { exact: true })
  const plate = dialog.getByLabel('供应商版费', { exact: true })
  const sample = dialog.getByLabel('样品费', { exact: true })
  await plate.fill('8')
  await sample.fill('40')
  for (const amount of ['-2.5', '1e2', '1e-3', '1.2.3', '1e']) {
    await price.fill(amount)
    await expect(price).toHaveValue(amount)
    await expect(confirm(page)).toBeDisabled()
    await expect(dialog.getByRole('alert').first()).toBeVisible()
  }
  await price.clear()
  await price.pressSequentially('-2.5')
  await expect(price).toHaveValue('-2.5')
  await expect(confirm(page)).toBeDisabled()
  await price.fill('0')
  await expect(confirm(page)).toBeEnabled()
  await sample.fill('-1')
  await expect(confirm(page)).toBeDisabled()
  await sample.fill('40')
  await expect(confirm(page)).toBeEnabled()
  await dialog.getByRole('button', { name: '核定工费减少' }).click()
  await expect(confirm(page)).toBeDisabled()
  await price.fill('1.234')
  await expect(confirm(page)).toBeEnabled()
  for (const height of [560, 480]) {
    await page.setViewportSize({ width: 900, height })
    await expect(dialog.locator('header')).toBeInViewport({ ratio: 1 })
    await expect(dialog.locator('footer')).toBeInViewport({ ratio: 1 })
    await plate.focus()
    await expect(plate).toBeInViewport({ ratio: 1 })
    await sample.focus()
    await expect(sample).toBeInViewport({ ratio: 1 })
    await expect(confirm(page)).toBeInViewport({ ratio: 1 })
  }
})

test('工费超限先拦截，明确拒绝不生成重试任务', async ({ page }) => {
  await mockList(page, laborPath, 101)
  const requests: string[][] = []
  await page.route('**/batch/final-results', route => {
    requests.push(route.request().postDataJSON().recordIds)
    return route.fulfill({ status: 400, json: { error: 'labor_batch_too_many' } })
  })
  await page.goto('/labor-fee?pageSize=500')
  await expect(page.locator('[data-workspace-pagination]')).toContainText('共 101 条')
  await page.locator('[data-workspace-select-all=labor]').click()
  const edit = await openWorkspaceOperationMenu(page, '修改')
  const finalResults = edit.getByRole('menuitem', { name: editLaborResultsLabel, exact: true })
  await expect(finalResults).toBeDisabled()
  await expect(finalResults).toHaveAttribute('title', /100/)
  await page.keyboard.press('Escape')
  await selectLabor(page, 1).uncheck()
  await clickWorkspaceOperation(page, '修改', editLaborResultsLabel)
  await page.getByLabel('核定工费', { exact: true }).fill('2')
  await confirm(page).click()
  await expect.poll(() => requests[0]?.length).toBe(100)
  await expect(page.getByText(/一次最多修改 100 条工费审核记录/).first()).toBeVisible()
  await openWorkspaceOperationMenu(page, '修改')
  await expect(finalResults).toBeEnabled()
  await expect(retry(page)).toHaveCount(0)
  await page.reload()
  await expect(selectLabor(page, 1)).toBeVisible()
  await expect(retry(page)).toHaveCount(0)
})

test('旧工费批次只清理本批成功项，不改动等待期间的新勾选', async ({ page }) => {
  const state = await mockList(page, laborPath, 2)
  const gate = Promise.withResolvers<void>()
  const posts: string[][] = []
  await page.route('**/batch/final-results', async route => {
    const ids = route.request().postDataJSON().recordIds as string[]
    posts.push(ids)
    await gate.promise
    await route.fulfill({ json: { ok: true, results: ids.map(recordId => ({ recordId, ok: true })) } })
  })
  await page.goto('/labor-fee')
  await selectLabor(page, 1).check()
  await clickWorkspaceOperation(page, '修改', editLaborResultsLabel)
  await page.getByLabel('核定工费', { exact: true }).fill('1.234')
  const reads = state.reads.length
  await confirm(page).click()
  try {
    await expect.poll(() => posts).toEqual([['TEST-1']])
    await selectLabor(page, 2).check()
  } finally { gate.resolve() }
  await expect.poll(() => state.reads.length).toBeGreaterThan(reads)
  await expect(selectLabor(page, 1)).not.toBeChecked()
  await expect(selectLabor(page, 2)).toBeChecked()
})

for (const count of [1, 11, 21]) test(`合同待下发 ${count} 张，下发末页后重新读取有效页`, async ({ page }) => {
  const state = await mockList(page, contractPath, count)
  const lastPage = Math.max(1, (count - 1) / 10)
  const issued: string[][] = []
  await page.route('**/batch-preflight', route => route.fulfill({ json: {
    action: 'contract.export', total: 1, eligible: [{ id: `TEST-${count}`, businessNo: `TEST-${count}` }], ineligible: [],
  } }))
  await page.route('**/issue-image-review', route => route.fulfill({ json: { versioned: true, contracts: [], totalImages: 0, totalUnavailable: 0 } }))
  await page.route('**/supplier-contracts/issue', route => {
    issued.push(route.request().postDataJSON().recordIds)
    state.total--
    return route.fulfill({ contentType: 'application/octet-stream', body: 'test' })
  })
  await page.goto('/supplier-contracts?status=未下发')
  for (let offset = 10; offset < count; offset += 10) await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByRole('checkbox', { name: `选择合同记录 TEST-${count}`, exact: true }).check()
  await clickWorkspaceOperation(page, '提交', '下发供应商（导出文件）')
  await expect.poll(() => issued).toEqual([[`TEST-${count}`]])
  if (count === 1) await expect(page.getByText('当前没有符合条件的合同记录。')).toBeVisible()
  else {
    await expect(page.getByRole('checkbox', { name: `选择合同记录 TEST-${count - 1}`, exact: true })).toBeVisible()
    await expect(page.locator('[data-workspace-pagination]')).toContainText(`显示 ${count - 10}-${count - 1} 条`)
    expect(state.reads.slice(-2)).toEqual([lastPage + 1, lastPage])
  }
})

test('右键和列表菜单统一批量提交，仅在跟单确认供应商范围预检并保留结果', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu', autoGuide: false })))
  const { records, permissions } = await fixture(page, 'order_follower')
  const target = records[5]!
  Object.assign(target, { actions: ['confirm_supplier', 'void'] })
  permissions.actions.push('void')
  let fail = false
  const preflights: Array<{ action: string; ids: string[] }> = []
  await page.route('**/batch-preflight', async route => {
    const { action, ids } = route.request().postDataJSON()
    preflights.push({ action, ids })
    if (fail) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    await route.fulfill({ json: { action, total: 1, eligible: [], ineligible: [{ id: ids[0], businessNo: target.businessId, reason: '测试预检异常' }] } })
  })
  await page.reload()
  const checkbox = page.getByRole('checkbox', { name: '选择生产单 ' + target.businessId, exact: true })
  const statusCell = page.locator('[data-production-record="' + target.id + '"] [data-production-field="status"]')
  const open = async (category: string, label: string, row: boolean, selected = true) => {
    if (selected) await checkbox.check()
    else await checkbox.uncheck()
    if (row) await statusCell.click({ button: 'right' })
    else await page.locator('[data-workspace-list-menu]').click()
    const surface = page.getByRole('menu', { name: row ? '单据操作' : '列表操作', exact: true })
    await expect(surface).toBeVisible()
    const menu = await openWorkspaceOperationMenu(page, category, 'context')
    await menu.getByRole('menuitem', { name: label, exact: true }).click()
    if (selected) await expect(checkbox).toBeChecked()
    else await expect(checkbox).not.toBeChecked()
  }
  for (const [category, label] of [['退回', '退回给跟单员修改资料'], ['作废', '批量作废生产单'], ['提交', '按当前环节提交生产单']]) {
    await open(category, label, category === '作废')
    await expect(page.getByRole('dialog')).toContainText(label)
    if (category === '退回') {
      const dialog = page.getByRole('dialog', { name: label, exact: true })
      await expect(dialog).toContainText('所选 1 条生产单')
      await expect(dialog.getByRole('button', { name: '确认退回', exact: true })).toBeDisabled()
    }
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  expect(preflights).toEqual([])
  await page.getByRole('button', { name: /^跟单确认供应商/ }).click()
  await open('提交', '按当前环节提交生产单', false)
  await expect(page.getByRole('dialog')).toContainText('测试预检异常')
  expect(preflights.at(-1)).toEqual({ action: 'production.confirm_supplier', ids: [target.id] })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await open('提交', '按当前环节提交本单', true, false)
  const currentPreflight = page.getByRole('dialog', { name: '提交本单前核对供应商资料', exact: true })
  await expect(currentPreflight).toContainText('测试预检异常')
  expect(preflights.at(-1)).toEqual({ action: 'production.confirm_supplier', ids: [target.id] })
  await currentPreflight.getByRole('button', { name: '关闭', exact: true }).click()
  fail = true
  await open('提交', '按当前环节提交生产单', true)
  await expect(page.getByText(/批量提交预检失败|服务暂时不可用/).first()).toBeVisible()
})

test('跟单确认供应商范围从行号点批量提交，只按原批次合格项打开提交清单', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu', autoGuide: false })))
  const { records } = await fixture(page, 'order_follower')
  const [eligible, excluded, later] = records
  for (const record of records) record.status = '待确认供应商'
  await page.getByRole('button', { name: /^跟单确认供应商/ }).click()
  const reads = new Set<string>()
  const writes: string[] = []
  const batches: string[][] = []
  const gate = Promise.withResolvers<void>()
  await page.route('**/batch-preflight', async route => {
    const { action, ids } = route.request().postDataJSON()
    batches.push(ids)
    await gate.promise
    await route.fulfill({ json: {
      action, total: ids.length, eligible: [{ id: eligible.id, businessNo: eligible.businessId, sku: eligible.sku }],
      ineligible: ids.includes(excluded.id) ? [{ id: excluded.id, businessNo: excluded.businessId, sku: excluded.sku, reason: '供应商资料未填写' }] : [],
    } })
  })
  await page.route('**/api/production-workspace/*/actions', route => {
    writes.push(route.request().url())
    return route.fulfill({ status: 400, json: { error: 'unexpected_action' } })
  })
  await page.route(/\/api\/production-workspace\/[^/?]+$/, async route => {
    const record = records.find(item => route.request().url().endsWith('/' + item.id))
    if (!record) return route.fallback()
    reads.add(record.id)
    await route.fulfill({ json: { ...record, actions: ['confirm_supplier'], status: '待确认供应商', payload: {}, productImages: [], finalConfirmationImages: [], sampleImages: [], moldImages: [] } })
  })
  const checkbox = (record: typeof eligible) => page.getByRole('checkbox', { name: `选择生产单 ${record.businessId}`, exact: true })
  const open = async (selectedCount: number) => {
    await page.locator(`[data-workspace-row-menu="${eligible.id}"]`).click()
    const current = page.getByRole('menu', { name: '单据操作', exact: true })
    await expect(current.getByRole('group', { name: '批量操作', exact: true })).toBeVisible()
    await expect(current.locator('[data-workspace-selection-summary]')).toContainText(`已选择 ${selectedCount} 条`)
    const submit = await openWorkspaceOperationMenu(page, '提交', 'context')
    await submit.getByRole('menuitem', { name: '按当前环节提交生产单', exact: true }).click()
    await expect(checkbox(eligible)).toBeChecked()
  }
  try {
    await checkbox(eligible).check()
    await checkbox(excluded).check()
    await open(2)
    await expect.poll(() => batches).toEqual([[eligible.id, excluded.id]])
    await checkbox(later).check()
  } finally { gate.resolve() }
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('供应商资料未填写')
  await dialog.getByRole('button', { name: /继续办理/ }).click()
  await expect(dialog).toContainText('已勾选 1 条')
  await expect.poll(() => [...reads]).toEqual([eligible.id])
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(writes).toEqual([])
  reads.clear()
  await expect(checkbox(later)).toBeChecked()
  await expect(checkbox(excluded)).not.toBeChecked()
  await checkbox(later).uncheck()
  await checkbox(eligible).check()
  await open(1)
  await expect(dialog).toContainText('已勾选 1 条')
  await expect.poll(() => [...reads]).toEqual([eligible.id])
  expect(batches[1]).toEqual([eligible.id])
  expect(writes).toEqual([])
})
