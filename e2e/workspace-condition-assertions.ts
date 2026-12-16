import { expect, type Locator, type Page } from '@playwright/test'

export async function openWorkspaceFilterSortPanel(page: Page, mode: 'filter' | 'sort' = 'filter') {
  const trigger = page.locator(mode === 'filter' ? '[data-workspace-filter-trigger]' : '[data-workspace-sort-trigger]').first()
  await expect(trigger).toBeVisible({ timeout: 15_000 })
  const panel = page.getByRole('dialog', { name: mode === 'filter' ? '设置筛选条件' : '设置排序条件', exact: true })
  if (!await panel.isVisible()) await trigger.click()
  await expect(panel).toBeVisible()
  return panel
}

export async function selectWorkspaceFilterField(panel: Locator, rowIndex: number, label: string) {
  const row = panel.locator('[data-workspace-filter-row]').nth(rowIndex)
  const name = `第${rowIndex + 1}条筛选字段`
  const picker = row.getByRole('button', { name, exact: true })
  await picker.click()
  const list = panel.page().getByRole('listbox', { name, exact: true })
  await list.getByRole('option', { name: label, exact: true }).click()
  await expect(picker).toHaveText(label)
  return row
}

export async function selectWorkspaceSortField(panel: Locator, rowIndex: number, label: string) {
  const row = panel.locator('[data-workspace-sort-row]').nth(rowIndex)
  const name = `第${rowIndex + 1}级排序字段`
  const picker = row.getByRole('button', { name, exact: true })
  await picker.click()
  const list = panel.page().getByRole('listbox', { name, exact: true })
  await list.getByRole('option', { name: label, exact: true }).click()
  await expect(picker).toHaveText(label)
  return row
}

export async function selectWorkspaceFilterOption(page: Page, label: string, listboxLabel = '候选值') {
  const list = page.getByRole('listbox', { name: listboxLabel, exact: true })
  const option = list.getByRole('option', { name: label, exact: true })
  await option.click()
  await expect(option).toHaveAttribute('aria-selected', 'true')
}

export async function openWorkspaceFieldFilter(page: Page, label: string) {
  const panel = await openWorkspaceFilterSortPanel(page)
  const rows = panel.locator('[data-workspace-filter-row]')
  for (let index = 0; index < await rows.count(); index += 1) {
    const selectedLabel = (await rows.nth(index).getByRole('button', { name: `第${index + 1}条筛选字段`, exact: true }).textContent())?.trim()
    if (selectedLabel === label) return { panel, row: rows.nth(index) }
  }
  const rowIndex = await rows.count()
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  const row = await selectWorkspaceFilterField(panel, rowIndex, label)
  return { panel, row }
}

export async function expectWorkspaceCondition(page: Page, text: string) {
  const [field, value] = text.split('：')
  const activePanel = page.getByRole('dialog', { name: /^设置(筛选|排序)条件$/ })
  if (await activePanel.isVisible()) {
    if (await activePanel.locator('[aria-haspopup="listbox"][aria-expanded="true"]').count()) await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(activePanel).toBeHidden()
  }
  if (field === '分组') {
    await expect(page.getByRole('button', { pressed: true }).filter({ hasText: value })).toBeVisible()
    return
  }
  const sorting = value === '升序' || value === '降序'
  const panel = await openWorkspaceFilterSortPanel(page, sorting ? 'sort' : 'filter')
  const picker = page.getByRole('button', { name: sorting ? /级排序字段$/ : /条筛选字段$/ }).filter({ has: page.getByText(field, { exact: true }) })
  const row = panel.locator(sorting ? '[data-workspace-sort-row]' : '[data-workspace-filter-row]').filter({ has: picker })
  await expect(row).toBeVisible()
  if (sorting) await expect(row.getByRole('button', { name: value, exact: true })).toHaveAttribute('aria-pressed', 'true')
  else if (value && await row.locator('input').count()) await expect(row.locator('input').first()).toHaveValue(value)
  else if (value) {
    for (const part of value.split(' · ')) await expect(row.getByText(part, { exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
}
