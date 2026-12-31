import { expect, test, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'
import { createQuoteExportWorkbook, QUOTE_EXPORT_XLSX_TYPE } from '../api/src/quote-export-workbook'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'
import { clickOpensNewTab } from './newTab'

const records = Array.from({ length: 11 }, (_, index) => ({
  feishuRecordId: `row-quote-${index + 1}`,
  item: `右键验收报价 ${index + 1}`,
  sku: `SKU-${index + 1}`,
  style: '戒指',
  material: 'S925',
  customer: '测试客户',
  status: index === 1 ? '退回业务' : index === 2 ? '报价审核' : '业务确认',
  recognitionStatus: index === 3 ? '识别中' : '识别成功',
  canCopy: index !== 4,
  canDelete: index !== 2 && index !== 4,
  canEditForWorkflow: true,
  localId: `row-quote-local-${index + 1}`,
}))

async function mockQuoteMenu(page: Page, { remaining = 3, role = 'sales', quotes = records, buttonMode = false } = {}) {
  const previews: string[][] = []
  const reviewPreviews: string[][] = []
  const preflights: Array<{ action: string; ids: string[] }> = []
  const actions: Array<{ id: string; body: unknown }> = []
  const exports: string[][] = []
  const customExports: string[][] = []
  const copies: string[] = []
  const targetUnionId = 'row-menu-quoter'
  await page.addInitScript((buttonMode) => {
    if (!buttonMode) localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' }))
    window.EventSource = class extends EventTarget {
      constructor() {
        super()
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    } as unknown as typeof EventSource
  }, buttonMode)
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'row-menu-sales', name: '测试人员', roles: [{ code: role, name: role === 'sales' ? '业务员' : role === 'quoter' ? '报价员' : '仅阅读' }],
    workspaceScopes: { read: role === 'workspace_reader' ? ['quotation'] : [], edit: [] },
  } } }))
  await page.route('**/api/quotes?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const start = (Number(query.get('page') || 1) - 1) * 10
    return route.fulfill({ json: {
      quotes: quotes.slice(start, start + 10).map((record) => role === 'workspace_reader' ? { ...record, canCopy: false, canDelete: false, canEditForWorkflow: false } : record),
      total: quotes.length,
      summary: {
        all: quotes.length,
        businessConfirmation: quotes.filter(record => record.status === '业务确认').length,
        quoteReview: quotes.filter(record => record.status === '报价审核').length,
        approved: 0,
        returned: quotes.filter(record => record.status === '退回业务').length,
      },
    } })
  })
  await page.route('**/api/quote-urgent-quota', (route) => route.fulfill({ json: { limit: 3, used: 3 - remaining, remaining } }))
  await page.route('**/api/quote-assignees', (route) => route.fulfill({ json: { users: [{ unionId: targetUnionId, name: '测试报价员' }] } }))
  await page.route('**/api/batch-preflight', (route) => {
    const request = route.request().postDataJSON() as { action: string; ids: string[] }
    preflights.push(request)
    return route.fulfill({ json: {
      action: request.action, total: request.ids.length,
      eligible: request.ids.map(id => ({ id, businessNo: id, sku: quotes.find(record => record.feishuRecordId === id)?.sku })),
      ineligible: [],
    } })
  })
  await page.route('**/api/quotes/batch-submit-review/preview', (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    previews.push(recordIds)
    return route.fulfill({ json: {
      eligible: quotes.filter((record) => recordIds.includes(record.feishuRecordId)).map((record) => ({ ...record, recordId: record.feishuRecordId, targetUnionId })),
    } })
  })
  await page.route('**/api/quotes/batch-review/preview', (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    reviewPreviews.push(recordIds)
    const eligible = quotes.filter((record) => recordIds.includes(record.feishuRecordId) && record.status === '报价审核')
      .map((record) => ({ ...record, recordId: record.feishuRecordId }))
    return route.fulfill({ json: { eligible, excludedCount: recordIds.length - eligible.length } })
  })
  await page.route('**/api/quotes/*/actions', (route) => {
    actions.push({ id: new URL(route.request().url()).pathname.split('/').at(-2)!, body: route.request().postDataJSON() })
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/quotes/batch-copy', (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    copies.push(...recordIds)
    return route.fulfill({ json: { copied: recordIds } })
  })
  await page.route('**/api/quotes/export', async (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    exports.push(recordIds)
    const rows = recordIds.map((id) => quotes.find((record) => record.feishuRecordId === id)!).map((record) => ({
      salesperson: '测试人员', inquiryDate: '2026/12/05', sku: record.sku, orderType: '样品', quantity: '1',
      productionRequirements: record.item, quoteDetails: '', status: record.status, attachments: [],
    }))
    const workbook = await createQuoteExportWorkbook(rows, { loadImage: async () => null })
    await route.fulfill({
      contentType: QUOTE_EXPORT_XLSX_TYPE,
      headers: { 'content-disposition': 'attachment; filename="quotes.xlsx"' },
      body: Buffer.from(workbook.buffer),
    })
  })
  await page.route('**/api/workspace-custom-export', async (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    customExports.push(recordIds)
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('自定义报价')
    sheet.addRow(['SKU'])
    recordIds.forEach((id) => sheet.addRow([quotes.find((record) => record.feishuRecordId === id)?.sku]))
    await route.fulfill({ contentType: QUOTE_EXPORT_XLSX_TYPE, body: Buffer.from(await workbook.xlsx.writeBuffer()) })
  })
  return { actions, exports, customExports, copies, previews, reviewPreviews, preflights, targetUnionId }
}

const checkbox = (page: Page, index: number) => page.getByRole('checkbox', { name: `选择报价 row-quote-${index}`, exact: true })
const rowTrigger = (page: Page, index: number) => page.getByRole('button', { name: `单据操作 row-quote-${index}`, exact: true })
const currentQuoteMenu = (page: Page) => page.getByRole('menu', { name: '单据操作' }).getByRole('group', { name: '当前单据' })

for (const buttonMode of [false, true]) {
  test(buttonMode ? 'quote transfer opens transfer confirmation for one checked quote' : 'quote transfer from a checked row uses the cross-page selection', async ({ page }, testInfo) => {
    const quotes = records.map((record) => ({ ...record, status: '报价审核' }))
    const { actions, reviewPreviews, targetUnionId } = await mockQuoteMenu(page, { role: 'quoter', quotes, buttonMode })
    await page.goto('/quotes')
    await checkbox(page, 3).check()
    if (!buttonMode) {
      await page.getByRole('button', { name: '下一页', exact: true }).click()
      await checkbox(page, 11).check()
    }
    const ids = buttonMode ? ['row-quote-3'] : ['row-quote-3', 'row-quote-11']
    const openTransfer = async () => {
      if (!buttonMode) await checkbox(page, 11).click({ button: 'right' })
      const menu = await openWorkspaceOperationMenu(page, '其他', buttonMode ? 'toolbar' : 'context')
      await menu.getByRole('menuitem', { name: '转交所选报价给报价员', exact: true }).click()
    }
    const dialog = page.getByRole('dialog', { name: '确认转交所选报价', exact: true })
    const receiver = dialog.getByRole('button', { name: '接收报价员', exact: true })
    const reason = dialog.getByRole('textbox', { name: '转交说明（必填，所有记录共用）' })
    const confirm = dialog.getByRole('button', { name: `确认转交 ${ids.length} 条`, exact: true })
    await openTransfer()
    await expect(dialog).toBeVisible()
    await expect(dialog).not.toContainText('批量审核报价')
    await expect(dialog.getByRole('button', { name: /通过|退回/u })).toHaveCount(0)
    await expect(dialog).toContainText('右键验收报价 3')
    if (!buttonMode) await expect(dialog).toContainText('右键验收报价 11')
    await expect(confirm).toBeDisabled()
    await reason.fill('取消前填写的说明')
    await expect(confirm).toBeDisabled()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(checkbox(page, buttonMode ? 3 : 11)).toBeChecked()
    expect(actions).toEqual([])

    await openTransfer()
    await expect(reason).toHaveValue('')
    await receiver.click()
    await dialog.getByRole('option', { name: /测试报价员/u }).click()
    await expect(confirm).toBeDisabled()
    await reason.fill('请接手这批报价')
    await expect(confirm).toBeEnabled()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    if (!buttonMode) await page.screenshot({ path: testInfo.outputPath('quote-transfer-confirmation.png') })
    await confirm.click()
    await expect(page.getByRole('dialog', { name: '转交结果', exact: true })).toBeVisible()
    expect(reviewPreviews.map((selection) => [...selection].sort())).toEqual([[...ids].sort(), [...ids].sort()])
    expect(actions.map(({ id }) => id).sort()).toEqual([...ids].sort())
    for (const { body } of actions) expect(body).toEqual({ action: 'transfer', reason: '请接手这批报价', targetUnionId })
  })
}

for (const crossPageSelection of [false, true]) test('an unselected quote row scopes copy, export, and urgent submission to that quote ' + (crossPageSelection ? 'with another page selected' : 'without any selection'), async ({ page }, info) => {
  const { preflights, previews, actions, exports, customExports, copies, targetUnionId } = await mockQuoteMenu(page)
  await page.goto('/quotes')
  if (crossPageSelection) {
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await checkbox(page, 11).check()
    await page.getByRole('button', { name: '上一页', exact: true }).click()
  }

  await checkbox(page, 2).click({ button: 'right' })
  const rowMenu = page.getByRole('menu', { name: '单据操作' })
  await expect(rowMenu.getByRole('group', { name: '本单操作' })).toBeVisible()
  await expect(rowMenu.getByRole('menuitem', { name: /^打开列表操作/ })).toHaveCount(0)
  await expect(currentQuoteMenu(page).getByRole('menuitem')).toHaveText(['提交报价审核', '历史记录', '单据关系'])
  await expect(rowMenu.getByRole('menuitem', { name: '新建报价', exact: true })).toHaveCount(0)

  const copyMenu = await openWorkspaceOperationMenu(page, '复制', 'context')
  const copy = copyMenu.getByRole('menuitem', { name: '复制本单报价', exact: true })
  await expect(copy).toBeEnabled()
  if (crossPageSelection) await page.screenshot({ path: info.outputPath('quote-row-menu-copy.png') })
  await copy.click()
  const copyDialog = page.getByRole('dialog', { name: '请确认操作' })
  await expect(copyDialog).toContainText('确认复制本单报价吗？')
  await expect(copyDialog).toContainText('SKU：SKU-2')
  await expect(copyDialog).not.toContainText('SKU：SKU-11')
  await copyDialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(copies).toEqual([])
  await expect(rowTrigger(page, 2)).toBeFocused()
  await rowTrigger(page, 2).press('Shift+F10')
  await openWorkspaceOperationMenu(page, '复制', 'context')
  await copy.click()
  await copyDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect.poll(() => copies).toEqual(['row-quote-2'])
  await expect(copyDialog).toBeHidden()
  await expect(checkbox(page, 2)).not.toBeChecked()

  await rowTrigger(page, 2).press('Shift+F10')
  const exportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  const exportExcel = exportMenu.getByRole('menuitem', { name: '导出本单报价 Excel', exact: true })
  const [download] = await Promise.all([page.waitForEvent('download'), exportExcel.click()])
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile((await download.path())!)
  const sheet = workbook.getWorksheet('报价导出')!
  expect(sheet.rowCount).toBe(2)
  expect(sheet.getRow(2).values).toContain('SKU-2')
  expect(sheet.getCell('F2').value).toBe(records[1].item)
  expect(exports).toEqual([['row-quote-2']])
  await expect(rowTrigger(page, 2)).toBeFocused()

  await rowTrigger(page, 2).press('Shift+F10')
  await openWorkspaceOperationMenu(page, '导出', 'context')
  await exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true }).click()
  const customExportDialog = page.getByRole('dialog', { name: '自定义导出', exact: true })
  await expect(customExportDialog).toContainText('本次导出当前单据。')
  await Promise.all([page.waitForEvent('download'), customExportDialog.getByRole('button', { name: '导出本单', exact: true }).click()])
  expect(customExports).toEqual([['row-quote-2']])
  await customExportDialog.getByRole('button', { name: '取消', exact: true }).click()

  await rowTrigger(page, 2).press('Shift+F10')
  const submitMenu = await openWorkspaceOperationMenu(page, '提交', 'context')
  await submitMenu.getByRole('menuitem', { name: '加急提交本单报价审核', exact: true }).click()
  const urgentDialog = page.getByRole('dialog', { name: '确认加急提交' })
  await expect(urgentDialog).toContainText(records[1].item)
  await urgentDialog.getByRole('button', { name: '确认加急提交 1 条' }).click()
  await page.getByRole('dialog', { name: '加急提交结果', exact: true }).getByRole('button', { name: '完成' }).click()
  await rowTrigger(page, 3).press('Shift+F10')
  await openWorkspaceOperationMenu(page, '提交', 'context')
  await submitMenu.getByRole('menuitem', { name: '加急处理本单报价', exact: true }).click()
  expect(preflights).toEqual([{ action: 'quote.urgent_submit', ids: ['row-quote-2'] }])
  expect(previews).toEqual([['row-quote-2']])
  await expect.poll(() => actions).toEqual([
    { id: 'row-quote-2', body: { action: 'submit_review', targetUnionId, urgent: true } },
    { id: 'row-quote-3', body: { action: 'urgent' } },
  ])
  await expect(checkbox(page, 2)).not.toBeChecked()
  await expect(checkbox(page, 3)).not.toBeChecked()
  if (crossPageSelection) {
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(checkbox(page, 11)).toBeChecked()
  } else {
    await expect(page.locator('tbody input:checked')).toHaveCount(0)
  }
})

test('a selected row keeps all cross-page selections as the action target', async ({ page }) => {
  const { copies, exports, customExports } = await mockQuoteMenu(page)
  await page.goto('/quotes')
  await checkbox(page, 1).check()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await checkbox(page, 11).check()
  await rowTrigger(page, 11).press('Shift+F10')

  const batch = page.getByRole('group', { name: '批量操作', exact: true })
  await expect(batch).toContainText('已选择 2 条')
  await expect(batch).toContainText('本页 1 条 · 其他页 1 条')
  const exportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  const exportExcel = exportMenu.getByRole('menuitem', { name: '导出所选报价 Excel', exact: true })
  const [download] = await Promise.all([page.waitForEvent('download'), exportExcel.click()])
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile((await download.path())!)
  const sheet = workbook.getWorksheet('报价导出')!
  expect(sheet.rowCount).toBe(3)
  const exportedValues = sheet.getColumn('F').values.map(String)
  expect(exportedValues).toContain(records[0].item)
  expect(exportedValues).toContain(records[10].item)
  expect(exports).toEqual([['row-quote-1', 'row-quote-11']])

  await rowTrigger(page, 11).press('Shift+F10')
  await openWorkspaceOperationMenu(page, '导出', 'context')
  await exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true }).click()
  const customExportDialog = page.getByRole('dialog', { name: '自定义导出', exact: true })
  await expect(customExportDialog).toContainText('本次导出已勾选的 2 条记录。')
  await Promise.all([page.waitForEvent('download'), customExportDialog.getByRole('button', { name: '导出所选 2 条', exact: true }).click()])
  expect(customExports).toEqual([['row-quote-1', 'row-quote-11']])
  await customExportDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(checkbox(page, 11)).toBeChecked()

  await rowTrigger(page, 11).press('Shift+F10')
  const copyMenu = await openWorkspaceOperationMenu(page, '复制', 'context')
  await copyMenu.getByRole('menuitem', { name: '复制所选报价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '请确认操作' })
  await expect(dialog).toContainText('确认复制已选 2 条报价吗？')
  await expect(dialog).toContainText('其中 1 条在其他页。')
  await expect(dialog).toContainText('SKU：SKU-11')
  await dialog.getByRole('button', { name: '确定' }).click()
  await expect.poll(() => copies).toEqual(['row-quote-1', 'row-quote-11'])
})

test('Escape closes row categories and restores focus to the original row action trigger', async ({ page }) => {
  await mockQuoteMenu(page)
  await page.goto('/quotes')
  await rowTrigger(page, 2).press('Shift+F10')

  const rowMenu = page.getByRole('menu', { name: '单据操作' })
  const category = rowMenu.getByRole('menuitem', { name: '复制', exact: true })
  await expect(rowMenu.getByRole('group', { name: '当前单据' })).toContainText('SKU-2')
  await expect(category).toBeVisible()
  await category.press('ArrowRight')
  const copyMenu = page.getByRole('menu', { name: '复制', exact: true })
  const copy = copyMenu.getByRole('menuitem', { name: '复制本单报价', exact: true })
  await expect(copy).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(category).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(rowTrigger(page, 2)).toBeFocused()
})

test('row menu respects recognition, copy eligibility, and urgent quota', async ({ page }) => {
  await mockQuoteMenu(page, { remaining: 0 })
  await page.goto('/quotes')
  const current = currentQuoteMenu(page)
  await checkbox(page, 4).check()
  await rowTrigger(page, 4).click()
  await expect(current.getByRole('menuitem', { name: '提交报价审核', exact: true })).toHaveCount(0)
  const submit = await openWorkspaceOperationMenu(page, '提交', 'context')
  await expect(submit.getByRole('menuitem', { name: '提交所选报价审核', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await checkbox(page, 4).uncheck()
  await checkbox(page, 5).check()
  await rowTrigger(page, 5).click()
  await expect(current.getByRole('menuitem', { name: '提交报价审核', exact: true })).toBeEnabled()
  const copy = await openWorkspaceOperationMenu(page, '复制', 'context')
  await expect(copy.getByRole('menuitem', { name: '复制所选报价', exact: true })).toBeDisabled()
  await openWorkspaceOperationMenu(page, '提交', 'context')
  await expect(submit.getByRole('menuitem', { name: '加急提交所选报价审核', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await checkbox(page, 5).uncheck()
  await checkbox(page, 3).check()
  await rowTrigger(page, 3).click()
  await openWorkspaceOperationMenu(page, '提交', 'context')
  await expect(submit.getByRole('menuitem', { name: '加急处理所选报价', exact: true })).toBeDisabled()
})

test('read-only quote access does not grant row workflow or copy', async ({ page }) => {
  const { actions, copies, previews, exports } = await mockQuoteMenu(page, { role: 'workspace_reader' })
  await page.goto('/quotes')
  await rowTrigger(page, 1).click()
  const current = currentQuoteMenu(page)
  await expect(current.getByRole('menuitem')).toHaveText(['历史记录', '单据关系'])
  await page.keyboard.press('Escape')
  await rowTrigger(page, 3).click()
  await expect(current.getByRole('menuitem')).toHaveText(['历史记录', '单据关系'])
  const rowMenu = page.getByRole('menu', { name: '单据操作', exact: true })
  await expect(rowMenu.getByRole('menuitem', { name: '提交', exact: true })).toHaveCount(0)
  await expect(rowMenu.getByRole('menuitem', { name: '复制', exact: true })).toHaveCount(0)
  const exportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  await exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true }).click()
  const exportDialog = page.getByRole('dialog', { name: '自定义导出', exact: true })
  await expect(exportDialog.getByRole('button', { name: '导出本单', exact: true })).toBeEnabled()
  await expect(exportDialog).toContainText('本次导出当前单据。')
  await exportDialog.getByRole('button', { name: '取消', exact: true }).click()
  const detail = await clickOpensNewTab(page, page.getByRole('cell', { name: 'SKU-3', exact: true }))
  await expect(detail).toHaveURL(/\/quotes\/row-quote-3$/)
  expect([...actions, ...copies, ...previews, ...exports]).toEqual([])
})

test('right-click on an empty quote list opens list operations without a current document', async ({ page }) => {
  await mockQuoteMenu(page, { quotes: [] })
  await page.goto('/quotes')
  await page.getByText('当前没有符合条件的报价记录。', { exact: true }).click({ button: 'right' })

  const list = page.getByRole('menu', { name: '列表操作' })
  await expect(list.getByRole('group', { name: '当前单据' })).toHaveCount(0)
  await expect(list.getByRole('menuitem', { name: '提交', exact: true })).toBeFocused()
  await expect(list).toContainText('未勾选批量记录')
  const exportMenu = await openWorkspaceOperationMenu(page, '导出', 'context')
  await expect(exportMenu.getByRole('menuitem', { name: '导出所选报价 Excel', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '菜单', exact: true })).toBeFocused()
})
