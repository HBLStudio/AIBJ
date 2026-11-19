import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test.describe('筛选排序交互模式', () => {
  test('在多维表格排序和表头排序之间切换并保留条件', async ({ page }) => {
    await fixture(page)

    const modeSwitcher = page.locator('[data-workspace-filter-interaction-mode]')
    await expect(modeSwitcher).toHaveAttribute('data-workspace-filter-interaction-mode', 'multidimensional')
    await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '排序', exact: true })).toBeVisible()
    await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)

    await page.getByRole('button', { name: '筛选', exact: true }).click()
    const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(filterPanel).toBeVisible()
    const filterPanelBounds = await filterPanel.boundingBox()
    expect(filterPanelBounds).not.toBeNull()
    expect(filterPanelBounds!.width).toBeLessThanOrEqual(480)
    expect(filterPanelBounds!.x + filterPanelBounds!.width).toBeLessThanOrEqual((await page.evaluate(() => window.innerWidth)) + 1)

    await filterPanel.getByRole('button', { name: '第1条筛选字段' }).click()
    const fieldPicker = page.getByRole('listbox', { name: '第1条筛选字段' })
    await fieldPicker.getByRole('textbox', { name: '搜索字段' }).fill('SKU')
    await fieldPicker.getByRole('option', { name: 'SKU', exact: true }).click()
    await filterPanel.getByRole('button', { name: '第1条筛选操作' }).click()
    await page.getByRole('listbox', { name: '第1条筛选操作' }).getByRole('option', { name: '包含', exact: true }).click()
    await filterPanel.getByLabel('输入筛选内容').fill('GSE2554')

    await page.getByRole('button', { name: '切换筛选和排序方式' }).click()
    await page.getByRole('menuitemradio', { name: /表头排序/ }).click()
    await expect(modeSwitcher).toHaveAttribute('data-workspace-filter-interaction-mode', 'header')
    await expect(page.getByRole('button', { name: '筛选', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '排序', exact: true })).toHaveCount(0)
    expect(await page.locator('thead [data-workspace-header-filter-trigger]').count()).toBeGreaterThan(0)

    await page.getByRole('button', { name: '切换筛选和排序方式' }).click()
    await page.getByRole('menuitemradio', { name: /多维表格排序/ }).click()
    await expect(modeSwitcher).toHaveAttribute('data-workspace-filter-interaction-mode', 'multidimensional')
    await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')

    await page.getByRole('button', { name: '排序', exact: true }).click()
    const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
    await expect(sortPanel).toBeVisible()
    const sortPanelBounds = await sortPanel.boundingBox()
    expect(sortPanelBounds).not.toBeNull()
    expect(sortPanelBounds!.width).toBeLessThanOrEqual(400)
    expect(sortPanelBounds!.x + sortPanelBounds!.width).toBeLessThanOrEqual((await page.evaluate(() => window.innerWidth)) + 1)
  })
})
