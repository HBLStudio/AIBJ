import { expect, type Locator, type Page } from '@playwright/test'

export async function openWorkspaceFilterSortPanel(page: Page) {
  const trigger = page.locator('[data-workspace-filter-sort-trigger]').first()
  await expect(trigger).toBeVisible({ timeout: 15_000 })
  await trigger.click()
  const panel = page.getByRole('dialog', { name: '筛选和排序', exact: true })
  await expect(panel).toBeVisible()
  return panel
}

export async function selectWorkspaceFilterField(panel: Locator, rowIndex: number, label: string) {
  const row = panel.locator('[data-workspace-filter-row]').nth(rowIndex)
  await row.getByRole('combobox').selectOption({ label })
  return row
}

export async function openWorkspaceFieldFilter(page: Page, label: string) {
  const panel = await openWorkspaceFilterSortPanel(page)
  const rows = panel.locator('[data-workspace-filter-row]')
  for (let index = 0; index < await rows.count(); index += 1) {
    const selectedLabel = (await rows.nth(index).getByRole('combobox').locator('option:checked').textContent())?.trim()
    if (selectedLabel === label) return { panel, row: rows.nth(index) }
  }
  const rowIndex = await rows.count()
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  const row = await selectWorkspaceFilterField(panel, rowIndex, label)
  return { panel, row }
}

export async function expectWorkspaceCondition(page: Page, text: string) {
  const conditions = page.getByRole('group', { name: '已应用筛选和排序', exact: true })
  await conditions.getByRole('button', { name: /^查看全部\d+项条件$/ }).click()
  const panel = page.getByRole('dialog', { name: '筛选和排序条件', exact: true })
  await expect(panel).toContainText(text)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
}
