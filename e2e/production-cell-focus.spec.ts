import { expect, test } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'

const crossFill = 'rgb(234, 246, 238)'
const readonlyCrossFill = 'rgb(226, 235, 229)'
const activeFill = 'rgb(213, 234, 220)'
const readonlyFill = 'rgb(241, 243, 245)'
const header = (page: import('@playwright/test').Page, field: string) => page.locator('th[data-workspace-column="' + field + '"]')

test('editing highlights the whole row, column and header with a stronger active cell', async ({ page }, info) => {
  const f = await fixture(page)
  const input = await edit(page, 'mabangOrder', 1)
  await expect(input).toBeFocused()
  await expect(cell(page, 'mabangOrder', 1)).toHaveCSS('background-color', activeFill)
  await expect(cell(page, 'mabangOrder', 1)).toHaveCSS('box-shadow', /inset/)
  await expect(cell(page, 'productionRequirements', 1)).toHaveCSS('background-color', crossFill)
  await expect(cell(page, 'mabangOrder', 0)).toHaveCSS('background-color', crossFill)
  await expect(cell(page, 'mabangOrder', 4)).toHaveCSS('background-color', readonlyCrossFill)
  await expect(cell(page, 'recordId', 1)).toHaveCSS('background-color', readonlyCrossFill)
  await expect(cell(page, 'recordId', 0)).toHaveCSS('background-color', readonlyFill)
  await expect(header(page, 'mabangOrder')).toHaveCSS('background-color', activeFill)
  await expect(page.locator('tbody tr').nth(1).locator('td').first()).toHaveCSS('background-color', crossFill)
  await expect(cell(page, 'sku', 0)).not.toHaveCSS('background-color', crossFill)
  await cell(page, 'productionRequirements', 0).hover()
  await expect(cell(page, 'mabangOrder', 1)).toHaveCSS('background-color', activeFill)
  await page.screenshot({ path: info.outputPath('production-focus-cross.png') })
  expect(f.writes).toHaveLength(0)
})

test('cross follows the next editor and disappears on Escape or outside focus', async ({ page }) => {
  const f = await fixture(page)
  await edit(page, 'mabangOrder', 0)
  const quantity = await edit(page, 'orderQuantity', 2)
  await expect(cell(page, 'orderQuantity', 2)).toHaveCSS('background-color', activeFill)
  await expect(cell(page, 'mabangOrder', 0)).not.toHaveCSS('background-color', activeFill)
  await expect(header(page, 'mabangOrder')).not.toHaveCSS('background-color', activeFill)
  await expect(header(page, 'orderQuantity')).toHaveCSS('background-color', activeFill)
  await quantity.press('Escape')
  await expect(page.locator('[data-production-focus-cell=true], [data-production-focus-row=true], [data-production-focus-column=true], .workspace-focused-column')).toHaveCount(0)
  await expect(cell(page, 'mabangOrder', 4)).toHaveCSS('background-color', readonlyFill)
  await edit(page, 'productionRequirements')
  await page.getByRole('textbox', { name: '搜索', exact: true }).click()
  await expect(page.locator('[data-production-focus-cell=true], .workspace-focused-column')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('search dropdown and frozen columns retain the cross while horizontally scrolling', async ({ page }) => {
  const f = await fixture(page)
  await cell(page, 'style').getByRole('button', { name: /^编辑 / }).click()
  await cell(page, 'style').getByRole('combobox').click()
  const search = page.getByRole('textbox', { name: /搜索.*款式/ })
  await search.fill('耳')
  await expect(cell(page, 'style')).toHaveCSS('background-color', activeFill)
  await expect(header(page, 'style')).toHaveCSS('background-color', activeFill)
  await expect(cell(page, 'sku')).toHaveCSS('background-color', crossFill)
  const scroller = page.locator('table').locator('..')
  await scroller.evaluate((element) => { element.scrollLeft = element.scrollWidth })
  await expect(cell(page, 'style')).toHaveCSS('background-color', activeFill)
  await expect(cell(page, 'sku')).toHaveCSS('background-color', crossFill)
  await page.keyboard.press('Escape')
  await expect(header(page, 'style')).not.toHaveCSS('background-color', activeFill)
  expect(f.writes).toHaveLength(0)
})
