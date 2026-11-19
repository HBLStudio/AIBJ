import { expect, test } from '@playwright/test'
import { setupDataRecovery } from './ui-data-fixtures'
import { expectConditionsInsideComponents } from './workspace-filter-component-assertions'

test('数据管理筛选排序条件仅在组件内，分组与同步状态保留', async ({ page }, info) => {
  test.setTimeout(60_000)
  const state = await setupDataRecovery(page)
  await page.getByRole('button', { name: '分组', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分组字段' }).getByRole('button', { name: '商品名', exact: true }).click()
  await expectConditionsInsideComponents(page, '商品名')
  await expect(page.getByRole('button', { name: '分组 · 商品名', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '待同步', exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('conditions-inside-components.png') })
  expect(state.unexpectedWrites).toEqual([])
})
