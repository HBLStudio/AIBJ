import { expect, test } from '@playwright/test'
import { setupDataRecovery } from './ui-data-fixtures'

test('数据管理不再提供筛选排序方式选择', async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 900, height: 560 })
  await setupDataRecovery(page)
  expect((await page.getByRole('textbox', { name: '搜索', exact: true }).boundingBox())!.width).toBeGreaterThanOrEqual(120)
  await expect(page.getByRole('button', { name: '显示设置', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '个人设置', exact: true }).click()
  const settings = page.locator('.operation-settings-page')
  await expect(settings.getByRole('heading', { name: '个人设置', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(settings.getByRole('heading', { name: '列表筛选与排序', exact: true })).toHaveCount(0)
  await expect(settings.getByRole('radio', { name: /筛选排序/ })).toHaveCount(0)
  await expect(settings.getByText('行高', { exact: true })).toHaveCount(0)
  await expect(settings.getByText('滚动方式', { exact: true })).toHaveCount(0)
  await expect(settings.getByText('横向滚动条位置', { exact: true })).toHaveCount(0)
})
