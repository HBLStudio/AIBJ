import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

async function selectRow(page: Page, row: number) {
  await cell(page, 'image', row).click({ position: { x: 5, y: 5 } })
}

async function expectWidth(page: Page, width: number) {
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await expect.poll(async () => Math.round((await drawer.boundingBox())!.width)).toBe(width)
  // The fixed comment panel never covers the table, including its action column.
  const tableViewport = page.locator('table').locator('..')
  const list = await tableViewport.boundingBox()
  const panel = await drawer.boundingBox()
  expect(list!.x + list!.width).toBeLessThanOrEqual(panel!.x)
}

test('production list switches row comments and keeps the drawer collapsible', async ({ page }) => {
  await fixture(page)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText('点击生产单行查看评论')

  await selectRow(page, 0)
  await expect(drawer).toContainText('SC202610280001')
  await expect(drawer).toContainText('暂无评论')

  await selectRow(page, 1)
  await expect(drawer).toContainText('SC202610280002')
  await expect(drawer).not.toContainText('SC202610280001')

  await drawer.getByRole('button', { name: '收起评论区' }).click()
  await expect(drawer.getByRole('button', { name: '展开评论区' })).toBeVisible()
  await selectRow(page, 2)
  await expect(drawer).toContainText('SC202610280003')
  await expect(drawer.getByRole('button', { name: '收起评论区' })).toBeVisible()
})

test('comment panel stays at its narrowest width without resize controls', async ({ page }) => {
  await fixture(page)
  await expectWidth(page, 260)
  await selectRow(page, 0)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await expect(drawer.locator('header')).toHaveCSS('height', '40px')
  await expect(drawer.getByRole('textbox')).toHaveCSS('min-height', '56px')
  await expect(page.getByRole('separator', { name: '调整评论区宽度', exact: true })).toHaveCount(0)
  const box = (await drawer.boundingBox())!
  await page.mouse.move(box.x + 1, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x - 120, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await expectWidth(page, 260)
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 900, height: viewport.height })
  await expectWidth(page, 260)
  await page.setViewportSize(viewport)
  await drawer.getByRole('button', { name: '收起评论区' }).click()
  await expectWidth(page, 32)
  await drawer.getByRole('button', { name: '展开评论区' }).click()
  await expectWidth(page, 260)
  await page.screenshot({ path: test.info().outputPath('fixed-narrow-comments.png') })
})

test('expanded comments allow selection, editing, saving and table scrolling', async ({ page }) => {
  const f = await fixture(page)
  await selectRow(page, 0)
  await expectWidth(page, 260)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await expect(drawer).toContainText('SC202610280001')
  await page.locator('tbody tr').nth(0).getByRole('checkbox').check()
  await expect(page.locator('tbody tr').nth(0).getByRole('checkbox')).toBeChecked()
  await expect(drawer.getByRole('button', { name: '收起评论区' })).toBeVisible()
  const input = await edit(page, 'sku', 0)
  await input.fill('COMMENTS-OPEN-EDIT')
  await input.press('Enter')
  await saveChanges(page)
  expect(f.writes.some((write) => write.body.sku === 'COMMENTS-OPEN-EDIT')).toBe(true)
  const scroller = page.locator('table').locator('..')
  await scroller.hover()
  await page.mouse.wheel(900, 200)
  await expect.poll(() => scroller.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0)
  await expect(drawer).toContainText('SC202610280001')
})
