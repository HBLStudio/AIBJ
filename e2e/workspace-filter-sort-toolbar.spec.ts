import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { openWorkspaceFilterSortPanel, selectWorkspaceFilterField } from './workspace-condition-assertions'

for (const workspace of uiWorkspaces) {
  test(`${workspace.path}: centralizes filters and sorting outside the table header`, async ({ page }) => {
    const reads: URL[] = []
    await mockUiWorkspaces(page, workspace.api)
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname === workspace.api) reads.push(url)
    })
    await page.goto(workspace.path)

    await expect(page.locator('thead [data-quote-column-filter-trigger]')).toHaveCount(0)
    await expect(page.locator('[data-workspace-filter-sort-trigger]')).toBeVisible({ timeout: 15_000 })

    const panel = await openWorkspaceFilterSortPanel(page)
    await panel.getByRole('button', { name: '添加条件', exact: true }).click()
    const firstRow = await selectWorkspaceFilterField(panel, 0, 'SKU')
    await firstRow.getByLabel('包含文本').fill('UI-RING-001')
    await firstRow.getByRole('button', { name: '应用', exact: true }).click()

    await panel.getByRole('button', { name: '添加条件', exact: true }).click()
    const secondRow = panel.locator('[data-workspace-filter-row]').nth(1)
    const secondOptions = await secondRow.locator('option').allTextContents()
    const secondLabel = secondOptions.find((label) => label.trim() && label.trim() !== '选择字段' && label.trim() !== 'SKU')
    expect(secondLabel).toBeTruthy()
    await selectWorkspaceFilterField(panel, 1, secondLabel!.trim())
    const textInput = secondRow.getByLabel('包含文本')
    if (await textInput.count()) {
      await textInput.fill('界面回归')
      await secondRow.getByRole('button', { name: '应用', exact: true }).click()
    } else {
      const checkbox = secondRow.getByRole('checkbox').first()
      if (await checkbox.count()) {
        await checkbox.check()
        await secondRow.getByRole('button', { name: '应用', exact: true }).click()
      }
    }

    await panel.getByLabel('排序字段').selectOption({ label: 'SKU' })
    await panel.getByRole('button', { name: '降序', exact: true }).click()
    await panel.getByRole('button', { name: '应用', exact: true }).last().click()

    await expect.poll(() => reads.at(-1)?.searchParams.get('sortField')).toBe('sku')
    await expect.poll(() => reads.at(-1)?.searchParams.get('sortDirection')).toBe('desc')
    await expect(page.locator('[data-workspace-filter-sort-count]')).toHaveText(/[23]/)

    await page.locator('[data-workspace-filter-sort-trigger]').click()
    const reopened = page.getByRole('dialog', { name: '筛选和排序', exact: true })
    await expect(reopened).toContainText('SKU')
    await reopened.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByRole('dialog', { name: '筛选和排序', exact: true })).toHaveCount(0)
  })
}
