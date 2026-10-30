import { expect, test, type Page } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'
import { nativeClipboard, nativeEvidence, type NativeClient } from './native-clipboard-driver'

test.describe.configure({ mode: 'default' })
test.use({ headless: false, permissions: ['clipboard-read', 'clipboard-write'] })
test.skip(process.env.NATIVE_CLIPBOARD_TEST !== '1', 'Opt in only with isolated native Excel/WPS test workbooks running.')

async function nativePaste(page: Page, client: NativeClient, range: string, field: string) {
  await page.bringToFront()
  await cell(page, field).click({ position: { x: 3, y: 3 } })
  for (let attempt = 0; attempt < 3; attempt++) {
  const copied = await nativeClipboard(client, 'copy', range)
  await nativeEvidence(client, 'source-' + range.replace(':', '-') + '-' + attempt, copied)
  if (!copied.clipboard?.plain && attempt < 2) continue
  expect(copied.clipboard?.plain, client + ' native source clipboard must contain the copied cells').not.toBe('')
  await page.evaluate(() => Reflect.deleteProperty(window, 'nativePasteEvidence'))
  await page.evaluate(() => document.addEventListener('paste', (event) => {
    const data = event.clipboardData!
    Object.assign(window, { nativePasteEvidence: { types: [...data.types], text: data.getData('text/plain'), html: data.getData('text/html') } })
  }, { once: true, capture: true }))
  await page.keyboard.press('Control+v')
  await expect.poll(() => page.evaluate(() => 'nativePasteEvidence' in window)).toBe(true)
  const received = await page.evaluate(() => Reflect.get(window, 'nativePasteEvidence') as { text: string })
  await nativeEvidence(client, 'incoming-' + range.replace(':', '-'), received)
  if (!received.text && attempt < 2) continue
  expect(received.text.replace(/\r\n/g, '\n')).toBe(copied.clipboard!.plain.replace(/\r\n/g, '\n'))
  return
  }
}

for (const client of ['microsoft', 'wps'] as const) {
  test(client + ' native formatted numbers and formula results enter numeric cells', async ({ page }) => {
    const f = await fixture(page, 'sales', false, false, ['expectedQuantity'])
    await nativePaste(page, client, 'C1:C3', 'expectedQuantity')
    const preview = page.getByRole('dialog').filter({ hasText: '确认' })
    await expect(preview).toBeVisible()
    await expect(preview).toContainText('1,234.50')
    await preview.getByRole('button', { name: /粘贴可写单元格/ }).click()
    for (const [index, value] of [1234.5, 0, 3].entries()) {
      await expect(cell(page, 'expectedQuantity', index)).not.toContainText(',')
      expect(Number(await cell(page, 'expectedQuantity', index).textContent())).toBe(value)
    }
    expect(f.writes).toHaveLength(0)
  })

  test(client + ' native text preserves identifiers, multiline quotes and tabs', async ({ page }) => {
    const f = await fixture(page, 'sales', false, false, ['mabangOrder', 'productionRequirements'])
    await nativePaste(page, client, 'A1:A2', 'mabangOrder')
    await expect(cell(page, 'mabangOrder')).toHaveText('00123')
    await expect(cell(page, 'mabangOrder', 1)).toHaveText('123456789012345678')
    await page.evaluate(() => Reflect.deleteProperty(window, 'nativePasteEvidence'))
    await nativePaste(page, client, 'A3:A4', 'productionRequirements')
    expect(await cell(page, 'productionRequirements').textContent()).toBe('第一行\n第二行')
    expect(await cell(page, 'productionRequirements', 1).textContent()).toBe('含"引号"\t制表')
    expect(f.writes).toHaveLength(0)
  })

  test(client + ' native paste back preserves types and newlines and reports the native in-cell Tab limitation', async ({ page }) => {
    const f = await fixture(page, 'sales', false, false, ['productionRequirements', 'expectedQuantity', 'remark'])
    Object.assign(f.records[0], { productionRequirements: '00123', expectedQuantity: '0', remark: '第一行\n含"引号"\t制表' })
    Object.assign(f.records[1], { productionRequirements: '123456789012345678', expectedQuantity: '1234.5', remark: '=1+2' })
    await page.reload()
    await nativeClipboard(client, 'preparePaste')
    await page.bringToFront()
    await cell(page, 'productionRequirements').click({ position: { x: 3, y: 3 } })
    await cell(page, 'remark', 1).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
    let result: Awaited<ReturnType<typeof nativeClipboard>> | undefined
    for (let attempt = 0; attempt < 3; attempt++) {
    await page.keyboard.press('Control+c')
    await expect(page.locator('[data-operation-toast]').filter({ hasText: '已复制' })).toContainText('格内 Tab 转为空格')
    await expect.poll(async () => {
      try { return await page.evaluate(async () => {
        for (const item of await navigator.clipboard.read()) if (item.types.includes('text/html') && (await (await item.getType('text/html')).text()).includes('data-aibj-type')) return true
        return false
      }) }
      catch (error) { if (error instanceof Error && error.message.includes('InvalidStateError')) return false; throw error }
    }).toBe(true)
    try { result = await nativeClipboard(client, 'paste', 'G1:I2'); break }
    catch (error) { if (attempt === 2 || !(error instanceof Error) || !error.message.includes('Rich clipboard replaced')) throw error }
    }
    await nativeEvidence(client, 'outgoing-roundtrip', result)
    const values = result!.data!
    expect(values.map((row) => row.map((item) => item.value))).toEqual([
      ['00123', 0, '第一行\n含"引号" 制表'],
      ['123456789012345678', 1234.5, '=1+2'],
    ])
    expect(values[1]![2]!.hasFormula).toBe(false)
    expect(f.writes).toHaveLength(0)
  })

  test(client + ' native blank, emoji, dates and negative-number rejection keep field rules', async ({ page }) => {
    const f = await fixture(page, 'sales', false, false, ['productionRequirements', 'expectedQuantity', 'remark'])
    Object.assign(f.records[1]!, { remark: 'CLEAR-THIS' })
    await page.reload()
    await nativePaste(page, client, 'A5:A8', 'remark')
    for (const [index, value] of ['中文🔧', '—', '=1+2', '2026/10/30'].entries()) await expect(cell(page, 'remark', index)).toHaveText(value)
    await page.evaluate(() => Reflect.deleteProperty(window, 'nativePasteEvidence'))
    await nativePaste(page, client, 'C5', 'productionRequirements')
    await expect(cell(page, 'productionRequirements')).toHaveText('2026/10/30')
    await page.evaluate(() => Reflect.deleteProperty(window, 'nativePasteEvidence'))
    await nativePaste(page, client, 'C4', 'expectedQuantity')
    await expect(cell(page, 'expectedQuantity')).toHaveText('100')
    await expect(page.locator('[data-operation-toast]')).toContainText('不小于 0')
    expect(f.writes).toHaveLength(0)
  })
}
