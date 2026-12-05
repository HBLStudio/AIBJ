import { expect, test, type Page } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { setupDataRecovery } from './ui-data-fixtures'

for (const workspace of [...uiWorkspaces, { path: '/data', api: '' }]) {
  async function openWorkspace(page: Page) {
    if (workspace.path === '/data') await setupDataRecovery(page)
    else {
      await mockUiWorkspaces(page, workspace.api)
      await page.goto(workspace.path)
    }
    await expect(page.locator('tbody').getByText(workspace.path === '/data' ? 'ZZF-0001' : 'UI-RING-001', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  }

  test(`${workspace.path}: 空筛选不预置条件且不显示重复说明`, async ({ page }, testInfo) => {
    await openWorkspace(page)
    const table = page.locator('thead').first()
    const tableTop = (await table.boundingBox())!.y
    const trigger = page.locator('[data-workspace-filter-trigger]')
    await trigger.click()
    const panel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: '选择筛选条件关系' })).toHaveCount(0)
    await expect(panel.getByText('暂未添加筛选条件')).toHaveCount(0)
    await expect(page.locator('[data-workspace-filter-count]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await page.locator('[data-workspace-sort-trigger]').click()
    const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
    await expect(sortPanel.getByText(/暂未设置排序|默认顺序/)).toHaveCount(0)
    await expect(sortPanel.getByRole('button', { name: '添加排序', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await trigger.click()
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('empty-filter.png') })
    await panel.getByRole('button', { name: '添加条件', exact: true }).click()
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(1)
    await panel.getByRole('button', { name: '第1条筛选操作', exact: true }).click()
    await page.getByRole('option', { name: '不为空', exact: true }).click()
    await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
    await expect(panel.getByText(/显示为空的记录|显示已填写的记录/)).toHaveCount(0)
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveText(/不为空/)
    await page.screenshot({ path: testInfo.outputPath('filter-without-redundant-copy.png') })
    await page.keyboard.press('Escape')
    await trigger.click()
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(1)
    await expect(panel.getByRole('button', { name: '第1条筛选操作', exact: true })).toHaveText('不为空')
    await panel.getByRole('button', { name: '添加条件', exact: true }).click()
    await expect(panel.getByRole('button', { name: '选择筛选条件关系' })).toHaveCount(0)
    await panel.getByRole('button', { name: '第2条筛选操作', exact: true }).click()
    await page.getByRole('option', { name: '不为空', exact: true }).click()
    await expect(panel.getByRole('button', { name: '选择筛选条件关系', exact: true })).toBeVisible()
    await panel.getByRole('button', { name: '清除', exact: true }).click()
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: '选择筛选条件关系' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await trigger.click()
    await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(0)
    expect((await table.boundingBox())!.y).toBe(tableTop)
  })

  test(`${workspace.path}: 搜索框居中收窄且左右操作不重叠`, async ({ page }, testInfo) => {
    if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
    await openWorkspace(page)
    const toolbar = page.locator('[data-workspace-condition-toolbar]')
    const search = page.getByRole('textbox', { name: '搜索', exact: true }).locator('..')
    const toolbarBounds = (await toolbar.boundingBox())!
    const bounds = (await search.boundingBox())!
    expect(Math.abs(bounds.x + bounds.width / 2 - toolbarBounds.x - toolbarBounds.width / 2)).toBeLessThanOrEqual(1)
    expect(bounds.width).toBeLessThanOrEqual(640)
    expect(bounds.width).toBeGreaterThanOrEqual(120)
    const sortBounds = (await page.locator('[data-workspace-sort-trigger]').boundingBox())!
    expect(sortBounds.x + sortBounds.width).toBeLessThanOrEqual(bounds.x - 4)
    if (workspace.path === '/data') {
      const resetBounds = (await page.getByRole('button', { name: '重置筛选', exact: true }).boundingBox())!
      expect(resetBounds.x).toBeGreaterThanOrEqual(bounds.x + bounds.width + 4)
    } else {
      await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '刷新工费列表' })).toHaveCount(0)
      const displayBounds = (await page.getByRole('button', { name: '显示设置', exact: true }).boundingBox())!
      const fieldsBounds = (await page.getByRole('button', { name: '字段配置', exact: true }).boundingBox())!
      expect(displayBounds.x).toBeGreaterThanOrEqual(bounds.x + bounds.width + 4)
      expect(fieldsBounds.x).toBeGreaterThanOrEqual(sortBounds.x + sortBounds.width)
      expect(fieldsBounds.x + fieldsBounds.width).toBeLessThanOrEqual(bounds.x - 4)
    }
    const initialHeight = toolbarBounds.height
    const searchInput = page.getByRole('textbox', { name: '搜索', exact: true })
    await searchInput.fill('较长的搜索内容'.repeat(20))
    if (workspace.path !== '/data') {
      expect((await searchInput.boundingBox())!.width).toBeGreaterThanOrEqual(24)
      await searchInput.fill('再次编辑')
      await expect(searchInput).toHaveValue('再次编辑')
    }
    expect((await toolbar.boundingBox())!.height).toBe(initialHeight)
    await page.screenshot({ path: testInfo.outputPath('centered-search.png') })
  })
}
