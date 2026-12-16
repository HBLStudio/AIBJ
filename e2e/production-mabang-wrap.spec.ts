import { expect, test, type Locator } from '@playwright/test'
import { cell, collapseComments, edit, fixture, saveChanges } from './production-table-fixture'

const orderNumber = '00012026103012345678901234567890123456'

async function expectSingleLine(target: Locator, value: string) {
  const text = target.getByText(value, { exact: true })
  await expect(text).toBeVisible()
  await expect(text).toHaveCSS('white-space', 'nowrap')
  await expect(text).toHaveCSS('text-overflow', 'ellipsis')
  await expect(text).toHaveCSS('overflow', 'hidden')
  await expect(target.getByTitle(value, { exact: true })).toBeVisible()
  await text.hover()
  const copy = target.getByRole('button', { name: '复制马帮单号', exact: true })
  await expect(copy).toHaveCSS('opacity', '1')
  await copy.click()
  await expect(copy.getByRole('status')).toHaveText('已复制')
  await expect.poll(() => target.page().evaluate(() => navigator.clipboard.readText())).toBe(value)
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let copied = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { copied = text },
      readText: async () => copied,
    } })
  })
})

test('editable and readonly order numbers copy in full without changing row heights', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  f.records[0].mabangOrder = orderNumber
  f.records[4].mabangOrder = orderNumber
  f.records[1].mabangOrder = ''
  await page.reload()
  await collapseComments(page)
  for (const row of [0, 4]) {
    const target = cell(page, 'mabangOrder', row)
    await expectSingleLine(target, orderNumber)
    await expect(target).toHaveAttribute('data-production-readonly', String(row === 4))
    expect(Math.round((await target.boundingBox())!.height)).toBe(80)
  }
  await expect(cell(page, 'mabangOrder', 1)).toContainText('—')
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath('mabang-single-line.png') })
})

test('long order numbers keep leading zeroes in drafts and after readback', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['mabangOrder'])
  await collapseComments(page)
  const input = await edit(page, 'mabangOrder')
  const longOrder = orderNumber.repeat(4)
  await input.fill(longOrder)
  await expect(input).toHaveValue(longOrder)
  await input.press('Tab')
  await expect(input).toHaveCount(0)
  const target = cell(page, 'mabangOrder')
  await expectSingleLine(target, longOrder)
  expect(Math.round((await target.boundingBox())!.height)).toBe(80)
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
  await expect.poll(() => f.records[0].mabangOrder).toBe(longOrder)
  await page.reload()
  await expectSingleLine(cell(page, 'mabangOrder'), longOrder)
  expect(Math.round((await cell(page, 'mabangOrder').boundingBox())!.height)).toBe(80)
})
