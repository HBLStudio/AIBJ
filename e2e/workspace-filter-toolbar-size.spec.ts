import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

async function expectControlsBeforeSearch(page: Page) {
  const search = (await page.getByRole('textbox', { name: '搜索', exact: true }).locator('..').boundingBox())!
  for (const selector of ['[data-workspace-filter-trigger]', '[data-workspace-sort-trigger]']) {
    const bounds = (await page.locator(selector).boundingBox())!
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(search.x - 4)
  }
}

test('筛选排序在窄窗口不覆盖搜索框且模式切换放在设置内', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 })
  await fixture(page)
  const table = page.locator('.production-workspace-table thead')
  const tableTop = (await table.boundingBox())!.y
  await expectControlsBeforeSearch(page)
  await page.locator('[data-workspace-filter-trigger]').click()
  await page.getByRole('dialog', { name: '设置筛选条件', exact: true }).getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByRole('button', { name: '第1条筛选操作', exact: true }).click()
  await page.getByRole('option', { name: '不为空', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('[data-workspace-sort-trigger]').click()
  const panel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
  for (let index = 0; index < 3; index++) await panel.getByRole('button', { name: '添加排序', exact: true }).click()
  await page.keyboard.press('Escape')
  await expectControlsBeforeSearch(page)
  expect((await table.boundingBox())!.y).toBe(tableTop)
  await expect(page.getByRole('button', { name: '切换筛选和排序方式', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  const settings = page.locator('.operation-settings-page')
  await expect(settings.getByRole('radio', { name: '多维表格筛选排序', exact: true })).toBeChecked()
  await settings.getByRole('radio', { name: '表头筛选排序', exact: true }).check()
  await page.goBack()
  await expect(page.locator('[data-workspace-filter-interaction-mode]')).toHaveAttribute('data-workspace-filter-interaction-mode', 'header')
  expect((await table.boundingBox())!.y).toBe(tableTop)
})
