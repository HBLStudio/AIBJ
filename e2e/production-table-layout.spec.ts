import { expect, test } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ listPageVerticalScroll: false })))
})

test('every production header stays opaque and above rows while scrolling and editing', async ({ page }) => {
  if (test.info().project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  const f = await fixture(page)
  f.records.forEach((record) => { record.rowHeight = 160 })
  await page.reload()
  const table = page.locator('.production-workspace-table')
  const header = table.locator('th[data-workspace-column=productionRequirements]')
  const scroller = table.locator('..')
  const top = (await header.boundingBox())!.y
  await expect(header).toHaveCSS('position', 'sticky')
  await expect(header).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await scroller.evaluate((node) => { node.scrollTop = 250 })
  await expect.poll(async () => (await header.boundingBox())!.y).toBeCloseTo(top, 0)
  const editor = await edit(page, 'productionRequirements', 2)
  await editor.fill('布局回归草稿：滚动时不能盖住表头。'.repeat(8))
  await scroller.evaluate((node) => { node.scrollTop = 400 })
  await expect.poll(async () => (await header.boundingBox())!.y).toBeCloseTo(top, 0)
  await expect(header).toHaveCSS('position', 'sticky')
  await expect(header).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const covered = await table.locator('thead th').evaluateAll((headers) => headers.filter((header) => {
    const box = header.getBoundingClientRect()
    const viewport = header.closest('table')!.parentElement!.getBoundingClientRect()
    if (box.left < viewport.left || box.right > viewport.right) return false
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return !hit || hit.closest('thead') !== header.closest('thead')
  }).map((header) => header.getAttribute('data-workspace-column') || header.textContent))
  expect(covered).toEqual([])
  await page.screenshot({ path: test.info().outputPath('scrolled-editing-header.png') })
  expect(f.writes).toHaveLength(0)
})

test('column resize grips stay inside their own headers including nonfrozen columns', async ({ page }) => {
  await fixture(page)
  const table = page.locator('.production-workspace-table')
  const misplaced = await table.locator('thead [data-column-resize]').evaluateAll((grips) => grips.filter((grip) => {
    const box = grip.getBoundingClientRect()
    const header = grip.closest('th')!.getBoundingClientRect()
    return Math.abs(box.right - header.right) > 1 || Math.abs(box.top - header.top) > 1 || Math.abs(box.bottom - header.bottom) > 1
  }).map((grip) => grip.getAttribute('data-column-resize')))
  expect(misplaced).toEqual([])
  expect(await cell(page, 'sku').boundingBox()).not.toBeNull()
})

test('production frozen cells keep independent grid borders and matching widths after horizontal scroll', async ({ page }) => {
  const f = await fixture(page)
  const table = page.locator('.production-workspace-table')
  await expect(table).toHaveCSS('border-collapse', 'separate')
  await expect(table).toHaveCSS('border-spacing', '0px')
  const borderless = await table.locator('tbody tr').first().locator('td').evaluateAll((cells) => cells.filter((cell) => getComputedStyle(cell).borderBottomWidth !== '1px').map((cell) => cell.getAttribute('data-production-field') || (cell as HTMLTableCellElement).cellIndex))
  expect(borderless).toEqual([])
  const scroller = table.locator('..')
  await scroller.evaluate((node) => { node.scrollLeft = 350 })
  for (const field of ['sku', 'image']) {
    const header = table.locator('th[data-workspace-column=' + field + ']')
    const body = cell(page, field)
    const h = (await header.boundingBox())!
    const b = (await body.boundingBox())!
    expect(h.x).toBeCloseTo(b.x, 0)
    expect(h.width).toBeCloseTo(b.width, 0)
    await expect(body).toHaveCSS('border-right-width', '1px')
    await expect(body).toHaveCSS('border-bottom-width', '1px')
  }
  await page.screenshot({ path: test.info().outputPath('horizontal-frozen-grid.png') })
  expect(f.writes).toHaveLength(0)
})
