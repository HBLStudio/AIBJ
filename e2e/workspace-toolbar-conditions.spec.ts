import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { expectConditionsInsideComponents } from './workspace-filter-component-assertions'

for (const workspace of uiWorkspaces.filter(item => item.path !== '/production-orders')) {
  test(`${workspace.path}: 筛选排序条件仅在组件内查看和清除`, async ({ page }, info) => {
    test.setTimeout(60_000)
    const state = await mockUiWorkspaces(page, workspace.api)
    await page.goto(workspace.path)
    await expect(page.locator('tbody').getByText('UI-RING-001', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    await expectConditionsInsideComponents(page, 'SKU')
    await page.screenshot({ path: info.outputPath('conditions-inside-components.png') })
    expect(state.writes).toEqual([])
  })
}
