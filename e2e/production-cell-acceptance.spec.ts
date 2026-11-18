import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'
import { openWorkspaceFilterSortPanel, openWorkspaceFieldFilter } from './workspace-condition-assertions'
test.setTimeout(60_000)

async function paste(page: Page, text: string) {
  await page.evaluate((value) => {
    const data = new DataTransfer(); data.setData('text/plain', value)
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, text)
}

test('table operation help explains selection, editing, manual saving and clipboard boundaries', async ({ page }) => {
  const f = await fixture(page)
  const help = page.getByRole('button', { name: '表格操作说明', exact: true })
  await expect(help).toBeVisible({ timeout: 1000 })
  await help.click()
  const panel = page.getByLabel('表格操作快捷说明')
  for (const text of ['Ctrl+D', '单击', 'F2', '保存', '只读', '活动格']) await expect(panel).toContainText(text)
  const bounds = await panel.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.screenshot({ path: test.info().outputPath('table-operation-help.png'), fullPage: true })
  await help.press('Escape')
  await expect(panel).not.toBeVisible()
  await expect(help).toBeFocused()
  expect(f.writes).toHaveLength(0)
})

test('native Excel HTML indentation never adds whitespace to matching quoted TSV text', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['productionRequirements'])
  await cell(page, 'productionRequirements').click({ position: { x: 3, y: 3 } })
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', '"第一行\n第二行"\r\n"含""引号""\t制表"\r\n')
    data.setData('text/html', '<html><head><meta name="ProgId" content="Excel.Sheet"></head><body><table><tr><td>第一行<br>\r\n    第二行</td></tr><tr><td>含&quot;引号&quot;\t制表</td></tr></table></body></html>')
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  expect(await cell(page, 'productionRequirements').textContent()).toBe('第一行\n第二行')
  expect(await cell(page, 'productionRequirements', 1).textContent()).toBe('含"引号"\t制表')
  expect(f.writes).toHaveLength(0)
})

test('native Excel grouped display numbers preview conversion but text-formatted numbers stay protected', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['expectedQuantity'])
  const pasteNumber = (textFormat = false) => page.evaluate((isText) => {
    const data = new DataTransfer()
    data.setData('text/plain', '1,234.50\r\n')
    const style = 'table{mso-displayed-decimal-separator:".";mso-displayed-thousand-separator:",";}.xl65{mso-number-format:' + (isText ? '"\\@"' : 'Standard') + ';}'
    data.setData('text/html', '<html><head><meta name="ProgId" content="Excel.Sheet"><style>' + style + '</style></head><body><table><tr><td class="xl65">1,234.50</td></tr></table></body></html>')
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, textFormat)
  await cell(page, 'expectedQuantity').click({ position: { x: 3, y: 3 } })
  await pasteNumber()
  await expect(page.getByLabel('剪贴板值规范化')).toContainText('源未提供未舍入原值')
  await page.getByRole('dialog').getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(cell(page, 'expectedQuantity')).toHaveText('1234.50')
  await page.keyboard.press('Control+z')
  await pasteNumber(true)
  await expect(cell(page, 'expectedQuantity')).toHaveText('100')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})

test('copy paste edit clear undo redo and explicit save retain text, enum and boolean values across reread', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements', 'expectedQuantity', 'urgency', 'needsCadConfirmation'])
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, '00123\t第一行要求\t正常交期\t0\t否\n123456789012345678\t第二行要求\t紧急\t12.5\t是')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('123456789012345678')
  await expect(cell(page, 'needsCadConfirmation', 1)).toContainText('是')
  const editor = await edit(page, 'productionRequirements')
  await editor.fill('修改后要求'); await editor.press('Control+Enter')
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await cell(page, 'productionRequirements', 1).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  const copied = await page.evaluate(() => {
    const data = new DataTransfer()
    document.activeElement!.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }))
    return data.getData('text/plain')
  })
  expect(copied).toBe('00123\t修改后要求\n123456789012345678\t第二行要求')
  await page.keyboard.press('Delete')
  await expect(cell(page, 'mabangOrder')).toHaveText('—')
  await page.keyboard.press('Control+z')
  await expect(cell(page, 'productionRequirements')).toContainText('修改后要求')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('123456789012345678')
  await page.keyboard.press('Control+Shift+z')
  await expect(cell(page, 'mabangOrder')).toHaveText('—')
  await page.keyboard.press('Control+z')
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await page.reload()
  await expect(cell(page, 'mabangOrder')).toHaveText('00123')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('123456789012345678')
  await expect(cell(page, 'expectedQuantity')).toHaveText('0')
  await expect(cell(page, 'urgency')).toContainText('正常交期')
  await expect(cell(page, 'needsCadConfirmation', 1)).toContainText('是')
})

test('partial save retry never repeats successful fields and keeps the rejected cell editable', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements'])
  let reject = true
  const attempts: Array<Record<string, unknown>> = []
  await page.route('**/api/production-workspace/' + f.records[0].id, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const body = route.request().postDataJSON() as Record<string, unknown>; attempts.push(body)
    if (reject && 'productionRequirements' in body) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    return route.fallback()
  })
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, 'KEEP-SUCCESS\tKEEP-FAILED')
  await saveChanges(page)
  await expect(page.getByRole('alert').filter({ hasText: '业务生产要求' })).toContainText('重试保存')
  await expect(cell(page, 'productionRequirements')).toContainText('KEEP-FAILED')
  reject = false
  await page.getByRole('alert').filter({ hasText: '业务生产要求' }).getByRole('button', { name: '重试保存' }).click()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(attempts.filter((body) => 'mabangOrder' in body)).toHaveLength(1)
  expect(attempts.filter((body) => 'productionRequirements' in body)).toHaveLength(2)
  await page.reload()
  await expect(cell(page, 'mabangOrder')).toHaveText('KEEP-SUCCESS')
  await expect(cell(page, 'productionRequirements')).toContainText('KEEP-FAILED')
})

test('readonly dates and closed rows reject paste and clear without business writes', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'createdAt', 'recordId'])
  f.records[0].complete = true
  Object.assign(f.records[0], { feishuRecordId: 'rec_round4_readonly' })
  await page.reload()
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, 'forbidden')
  await expect(cell(page, 'mabangOrder')).toHaveText(f.records[0].mabangOrder)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await cell(page, 'createdAt', 1).click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Delete')
  await expect(cell(page, 'createdAt', 1)).not.toHaveText('—')
  await expect(cell(page, 'createdAt', 1)).toHaveAttribute('data-production-readonly', 'true')
  expect(f.writes).toHaveLength(0)
})

async function pagedFixture(page: Page) {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements'])
  while (f.records.length < 42) f.records.push({ ...f.records[0]!, id: '8dbd52ce-798c-4a92-9cf8-' + String(f.records.length).padStart(12, '0') })
  f.records.forEach((record, index) => Object.assign(record, { mabangOrder: 'M' + String(index + 1).padStart(3, '0'), productionRequirements: 'SOURCE-' + (index + 1), status: '待指派跟单员', salesperson: f.records[0]!.salesperson }))
  await page.route('**/api/production-workspace**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname !== '/api/production-workspace' || route.request().method() !== 'GET') return route.fallback()
    const current = Number(url.searchParams.get('page') || 1); const size = Number(url.searchParams.get('pageSize') || 20)
    const rows = [...f.records]
    if (url.searchParams.get('sortDirection') === 'desc') rows.reverse()
    const filtered = url.searchParams.get('columnFilters')?.includes('M040') ? rows.filter((record) => record.mabangOrder === 'M040') : rows
    return route.fulfill({ json: { view: 'all', page: current, pageSize: size, total: filtered.length, summary: { all: filtered.length }, permissions: { editSalesFields: true, actions: ['confirm_order'] }, records: filtered.slice((current - 1) * size, current * size) } })
  })
  await page.reload()
  await expect(cell(page, 'mabangOrder')).toHaveText('M001')
  return f
}

test('sorted and filtered current records receive paste in visible columns without touching hidden rows', async ({ page }) => {
  const f = await pagedFixture(page)
  let panel = await openWorkspaceFilterSortPanel(page)
  await panel.getByLabel('排序字段').selectOption({ label: '马帮单号' })
  await panel.getByRole('button', { name: '降序', exact: true }).click()
  await panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect(cell(page, 'mabangOrder')).toHaveText('M042')
  const opened = await openWorkspaceFieldFilter(page, '马帮单号')
  await opened.row.getByRole('textbox', { name: '包含文本', exact: true }).fill('M040')
  await opened.row.getByRole('button', { name: '应用', exact: true }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(1)
  await expect(cell(page, 'mabangOrder')).toHaveText('M040')
  await expect(page.locator('[data-production-field="urgency"]')).toHaveCount(0)
  await cell(page, 'productionRequirements').click({ position: { x: 3, y: 3 } })
  await paste(page, 'IN-VIEW\nOUT-OF-PAGE')
  await expect(page.getByRole('dialog')).toContainText('超出当前页')
  await page.getByRole('dialog').getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await saveChanges(page)
  expect(f.writes).toHaveLength(1)
  expect(f.writes[0]!.url).toContain(f.records[39]!.id)
  expect(f.records[39]!.productionRequirements).toBe('IN-VIEW')
  expect(f.records[40]!.productionRequirements).toBe('SOURCE-41')
})

test('Ctrl D on the first row of a later page never borrows a row from the previous page', async ({ page }) => {
  const f = await pagedFixture(page)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(cell(page, 'mabangOrder')).not.toHaveText('M001')
  const original = await cell(page, 'productionRequirements').textContent()
  await cell(page, 'productionRequirements').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+d')
  await expect(cell(page, 'productionRequirements')).toHaveText(original!)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})
