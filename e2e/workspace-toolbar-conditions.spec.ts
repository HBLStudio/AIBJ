import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'

for (const workspace of uiWorkspaces.filter(item => item.path !== '/production-orders')) {
  test(`${workspace.path}: fixed conditions, centered search and complete overflow preserve the list position`, async ({ page }, info) => {
    if (info.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
    const state = await mockUiWorkspaces(page, workspace.api)
    const reads: URL[] = []
    page.on('request', request => { const url = new URL(request.url()); if (url.pathname === workspace.api) reads.push(url) })
    await page.goto(workspace.path)
    const conditions = page.getByRole('group', { name: '已应用筛选和排序', exact: true })
    await expect(conditions).toContainText('暂无筛选或排序')
    await expect(page.locator('tbody tr').first()).toBeVisible()
    const empty = (await conditions.boundingBox())!
    const baseline = (await page.locator('thead').first().boundingBox())!.y
    const search = page.getByRole('textbox', { name: '搜索', exact: true })
    const searchBox = (await search.boundingBox())!
    expect(empty.x + empty.width).toBeLessThan(searchBox.x)
    const filters = [
      { field: 'sku', values: ['长条件'.repeat(60)] },
      { field: 'image', values: [], empty: 'not_empty' },
    ]
    const params = new URLSearchParams({ columnFilters: JSON.stringify(filters), sortField: 'sku', sortDirection: 'desc' })
    await page.goto(workspace.path + '?' + params)
    await expect(conditions).toContainText('SKU：长条件')
    const current = (await conditions.boundingBox())!
    expect(current.width).toBe(empty.width)
    expect(current.height).toBe(empty.height)
    expect((await page.locator('thead').first().boundingBox())!.y).toBe(baseline)
    const summaries = conditions.locator('[data-condition-summary]')
    expect(await summaries.count()).toBe(info.project.name === 'desktop' ? 2 : 1)
    const summary = (await summaries.first().boundingBox())!
    expect(summary.width).toBeGreaterThan(30)
    await page.screenshot({ path: info.outputPath('conditions.png') })
    await conditions.getByRole('button', { name: '查看全部3项条件' }).click()
    const panel = page.getByRole('dialog', { name: '筛选和排序条件', exact: true })
    await expect(panel).toContainText(filters[0].values[0])
    await expect(panel).toContainText('SKU：降序')
    const panelBox = (await panel.boundingBox())!
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    expect((await page.locator('thead').first().boundingBox())!.y).toBe(baseline)
    await panel.getByRole('button', { name: '清除SKU排序', exact: true }).click()
    await expect.poll(() => reads.at(-1)?.searchParams.has('sortField')).toBe(false)
    await panel.getByRole('button', { name: '清除全部', exact: true }).click()
    await expect(conditions).toContainText('暂无筛选或排序')
    await expect.poll(() => reads.at(-1)?.searchParams.has('columnFilters')).toBe(false)
    expect((await page.locator('thead').first().boundingBox())!.y).toBe(baseline)
    await search.fill('搜索核对')
    await search.press('Enter')
    await expect.poll(() => reads.at(-1)?.searchParams.get('query')).toBe('搜索核对')
    expect(state.writes).toEqual([])
  })
}
