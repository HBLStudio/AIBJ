import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

async function expectControlsBeforeSearch(page: Page) {
  const search = (await page.getByRole('textbox', { name: '搜索', exact: true }).locator('..').boundingBox())!
  for (const selector of ['[data-workspace-filter-trigger]', '[data-workspace-sort-trigger]', '[data-workspace-filter-interaction-mode]']) {
    const bounds = (await page.locator(selector).boundingBox())!
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(search.x - 4)
  }
}

test('筛选、排序与模式切换在窄窗口不覆盖搜索框', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 })
  await fixture(page)
  const table = page.locator('.production-workspace-table thead')
  const tableTop = (await table.boundingBox())!.y
  await expectControlsBeforeSearch(page)
  await page.locator('[data-workspace-filter-trigger]').click()
  await page.getByRole('button', { name: '第1条筛选操作', exact: true }).click()
  await page.getByRole('option', { name: '不为空', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('[data-workspace-sort-trigger]').click()
  const panel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
  for (let index = 0; index < 3; index++) await panel.getByRole('button', { name: '添加排序', exact: true }).click()
  await page.keyboard.press('Escape')
  await expectControlsBeforeSearch(page)
  expect((await table.boundingBox())!.y).toBe(tableTop)
  await page.getByRole('button', { name: '切换筛选和排序方式', exact: true }).click()
  await expect(page.getByRole('menuitemradio', { name: /多维表格排序/ })).toBeVisible()
  await page.getByRole('menuitemradio', { name: /表头排序/ }).click()
  await expect(page.locator('[data-workspace-filter-interaction-mode]')).toHaveAttribute('data-workspace-filter-interaction-mode', 'header')
})
