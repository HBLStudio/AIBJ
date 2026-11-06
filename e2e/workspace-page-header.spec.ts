import { expect, test, type Locator, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

const appHeader = (page: Page) => page.locator('main > header')

async function expectPinned(page: Page, header: Locator) {
  await expect.poll(async () => {
    const bar = (await appHeader(page).boundingBox())!
    return Math.abs((await header.boundingBox())!.y - bar.y - bar.height)
  }).toBeLessThanOrEqual(1)
  expect(await header.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })).toBe(true)
}

test('production page scrolling pins real column headers and preserves horizontal alignment and filters', async ({ page }) => {
  const f = await fixture(page)
  f.records.forEach((record) => { record.rowHeight = 200 })
  await page.reload()
  const table = page.locator('.production-workspace-table')
  const header = table.locator('th[data-workspace-column="sku"]')
  const originalTop = (await header.boundingBox())!.y
  await page.evaluate(() => window.scrollTo(0, 430))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await expectPinned(page, header)
  await table.locator('..').evaluate((element) => { element.scrollLeft = 360 })
  await expectPinned(page, header)
  expect((await header.boundingBox())!.x).toBeCloseTo((await table.locator('tbody tr').nth(3).locator('[data-production-field="sku"]').boundingBox())!.x, 0)
  await header.getByRole('button', { name: '筛选SKU', exact: true }).click()
  await expect(page.getByRole('button', { name: '升序', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: test.info().outputPath('production-page-frozen-header.png') })
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(async () => (await header.boundingBox())!.y).toBeCloseTo(originalTop, 0)
  expect(f.writes).toEqual([])
})
