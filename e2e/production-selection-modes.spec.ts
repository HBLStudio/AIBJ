import { expect, test } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

const selectedCells = (page: import('@playwright/test').Page) => page.locator('[data-production-range-selected=true]')
const checkedRows = (page: import('@playwright/test').Page) => page.locator('tbody input[type="checkbox"]:checked')
const selectColumn = (page: import('@playwright/test').Page) => page.locator('th[data-workspace-column="sku"]').click({ position: { x: 24, y: 20 } })

test('selecting a row after a column clears the entire column range', async ({ page }) => {
  const f = await fixture(page)
  await selectColumn(page)
  await expect(selectedCells(page)).toHaveCount(6)
  await page.getByRole('checkbox', { name: '选择生产单 ' + f.records[1].businessId, exact: true }).check()
  await expect(selectedCells(page)).toHaveCount(0)
  await expect(checkedRows(page)).toHaveCount(1)
  await expect(page.locator('tbody tr').nth(1)).toHaveAttribute('data-production-selected-row', 'true')
  await expect(cell(page, 'sku', 0)).not.toHaveCSS('background-color', 'rgb(223, 244, 238)')
  const staleCopy = await page.locator('.production-workspace-table').evaluate((table) => {
    const clipboardData = new DataTransfer()
    const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData })
    table.dispatchEvent(event)
    return { handled: event.defaultPrevented, text: clipboardData.getData('text/plain') }
  })
  expect(staleCopy).toEqual({ handled: false, text: '' })
  await page.screenshot({ path: test.info().outputPath('row-replaces-column.png') })
  expect(f.writes).toHaveLength(0)
})

test('selecting a column after multiple rows clears row selection', async ({ page }) => {
  const f = await fixture(page)
  for (const record of f.records.slice(0, 2)) {
    await page.getByRole('checkbox', { name: '选择生产单 ' + record.businessId, exact: true }).check()
  }
  await expect(checkedRows(page)).toHaveCount(2)
  await selectColumn(page)
  await expect(checkedRows(page)).toHaveCount(0)
  await expect(page.locator('[data-production-selected-row=true]')).toHaveCount(0)
  await expect(selectedCells(page)).toHaveCount(6)
  await page.screenshot({ path: test.info().outputPath('column-replaces-rows.png') })
  expect(f.writes).toHaveLength(0)
})

test('select-all rows after a column clears the entire column range', async ({ page }) => {
  const f = await fixture(page)
  await selectColumn(page)
  await expect(selectedCells(page)).toHaveCount(6)
  await page.locator('[data-workspace-select-all="production"]').click()
  await expect(selectedCells(page)).toHaveCount(0)
  await expect(checkedRows(page)).toHaveCount(6)
  expect(f.writes).toHaveLength(0)
})

test('keyboard row selection clears the prior column range', async ({ page }) => {
  const f = await fixture(page)
  await selectColumn(page)
  await page.locator('tbody tr').nth(2).focus()
  await page.keyboard.press('Space')
  await expect(selectedCells(page)).toHaveCount(0)
  await expect(checkedRows(page)).toHaveCount(1)
  expect(f.writes).toHaveLength(0)
})
