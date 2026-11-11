import { expect, test, type Page } from '@playwright/test'
import { edit, fixture, saveChanges } from './production-table-fixture'

async function selectRow(page: Page, row: number) {
  await page.locator('.production-workspace-table tbody tr').nth(row).locator('td').nth(1).click({ position: { x: 5, y: 5 } })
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

async function expectTopAlignedWithStatus(page: Page) {
  await expect.poll(async () => {
    const status = await page.getByRole('region', { name: '生产状态筛选' }).boundingBox()
    const drawer = await page.getByRole('complementary', { name: '生产单评论区' }).boundingBox()
    return Math.abs(drawer!.y - status!.y)
  }).toBeLessThanOrEqual(1)
}

async function expectCollapsed(page: Page) {
  await expect(page.getByRole('complementary', { name: '生产单评论区' })).toHaveCount(0)
  const status = page.getByRole('region', { name: '生产状态筛选' })
  const expand = status.getByRole('button', { name: '展开评论区', exact: true })
  await expect(expand).toBeVisible()
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.production-comment-list-space')).toHaveCSS('padding-right', '0px')
  const header = (await status.boundingBox())!
  const button = (await expand.boundingBox())!
  expect(header.x + header.width - button.x - button.width).toBeLessThan(20)
  expect(button.y - header.y).toBeLessThan(12)
}

test('production list switches row comments and keeps the drawer collapsible', async ({ page }) => {
  await fixture(page)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await expectCollapsed(page)
  const collapsedWidth = (await page.locator('table').locator('..').boundingBox())!.width

  await selectRow(page, 0)
  await expectWidth(page, 260)
  await expectTopAlignedWithStatus(page)
  await expect(drawer.getByRole('textbox')).toBeInViewport({ ratio: 1 })
  expect(collapsedWidth - (await page.locator('table').locator('..').boundingBox())!.width).toBe(260)
  await expect(drawer).toContainText('SC202610280001')
  await expect(drawer).toContainText('暂无评论')

  await selectRow(page, 1)
  await expect(drawer).toContainText('SC202610280002')
  await expect(drawer).not.toContainText('SC202610280001')

  await drawer.getByRole('button', { name: '收起评论区' }).click()
  await expectCollapsed(page)
  await expect.poll(async () => (await page.locator('table').locator('..').boundingBox())!.width).toBe(collapsedWidth)
  await selectRow(page, 2)
  await expectCollapsed(page)
  await page.getByRole('button', { name: '展开评论区', exact: true }).click()
  await expect(drawer).toContainText('SC202610280003')
  await drawer.getByRole('button', { name: '收起评论区' }).click()
  await page.reload()
  await expectCollapsed(page)
  await selectRow(page, 0)
  await expectCollapsed(page)
  await page.getByRole('button', { name: '展开评论区', exact: true }).click()
  await expectWidth(page, 260)
})

test('comment panel stays at its narrowest width without resize controls', async ({ page }) => {
  await fixture(page)
  await expectCollapsed(page)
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
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(drawer.getByRole('textbox')).toBeInViewport({ ratio: 1 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await expectTopAlignedWithStatus(page)
  await drawer.getByRole('button', { name: '收起评论区' }).click()
  await expectCollapsed(page)
  await page.getByRole('button', { name: '展开评论区', exact: true }).click()
  await expectWidth(page, 260)
  await page.screenshot({ path: test.info().outputPath('fixed-narrow-comments.png') })
})

test('header comment button opens an empty panel and keyboard collapse restores full table width', async ({ page }) => {
  const f = await fixture(page)
  await expectCollapsed(page)
  await page.screenshot({ path: test.info().outputPath('collapsed-comments-header.png') })
  const expand = page.getByRole('button', { name: '展开评论区', exact: true })
  await expand.focus()
  await page.keyboard.press('Enter')
  await expectWidth(page, 260)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await expect(drawer).toContainText('点击生产单行查看评论')
  await drawer.getByRole('button', { name: '收起评论区' }).focus()
  await page.keyboard.press('Enter')
  await expectCollapsed(page)
  expect(f.writes).toHaveLength(0)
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
  const input = await edit(page, 'businessSku', 0)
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
