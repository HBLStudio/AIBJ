import { expect, test } from '@playwright/test'
import { setupDataRecovery } from './ui-data-fixtures'
import { expectUnclipped } from './workspace-filter-popover-assertions'

test('数据管理从右上角操作设置选择筛选排序方式', async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 900, height: 560 })
  await setupDataRecovery(page)
  expect((await page.getByRole('textbox', { name: '搜索', exact: true }).boundingBox())!.width).toBeGreaterThanOrEqual(120)
  await expect(page.getByRole('button', { name: '显示设置', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  const settings = page.locator('.operation-settings-page')
  await expect(settings.getByRole('heading', { name: '操作设置', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(settings.getByRole('radio', { name: '多维表格筛选排序', exact: true })).toBeChecked()
  await expectUnclipped(settings.getByRole('radio', { name: '表头筛选排序', exact: true }).locator('..'))
  await expectUnclipped(settings.getByRole('radio', { name: '多维表格筛选排序', exact: true }).locator('..'))
  await expect(settings.getByText('行高', { exact: true })).toHaveCount(0)
  await expect(settings.getByText('滚动方式', { exact: true })).toHaveCount(0)
  await expect(settings.getByText('横向滚动条位置', { exact: true })).toHaveCount(0)
})
