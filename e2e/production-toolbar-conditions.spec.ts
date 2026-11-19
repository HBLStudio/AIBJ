import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { expectConditionsInsideComponents } from './workspace-filter-component-assertions'

test('生产数据筛选排序条件仅在组件内查看和清除', async ({ page }, info) => {
  test.setTimeout(120_000)
  const state = await fixture(page)
  await expectConditionsInsideComponents(page, 'SKU')
  await page.screenshot({ path: info.outputPath('conditions-inside-components.png') })
  expect(state.writes).toEqual([])
})
