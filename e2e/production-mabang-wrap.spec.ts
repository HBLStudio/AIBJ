import { expect, test, type Locator } from '@playwright/test'
import { cell, collapseComments, edit, fixture, saveChanges } from './production-table-fixture'

const orderNumber = 'RS2AMY2026103012345678901234567890123456'

async function expectWrapped(target: Locator, value: string) {
  const text = target.getByText(value, { exact: true })
  await expect(text).toBeVisible()
  await expect(text).toHaveCSS('white-space', 'pre-wrap')
  const bounds = await text.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const lines = [...range.getClientRects()]
    const box = element.getBoundingClientRect()
    return { lines: new Set(lines.map((line) => Math.round(line.top))).size, fits: lines.every((line) => line.left >= box.left - 1 && line.right <= box.right + 1), ellipsis: getComputedStyle(element).textOverflow }
  })
  expect(bounds.lines).toBeGreaterThan(1)
  expect(bounds.fits).toBe(true)
  expect(bounds.ellipsis).not.toBe('ellipsis')
}

test('saved order numbers wrap in editable and readonly cells without changing row heights', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  f.records[0].mabangOrder = orderNumber
  f.records[4].mabangOrder = orderNumber
  f.records[1].mabangOrder = ''
  await page.reload()
  await collapseComments(page)
  for (const row of [0, 4]) {
    const target = cell(page, 'mabangOrder', row)
    await expectWrapped(target, orderNumber)
    await expect(target).toHaveAttribute('data-production-readonly', String(row === 4))
    expect(Math.round((await target.boundingBox())!.height)).toBe(80)
  }
  await expect(cell(page, 'mabangOrder', 1)).toContainText('—')
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath('mabang-wrap.png') })
})

test('order number drafts wrap before saving and after readback, with the row line limit', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  await collapseComments(page)
  const input = await edit(page, 'mabangOrder')
  const longOrder = orderNumber.repeat(4)
  await input.fill(longOrder)
  await input.press('Enter')
  const target = cell(page, 'mabangOrder')
  await expectWrapped(target, longOrder)
  await expect(target.getByText(longOrder, { exact: true })).toHaveCSS('-webkit-line-clamp', '3')
  expect(Math.round((await target.boundingBox())!.height)).toBe(80)
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
  await expect.poll(() => f.records[0].mabangOrder).toBe(longOrder)
  await page.reload()
  await expectWrapped(cell(page, 'mabangOrder'), longOrder)
  await expect(cell(page, 'mabangOrder').getByText(longOrder, { exact: true })).toHaveCSS('-webkit-line-clamp', '3')
  expect(Math.round((await cell(page, 'mabangOrder').boundingBox())!.height)).toBe(80)
})
