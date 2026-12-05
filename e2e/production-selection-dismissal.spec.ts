import { expect, test } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'

const rangeCells = (page: import('@playwright/test').Page) => page.locator('[data-production-range-selected=true]')
const selectedRows = (page: import('@playwright/test').Page) => page.locator('[data-production-selected-row=true]')
const column = (page: import('@playwright/test').Page, field = 'businessSku') => page.locator('th[data-workspace-column="' + field + '"]').click({ position: { x: 24, y: 20 } })

test('editing within the highlighted column keeps that selection', async ({ page }) => {
  const f = await fixture(page)
  await column(page)
  await expect(rangeCells(page)).toHaveCount(6)
  const target = cell(page, 'businessSku', 1)
  await target.focus()
  await target.press('F2')
  const input = target.locator('input, textarea')
  await expect(input).toBeFocused()
  await expect(rangeCells(page)).toHaveCount(6)
  expect(f.writes).toHaveLength(0)
})

test('toolbar export snapshots selected IDs before outside selection clearing', async ({ page }) => {
  const f = await fixture(page, 'order_follower')
  const exports: string[][] = []
  await page.route('**/api/production-workspace/inventory-export', async (route) => {
    exports.push(route.request().postDataJSON().recordIds)
    await route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'content-disposition': 'attachment; filename=selection-test.xlsx' }, body: 'isolated-export-fixture' })
  })
  await page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true }).check()
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '模板导出', exact: true }).click()])
  expect(exports).toEqual([[f.records[0].id]])
  await expect(selectedRows(page)).toHaveCount(0)
})

test('outside clicks clear the selected column and stale clipboard range', async ({ page }) => {
  const f = await fixture(page)
  await column(page)
  await expect(rangeCells(page)).toHaveCount(6)
  await page.getByRole('textbox', { name: '搜索', exact: true }).click()
  await expect(rangeCells(page)).toHaveCount(0)
  await expect(selectedRows(page)).toHaveCount(0)
  const copied = await page.locator('.production-workspace-table').evaluate((table) => {
    const clipboardData = new DataTransfer()
    table.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }))
    return clipboardData.getData('text/plain')
  })
  expect(copied).toBe('')
  expect(f.writes).toHaveLength(0)
})

test('outside clicks clear checked rows and editor highlights without losing drafts', async ({ page }) => {
  const f = await fixture(page)
  await page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true }).check()
  await page.getByRole('textbox', { name: '搜索', exact: true }).click()
  await expect(selectedRows(page)).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(0)
  const expandComments = page.getByRole('button', { name: '展开评论区', exact: true })
  if (await expandComments.isVisible()) await expandComments.click()
  const input = await edit(page, 'businessSku')
  await input.fill('DISMISSAL-DRAFT')
  await page.getByRole('complementary', { name: '生产单评论区' }).getByText('评论区', { exact: true }).click()
  await expect(page.locator('[data-production-focus-cell=true], [data-production-focus-row=true], [data-production-focus-column=true], .workspace-focused-column')).toHaveCount(0)
  await expect(cell(page, 'businessSku')).toContainText('DISMISSAL-DRAFT')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeEnabled()
  expect(f.writes).toHaveLength(0)
})

test('editing a cell outside a selected column clears the old column', async ({ page }) => {
  const f = await fixture(page)
  await column(page, 'image')
  await expect(rangeCells(page)).toHaveCount(6)
  const input = await edit(page, 'businessSku', 1)
  await expect(input).toBeFocused()
  await expect(rangeCells(page)).toHaveCount(1)
  await expect(cell(page, 'businessSku', 1)).toHaveAttribute('data-production-range-selected', 'true')
  await expect(page.locator('[data-production-field="image"][data-production-range-selected=true]')).toHaveCount(0)
  await expect(selectedRows(page)).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('editing a cell outside selected rows clears the old row selection', async ({ page }) => {
  const f = await fixture(page)
  await page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true }).check()
  const input = await edit(page, 'businessSku', 1)
  await expect(input).toBeFocused()
  await expect(selectedRows(page)).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('pagination clears temporary cell ranges and finishes editing without losing drafts', async ({ page }) => {
  const f = await fixture(page)
  await column(page)
  await expect(rangeCells(page)).toHaveCount(6)
  const pageNumber = page.getByRole('textbox', { name: '页码', exact: true })
  await pageNumber.click()
  await expect(rangeCells(page)).toHaveCount(0)
  const input = await edit(page, 'businessSku')
  await input.fill('PAGINATION-DRAFT')
  await pageNumber.click()
  await expect(page.locator('[data-production-focus-cell=true], [data-production-focus-row=true], [data-production-focus-column=true], .workspace-focused-column')).toHaveCount(0)
  await expect(cell(page, 'businessSku')).toContainText('PAGINATION-DRAFT')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeEnabled()
  expect(f.writes).toHaveLength(0)
})
