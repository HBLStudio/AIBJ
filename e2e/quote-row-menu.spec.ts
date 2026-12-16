import { expect, test, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'
import { createQuoteExportWorkbook, QUOTE_EXPORT_XLSX_TYPE } from '../api/src/quote-export-workbook'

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
}))

async function mockQuoteMenu(page: Page, { remaining = 3, role = 'sales' } = {}) {
  const previews: string[][] = []
  const actions: Array<{ id: string; body: unknown }> = []
  const exports: string[][] = []
  const copies: string[] = []
  const targetUnionId = 'row-menu-quoter'
  await page.addInitScript(() => {
    localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' }))
    window.EventSource = class extends EventTarget {
      constructor() {
        super()
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    } as unknown as typeof EventSource
  })
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'row-menu-sales', name: '测试人员', roles: [{ code: role, name: role === 'sales' ? '业务员' : '仅阅读' }],
    workspaceScopes: { read: role === 'workspace_reader' ? ['quotation'] : [], edit: [] },
  } } }))
  await page.route('**/api/quotes?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const start = (Number(query.get('page') || 1) - 1) * 10
    return route.fulfill({ json: {
      quotes: records.slice(start, start + 10).map((record) => role === 'sales' ? record : { ...record, canCopy: false }),
      total: records.length,
      summary: { all: records.length, businessConfirmation: 9, quoteReview: 1, approved: 0, returned: 1 },
    } })
  })
  await page.route('**/api/quote-urgent-quota', (route) => route.fulfill({ json: { limit: 3, used: 3 - remaining, remaining } }))
  await page.route('**/api/quote-assignees', (route) => route.fulfill({ json: { users: [{ unionId: targetUnionId, name: '测试报价员' }] } }))
  await page.route('**/api/quotes/batch-submit-review/preview', (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    previews.push(recordIds)
    return route.fulfill({ json: {
      eligible: records.filter((record) => recordIds.includes(record.feishuRecordId)).map((record) => ({ ...record, recordId: record.feishuRecordId, targetUnionId })),
    } })
  })
  await page.route('**/api/quotes/*/actions', (route) => {
    actions.push({ id: new URL(route.request().url()).pathname.split('/').at(-2)!, body: route.request().postDataJSON() })
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/quotes/*/copy', (route) => {
    copies.push(new URL(route.request().url()).pathname.split('/').at(-2)!)
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/quotes/export', async (route) => {
    const { recordIds } = route.request().postDataJSON() as { recordIds: string[] }
    exports.push(recordIds)
    const rows = recordIds.map((id) => records.find((record) => record.feishuRecordId === id)!).map((record) => ({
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
  return { actions, exports, copies, previews, targetUnionId }
}

const checkbox = (page: Page, index: number) => page.getByRole('checkbox', { name: `选择报价 row-quote-${index}`, exact: true })
const rowTrigger = (page: Page, index: number) => page.getByRole('button', { name: `单据操作 row-quote-${index}`, exact: true })
const currentQuoteMenu = (page: Page) => page.getByRole('menu', { name: '单据操作' }).getByRole('group', { name: '当前单据' })

test('unchecked quotes support submit, urgent submit, and urgent for the current row', async ({ page }) => {
  const { previews, actions, targetUnionId } = await mockQuoteMenu(page)
  await page.goto('/quotes')

  await checkbox(page, 1).click({ button: 'right' })
  const current = currentQuoteMenu(page)
  const list = page.getByRole('group', { name: '列表操作' })
  await expect(list.locator('[data-workspace-selection-summary]')).toContainText('未勾选批量记录')
  const [summaryBox, createBox, exportBox] = await Promise.all([
    list.locator('[data-workspace-selection-summary]').boundingBox(),
    list.getByRole('menuitem', { name: '新建报价', exact: true }).boundingBox(),
    list.getByRole('menuitem', { name: '导出Excel', exact: true }).boundingBox(),
  ])
  expect(summaryBox!.y).toBeLessThan(createBox!.y)
  expect(createBox!.y).toBeLessThan(exportBox!.y)
  const submit = current.getByRole('menuitem', { name: '提交审核', exact: true })
  await expect(submit).toBeFocused()
  await expect(current.getByRole('menuitem', { name: '加急', exact: true })).toHaveCount(0)
  await expect(list.getByRole('menuitem', { name: '提交审核', exact: true })).toBeDisabled()
  await submit.press('Enter')
  const submitDialog = page.getByRole('dialog', { name: '确认提交审核' })
  await expect(submitDialog).toContainText(records[0].item)
  await submitDialog.getByRole('button', { name: '确认提交 1 条' }).click()
  await page.getByRole('dialog', { name: '提交结果', exact: true }).getByRole('button', { name: '完成' }).click()

  await rowTrigger(page, 2).press('Shift+F10')
  await current.getByRole('menuitem', { name: '加急提交', exact: true }).click()
  const urgentDialog = page.getByRole('dialog', { name: '确认加急提交' })
  await expect(urgentDialog).toContainText(records[1].item)
  await urgentDialog.getByRole('button', { name: '确认加急提交 1 条' }).click()
  await page.getByRole('dialog', { name: '加急提交结果' }).getByRole('button', { name: '完成' }).click()

  await rowTrigger(page, 3).click()
  await expect(current.getByRole('menuitem', { name: '提交审核', exact: true })).toHaveCount(0)
  await current.getByRole('menuitem', { name: '加急', exact: true }).click()
  await expect.poll(() => actions).toEqual([
    { id: 'row-quote-1', body: { action: 'submit_review', targetUnionId } },
    { id: 'row-quote-2', body: { action: 'submit_review', targetUnionId, urgent: true } },
    { id: 'row-quote-3', body: { action: 'urgent' } },
  ])
  expect(previews).toEqual([['row-quote-1'], ['row-quote-2']])
  await expect(page.locator('tbody input:checked')).toHaveCount(0)
})

test('copy and Excel download target the current row while batch export keeps cross-page selection', async ({ page }, info) => {
  const { copies, exports } = await mockQuoteMenu(page)
  await page.goto('/quotes')
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await checkbox(page, 11).check()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await checkbox(page, 1).check()

  await page.getByRole('button', { name: '菜单', exact: true }).click()
  const list = page.getByRole('group', { name: '列表操作' })
  const summary = list.locator('[data-workspace-selection-summary]')
  await expect(summary).toContainText('已选择 2 条（含其他页）')
  const clearSelection = summary.getByRole('menuitem', { name: '取消选择', exact: true })
  await expect(clearSelection).toBeVisible()
  const [summaryBox, summaryTextBox, clearBox, createBox, exportBox] = await Promise.all([
    summary.boundingBox(),
    summary.locator('.workspace-menu-selection-text').boundingBox(),
    clearSelection.boundingBox(),
    list.getByRole('menuitem', { name: '新建报价', exact: true }).boundingBox(),
    list.getByRole('menuitem', { name: '批量导出 Excel', exact: true }).boundingBox(),
  ])
  expect(Math.abs(summaryTextBox!.y - clearBox!.y)).toBeLessThanOrEqual(4)
  expect(clearBox!.x).toBeGreaterThan(summaryTextBox!.x + summaryTextBox!.width - 1)
  expect(summaryBox!.height).toBeLessThanOrEqual(36)
  expect(createBox!.y).toBeLessThan(summaryBox!.y)
  expect(summaryBox!.y).toBeLessThan(exportBox!.y)
  await page.screenshot({ path: info.outputPath('quote-row-menu-selected.png') })
  await page.keyboard.press('Escape')
  await checkbox(page, 2).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '批量导出 Excel' })).toHaveCount(0)
  await currentQuoteMenu(page).getByRole('menuitem', { name: '复制本单' }).click()
  const dialog = page.getByRole('dialog', { name: '请确认操作' })
  await expect(dialog).toContainText('确认复制这条报价吗？')
  await expect(dialog).toContainText('SKU：SKU-2')
  await expect(dialog).not.toContainText('SKU：SKU-1')
  expect(copies).toEqual([])
  await dialog.getByRole('button', { name: '确定' }).click()
  await expect(dialog).toBeHidden()
  expect(copies).toEqual(['row-quote-2'])

  await rowTrigger(page, 2).click()
  const [single] = await Promise.all([page.waitForEvent('download'), currentQuoteMenu(page).getByRole('menuitem', { name: '导出本单 Excel' }).click()])
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile((await single.path())!)
  const sheet = workbook.getWorksheet('报价导出')!
  expect(sheet.rowCount).toBe(2)
  expect(sheet.getRow(2).values).toContain('SKU-2')
  expect(sheet.getCell('F2').value).toBe(records[1].item)

  await rowTrigger(page, 1).click()
  const batch = page.getByRole('group', { name: '批量操作', exact: true })
  await expect(batch.locator('[data-workspace-selection-summary]')).toContainText('已选择 2 条（含其他页）')
  await Promise.all([page.waitForEvent('download'), batch.getByRole('menuitem', { name: '批量导出 Excel', exact: true }).click()])
  expect(exports).toEqual([['row-quote-2'], ['row-quote-11', 'row-quote-1']])
  await expect(checkbox(page, 1)).toBeChecked()
  await expect(checkbox(page, 2)).not.toBeChecked()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(checkbox(page, 11)).toBeChecked()
  await checkbox(page, 11).click({ button: 'right' })
  await batch.locator('[data-workspace-selection-summary]').getByRole('menuitem', { name: '取消选择', exact: true }).click()
  await expect(checkbox(page, 11)).not.toBeChecked()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(checkbox(page, 1)).not.toBeChecked()
})

test('row menu respects recognition, copy eligibility, and urgent quota', async ({ page }) => {
  await mockQuoteMenu(page, { remaining: 0 })
  await page.goto('/quotes')
  const current = currentQuoteMenu(page)
  await rowTrigger(page, 4).click()
  await expect(current.getByRole('menuitem', { name: '提交审核', exact: true })).toHaveCount(0)
  await expect(current.getByRole('menuitem', { name: '导出本单 Excel' })).toBeDisabled()
  await rowTrigger(page, 5).click()
  await expect(current.getByRole('menuitem', { name: '复制本单' })).toHaveCount(0)
  await expect(current.getByRole('menuitem', { name: '提交审核', exact: true })).toBeEnabled()
  await expect(current.getByRole('menuitem', { name: '加急提交', exact: true })).toBeDisabled()
  await rowTrigger(page, 3).click()
  await expect(current.getByRole('menuitem', { name: '加急', exact: true })).toBeDisabled()
})

test('read-only quote access does not grant row workflow or copy', async ({ page }) => {
  const { actions, copies, previews } = await mockQuoteMenu(page, { role: 'workspace_reader' })
  await page.goto('/quotes')
  await rowTrigger(page, 1).click()
  const current = currentQuoteMenu(page)
  await expect(current.getByRole('menuitem', { name: '查看详情' })).toBeEnabled()
  await expect(current.getByRole('menuitem', { name: /^(提交审核|加急提交|加急|复制本单)$/ })).toHaveCount(0)
  await rowTrigger(page, 3).click()
  await expect(current.getByRole('menuitem', { name: /^(提交审核|加急提交|加急|复制本单)$/ })).toHaveCount(0)
  expect([...actions, ...copies, ...previews]).toEqual([])
})
