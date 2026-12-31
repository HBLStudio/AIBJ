import { expect, test, type Page } from '@playwright/test'
import { mockUiWorkspaces } from './ui-workspace-fixtures'

test.setTimeout(60_000)
test.use({ reducedMotion: 'reduce' })

async function openQuoteList(page: Page) {
  await mockUiWorkspaces(page, '/api/quotes')
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.goto('/quotes')
  const rowTrigger = page.locator('[data-workspace-row-menu]').first()
  await expect(rowTrigger).toBeVisible()
  return rowTrigger
}

test('right-click categories open a side panel and keep the row menu in place', async ({ page }, info) => {
  const rowTrigger = await openQuoteList(page)
  await rowTrigger.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '单据操作', exact: true })
  const submit = menu.getByRole('menuitem', { name: '提交', exact: true })
  const exportCategory = menu.getByRole('menuitem', { name: '导出', exact: true })
  const submitMenu = page.getByRole('menu', { name: '提交', exact: true })
  const exportMenu = page.getByRole('menu', { name: '导出', exact: true })
  await expect(menu.getByRole('menuitem', { name: '历史记录', exact: true })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '单据关系', exact: true })).toBeVisible()
  const firstLevel = (await menu.boundingBox())!

  await submit.hover()
  await expect(submitMenu).toBeVisible()
  const submitBox = (await submitMenu.boundingBox())!
  const categoryBox = (await submit.boundingBox())!
  expect(submitBox.x).toBeGreaterThanOrEqual(firstLevel.x + firstLevel.width)
  expect(Math.abs(submitBox.y - categoryBox.y)).toBeLessThanOrEqual(2)
  const expandedBounds = (await menu.boundingBox())!
  for (const property of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(expandedBounds[property] - firstLevel[property])).toBeLessThan(1)
  }
  await expect(submitMenu).toBeInViewport({ ratio: 1 })
  await page.mouse.move(submitBox.x + 20, submitBox.y + 20, { steps: 12 })
  await expect(submitMenu).toBeVisible()
  await page.screenshot({ path: info.outputPath('context-cascade.png'), animations: 'disabled' })

  await exportCategory.hover()
  await expect(submitMenu).toHaveCount(0)
  await expect(exportMenu).toBeVisible()
  await exportCategory.click()
  const customExport = exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true })
  const firstAction = exportMenu.locator('[role="menuitem"]:visible:not(:disabled)').first()
  const lastAction = exportMenu.locator('[role="menuitem"]:visible:not(:disabled)').last()
  await expect(firstAction).toBeFocused()
  await page.keyboard.press('End')
  await expect(lastAction).toBeFocused()
  await page.keyboard.press('Home')
  await expect(firstAction).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(exportMenu).toHaveCount(0)
  await expect(exportCategory).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(firstAction).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(exportCategory).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(rowTrigger).toBeFocused()
  await expect(menu).toHaveCount(0)

  await rowTrigger.click({ button: 'right' })
  await exportCategory.click()
  await customExport.click()
  const dialog = page.getByRole('dialog', { name: '自定义导出', exact: true })
  await expect(dialog).toBeVisible()
  await expect(menu).toHaveCount(0)
  await expect(exportMenu).toHaveCount(0)
})

test('right-click near the right edge flips the submenu and keeps it in the viewport', async ({ page }) => {
  await page.setViewportSize({ ...page.viewportSize()!, height: 560 })
  const rowTrigger = await openQuoteList(page)
  const rowBox = (await rowTrigger.locator('xpath=ancestor::tr').boundingBox())!
  const tableBox = (await page.locator('[data-workspace-table-scroll]').boundingBox())!
  const x = Math.min(page.viewportSize()!.width, tableBox.x + tableBox.width) - 18
  await page.mouse.click(x, rowBox.y + 16, { button: 'right' })
  const menu = page.getByRole('menu', { name: '单据操作', exact: true })
  const exportMenu = page.getByRole('menu', { name: '导出', exact: true })
  await menu.getByRole('menuitem', { name: '导出', exact: true }).hover()
  await expect(exportMenu).toBeInViewport({ ratio: 1 })
  const mainBox = (await menu.boundingBox())!
  const submenuBox = (await exportMenu.boundingBox())!
  expect(submenuBox.x + submenuBox.width).toBeLessThanOrEqual(mainBox.x)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect(menu).toHaveCount(0)
  await expect(exportMenu).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '报价字段配置', exact: true })).toBeVisible()
})
