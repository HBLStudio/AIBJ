import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

async function paste(page: Page, text: string, html = '', file = false) {
  await page.evaluate(({ text, html, file }) => {
    const data = new DataTransfer()
    if (text !== '__HTML_ONLY__') data.setData('text/plain', text)
    if (html) data.setData('text/html', html)
    if (file) data.items.add(new File(['image'], 'clipboard.png', { type: 'image/png' }))
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { text, html, file })
}

test('one long text value fills twenty selected cells, one undo restores them and saving is explicit', async ({ page }) => {
  const fields = ['mabangOrder', 'businessSku', 'productionRequirements', 'quoteDetails', 'remark']
  const f = await fixture(page, 'sales', false, false, fields)
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await cell(page, 'remark', 3).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await expect(page.locator('[data-production-range-selected=true]')).toHaveCount(20)
  await paste(page, '00123456789012345678')
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  await expect(page.getByRole('region', { name: '业务数据保存' })).toContainText('20 个字段')
  for (const row of [0, 1, 3]) for (const field of fields) await expect(cell(page, field, row)).toContainText('00123456789012345678')
  expect(f.writes).toHaveLength(0)
  await page.keyboard.press('Control+z')
  await expect(cell(page, 'mabangOrder')).toHaveText(f.records[0].mabangOrder)
  await expect(cell(page, 'productionRequirements', 3)).toContainText(f.records[3].productionRequirements)
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeDisabled()
  await page.keyboard.press('Control+Shift+z')
  await saveChanges(page)
  expect(f.writes).toHaveLength(20)
})

test('Ctrl D fills from top row drafts across columns and undoes only that fill operation', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'expectedQuantity'])
  const text = await edit(page, 'mabangOrder'); await text.fill('DRAFT-TOP'); await text.press('Tab')
  const number = cell(page, 'expectedQuantity').locator('input'); await number.fill('0'); await number.press('Escape')
  const retry = await edit(page, 'expectedQuantity'); await retry.fill('0'); await retry.evaluate((node) => node.blur())
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await cell(page, 'expectedQuantity', 3).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await page.keyboard.press('Control+d')
  for (const row of [1, 2, 3]) { await expect(cell(page, 'mabangOrder', row)).toHaveText('DRAFT-TOP'); await expect(cell(page, 'expectedQuantity', row)).toHaveText('0') }
  await page.keyboard.press('Control+z')
  await expect(cell(page, 'mabangOrder')).toHaveText('DRAFT-TOP')
  await expect(cell(page, 'expectedQuantity')).toHaveText('0')
  await expect(cell(page, 'mabangOrder', 3)).toHaveText(f.records[3].mabangOrder)
  await expect(cell(page, 'expectedQuantity', 3)).toHaveText('100')
  expect(f.writes).toHaveLength(0)
})

test('one selected cell uses the row above for Ctrl D and the first page row never reads outside the page', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['expectedQuantity'])
  f.records[0].expectedQuantity = '0'; await page.reload()
  await cell(page, 'expectedQuantity', 1).click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+d')
  await expect(cell(page, 'expectedQuantity', 1)).toHaveText('0')
  await cell(page, 'expectedQuantity').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+d')
  await expect(page.getByText(/当前页首行上方没有数据/)).toBeVisible()
  expect(f.writes).toHaveLength(0)
})

test('mismatched rectangles preview the source-sized expansion from the active cell and cancellation preserves all data', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements', 'remark'])
  await cell(page, 'remark', 2).click({ position: { x: 3, y: 3 } })
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await paste(page, 'A\tB\nC\tD')
  const preview = page.getByRole('dialog', { name: '确认粘贴范围' })
  await expect(preview).toContainText('从活动格')
  await expect(preview.getByLabel('将写入的单元格')).toContainText('马帮单号')
  await expect(cell(page, 'mabangOrder')).toHaveText(f.records[0].mabangOrder)
  await preview.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))))
  await page.screenshot({ path: test.info().outputPath('mismatch-preview.png') })
  await preview.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.locator('[data-production-range-selected=true]')).toHaveCount(9)
  await expect(cell(page, 'mabangOrder').locator('[data-production-input-sink]')).toBeFocused()
  await expect(cell(page, 'mabangOrder')).toHaveAttribute('data-production-active-cell', 'true')
  await paste(page, 'A\tB\nC\tD')
  await page.getByRole('dialog').getByRole('button', { name: '粘贴可写单元格（4）', exact: true }).click()
  await expect(cell(page, 'mabangOrder')).toHaveText('A')
  await expect(cell(page, 'productionRequirements', 1)).toHaveText('D')
  await expect(cell(page, 'remark')).toHaveText('—')
  expect(f.writes).toHaveLength(0)
})

test('HTML-only Excel values retain text identifiers, line breaks and numeric raw values behind display formatting', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements', 'expectedQuantity'])
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  const html = '<table><tr><td>00123</td><td>中文🔧<br>第二行</td><td x:num="1234.5">1,234.50</td></tr><tr><td>123456789012345678</td><td></td><td x:num="0">0.00</td></tr></table>'
  await paste(page, '__HTML_ONLY__', html)
  await expect(page.getByLabel('剪贴板值规范化')).toContainText('1,234.50')
  await page.getByRole('dialog').getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(cell(page, 'mabangOrder')).toHaveText('00123')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('123456789012345678')
  await expect(cell(page, 'productionRequirements')).toContainText('中文🔧')
  await cell(page, 'productionRequirements').dblclick({ position: { x: 3, y: 3 } })
  await expect(cell(page, 'productionRequirements').locator('textarea')).toHaveValue('中文🔧\n第二行')
  await cell(page, 'productionRequirements').locator('textarea').press('Escape')
  await expect(cell(page, 'productionRequirements', 1)).toHaveText('—')
  await expect(cell(page, 'expectedQuantity')).toHaveText('1234.5')
  await expect(cell(page, 'expectedQuantity', 1)).toHaveText('0')
  expect(f.writes).toHaveLength(0)
})

test('text matrix ignores an accompanying standalone bitmap preview', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'remark'])
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, '100\n测试\n....', '', true)
  await expect(cell(page, 'mabangOrder')).toHaveText('100')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('测试')
  await expect(cell(page, 'mabangOrder', 2)).toHaveText('....')
  await cell(page, 'remark').click({ position: { x: 3, y: 3 } })
  await paste(page, '100\n测试\n....', '<table><tr><td>100</td></tr><tr><td>测试</td></tr><tr><td>....</td></tr></table>', true)
  await expect(cell(page, 'remark')).toHaveText('100')
  await expect(cell(page, 'remark', 1)).toHaveText('测试')
  await expect(cell(page, 'remark', 2)).toHaveText('....')
  await expect(page.getByLabel('粘贴处理结果', { exact: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('text matrix keeps its values when WPS embeds a preview image in a text cell', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, '100\n测试\n....', '<table><tr><td>100<img src="data:image/png;base64,AQID"></td></tr><tr><td>测试</td></tr><tr><td>....</td></tr></table>')
  await expect(cell(page, 'mabangOrder')).toHaveText('100')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('测试')
  await expect(cell(page, 'mabangOrder', 2)).toHaveText('....')
  await expect(page.getByLabel('粘贴处理结果', { exact: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('text matrix ignores WPS original-image references embedded beside text', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, '100\n测试\n....', '<table><tr><td>100<img src="file:///C:/Temp/ksohtml/clip_cell_image1.png"></td></tr><tr><td>测试</td></tr><tr><td>....</td></tr></table>')
  await expect(cell(page, 'mabangOrder')).toHaveText('100')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('测试')
  await expect(cell(page, 'mabangOrder', 2)).toHaveText('....')
  await expect(page.getByRole('dialog', { name: '图片助手' })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('editing pastes tabs and newlines at the caret without changing adjacent rows', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements'])
  const area = await edit(page, 'productionRequirements'); await area.fill('123456')
  await area.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 4))
  await paste(page, '中文\tA\nB')
  await expect(area).toHaveValue('12中文\tA\nB56')
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  await expect(page.getByRole('region', { name: '业务数据保存' })).toContainText('1 个字段')
  await area.press('Escape')
  const input = await edit(page, 'mabangOrder'); await input.fill('keep')
  await paste(page, 'first\nsecond')
  await expect(input).toHaveValue('keepfirst\nsecond')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText(f.records[1].mabangOrder)
  await input.press('Escape')
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await paste(page, 'first\nsecond')
  await expect(cell(page, 'mabangOrder')).toHaveText('first')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('second')
  expect(f.writes).toHaveLength(0)
})

test('HTML-only matrix pasted while editing stays literal in one textarea', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['productionRequirements'])
  const area = await edit(page, 'productionRequirements')
  await area.fill('keep')
  await area.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 2))
  await paste(page, '__HTML_ONLY__', '<table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>')
  await expect(area).toHaveValue('keA\tB\nC\tDep')
  await expect(cell(page, 'productionRequirements', 1)).toContainText(f.records[1].productionRequirements)
  expect(f.writes).toHaveLength(0)
})

test('HTML merged cells keep blank positions, formula results remain text and embedded images never become clears', async ({ page }) => {
  await fixture(page)
  const result = await page.evaluate(async () => {
    const path = '/src/productionClipboardData.ts'
    const { parseProductionClipboardData } = await import(path)
    return parseProductionClipboardData('', '<table><tr><td rowspan="2">00123</td><td>A<br>B</td><td x:f="=1+2">3</td></tr><tr><td colspan="2"><img src="data:image/png;base64,"></td></tr></table>')
  })
  expect(result.cells).toEqual([['00123', 'A\nB', '3'], ['', '', '']])
  expect(result.unsupported).toEqual([{ row: 1, column: 1, reason: '图片或嵌入对象需在附件格单独粘贴/上传，未转换为空值' }])
})

test('mixed image and text HTML yields to the grid instead of uploading every file into the hovered attachment cell', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['image', 'mabangOrder'])
  await cell(page, 'image').click({ position: { x: 3, y: 3 } })
  await paste(page, '\tTEXT-ONLY', '<table><tr><td><img src="data:image/png;base64,"></td><td>TEXT-ONLY</td></tr></table>', true)
  const preview = page.getByRole('dialog', { name: '确认部分粘贴' })
  await expect(preview).toContainText('内嵌图片内容为空')
  await preview.getByRole('button', { name: '粘贴可写单元格（1）', exact: true }).click()
  await expect(cell(page, 'mabangOrder')).toHaveText('TEXT-ONLY')
  await expect(cell(page, 'image')).not.toContainText('clipboard.png')
  expect(f.writes).toHaveLength(0)
})

test('Ctrl D previews protected rows at their original positions and never bypasses ownership', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await cell(page, 'mabangOrder', 5).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await page.keyboard.press('Control+d')
  const preview = page.getByRole('dialog', { name: '确认部分填充' })
  await expect(preview).toContainText('跳过 1 个')
  await preview.getByRole('button', { name: '填充可写单元格（4）', exact: true }).click()
  await expect(cell(page, 'mabangOrder', 3)).toHaveText(f.records[0].mabangOrder)
  await expect(cell(page, 'mabangOrder', 4)).toHaveText(f.records[4].mabangOrder)
  await expect(cell(page, 'mabangOrder', 5)).toHaveText(f.records[0].mabangOrder)
  expect(f.writes).toHaveLength(0)
})

test('browser clipboard round trip retains text formatting hints and leading zeroes', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  f.records[0].mabangOrder = '00123456789012345678'; await page.reload()
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+c')
  await expect.poll(() => page.evaluate(async () => {
    try {
      const item = (await navigator.clipboard.read())[0]
      return item?.types.includes('text/html') ? await (await item.getType('text/html')).text() : ''
    } catch (error) {
      if (error instanceof DOMException && error.name === 'InvalidStateError') return ''
      throw error
    }
  })).toContain('data-aibj-type="text"')
  await cell(page, 'mabangOrder', 1).click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('00123456789012345678')
  expect(f.writes).toHaveLength(0)
})
