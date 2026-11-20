import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { setupDataRecovery } from './ui-data-fixtures'
import { expectUnclipped } from './workspace-filter-popover-assertions'

for (const workspace of [...uiWorkspaces, { path: '/data', api: '' }]) {
  test(`${workspace.path}: centralizes filters and sorting outside the table header`, async ({ page }) => {
    if (workspace.path === '/data') await setupDataRecovery(page)
    else {
      await mockUiWorkspaces(page, workspace.api)
      await page.goto(workspace.path)
    }

    await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)
    await expect(page.locator('[data-workspace-filter-interaction-mode]')).toHaveAttribute('data-workspace-filter-interaction-mode', 'multidimensional')
    await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: '排序', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '筛选', exact: true }).click()
    const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(filterPanel).toBeVisible()
    await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
    await filterPanel.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
    await expectUnclipped(page.getByRole('listbox', { name: '第1条筛选字段', exact: true }).getByRole('option').nth(3))
    await page.keyboard.press('Escape')
    await expect(filterPanel).toBeVisible()
    await filterPanel.getByRole('button', { name: '第1条筛选操作', exact: true }).click()
    await expectUnclipped(page.getByRole('listbox', { name: '第1条筛选操作', exact: true }).getByRole('option').last())
    await page.keyboard.press('Escape')
    await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
    await expect(filterPanel.locator('[data-workspace-filter-row]')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(filterPanel).toHaveCount(0)

    await page.getByRole('button', { name: '排序', exact: true }).click()
    const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
    await expect(sortPanel).toBeVisible()
    await sortPanel.getByRole('button', { name: '添加排序', exact: true }).click()
    await expect(sortPanel.locator('[data-workspace-sort-row]')).toHaveCount(1)
    await sortPanel.getByRole('button', { name: '第1级排序字段', exact: true }).click()
    await expectUnclipped(page.getByRole('listbox', { name: '第1级排序字段', exact: true }).getByRole('option').nth(3))
    await page.keyboard.press('Escape')
    await expect(sortPanel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sortPanel).toHaveCount(0)
  })
}
