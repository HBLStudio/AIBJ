import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { setupDataRecovery } from './ui-data-fixtures'

async function rightClickHeader(page: import('@playwright/test').Page, header: import('@playwright/test').Locator) {
  await header.scrollIntoViewIfNeeded()
  await header.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    element.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: rect.left + 8,
      clientY: rect.top + 8,
    }))
  })
}

for (const workspace of [...uiWorkspaces, { path: '/data', api: '' }]) {
  test(`${workspace.path}: 表头条件可在筛选排序组件查看修改和清除`, async ({ page }, info) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: info.project.name === 'desktop' ? 1440 : 900, height: 560 })
    const state = workspace.path === '/data' ? await setupDataRecovery(page) : await mockUiWorkspaces(page, workspace.api)
    if (workspace.path !== '/data') await page.goto(workspace.path)
    const loadedRecord = page.locator('tbody').getByText(workspace.path === '/data' ? 'ZZF-0001' : 'UI-RING-001', { exact: true }).first()
    await expect(loadedRecord).toBeVisible({ timeout: 30_000 })
    await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))))

    const queries: URL[] = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (workspace.api ? url.pathname === workspace.api : url.pathname.startsWith('/api/data/tables/') && url.pathname.endsWith('/records')) queries.push(url)
    })
    const toolbar = page.locator('[data-workspace-condition-toolbar]')
    const before = (await toolbar.boundingBox())!
    const tableTop = (await page.locator('thead').boundingBox())!.y
    const field = workspace.path === '/data' ? '商品名' : 'sku'
    const fieldLabel = workspace.path === '/data' ? '商品名' : workspace.path === '/production-orders' ? '当前SKU' : 'SKU'
    const value = '较长的表头筛选内容'.repeat(20)
    const header = page.locator(`th[data-workspace-column="${field}"]`)
    await expect(header).toBeVisible()
    await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)
    await rightClickHeader(page, header)
    const columnPanel = page.getByRole('dialog', { name: '列筛选', exact: true })
    await columnPanel.getByPlaceholder('输入要查找的内容').fill(value)
    await columnPanel.getByRole('button', { name: '应用', exact: true }).click()
    await rightClickHeader(page, header)
    await columnPanel.getByRole('button', { name: '降序', exact: true }).click()
    await expect.poll(() => queries.at(-1)?.searchParams.get('sortRules')).toBe(JSON.stringify([{ field, direction: 'desc' }]))
    const appliedQuery = queries.at(-1)!.search

    const filterTrigger = page.locator('[data-workspace-filter-trigger]')
    const sortTrigger = page.locator('[data-workspace-sort-trigger]')
    await expect(filterTrigger).toBeVisible()
    await expect(sortTrigger).toBeVisible()
    await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
    await expect(page.locator('[data-workspace-sort-count]')).toHaveText('1')
    const search = (await page.getByRole('textbox', { name: '搜索', exact: true }).boundingBox())!
    expect(search.width).toBeGreaterThanOrEqual(120)
    expect(search.width).toBeLessThanOrEqual(640)
    expect((await sortTrigger.boundingBox())!.x + (await sortTrigger.boundingBox())!.width).toBeLessThan(search.x)
    for (const button of await toolbar.getByRole('button').all()) {
      const bounds = (await button.boundingBox())!
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(before.x + before.width + 1)
    }
    expect((await toolbar.boundingBox())!.height).toBe(before.height)
    expect((await page.locator('thead').boundingBox())!.y).toBe(tableTop)
    await page.screenshot({ path: info.outputPath('header-condition-buttons.png') })

    await filterTrigger.click()
    const filters = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(filters.getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText(fieldLabel)
    await expect(filters.getByLabel('输入筛选内容')).toHaveValue(value)
    expect(queries.at(-1)!.search).toBe(appliedQuery)
    await page.screenshot({ path: info.outputPath('header-condition-details.png') })
    await filters.getByLabel('输入筛选内容').fill('修改后的条件')
    await expect.poll(() => JSON.parse(queries.at(-1)?.searchParams.get('columnFilters') || '[]')).toEqual([{ field, values: ['修改后的条件'], operator: 'contains' }])
    await filters.getByRole('button', { name: '删除第1条筛选条件', exact: true }).click()
    await expect(page.locator('[data-workspace-filter-count]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(filterTrigger).toBeFocused()
    await sortTrigger.click()
    const sorts = page.getByRole('dialog', { name: '设置排序条件', exact: true })
    await expect(sorts.getByRole('button', { name: '第1级排序字段', exact: true })).toHaveText(fieldLabel)
    await expect(sorts.getByRole('button', { name: '降序', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await sorts.getByRole('button', { name: '清除', exact: true }).click()
    await expect(page.locator('[data-workspace-sort-count]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sortTrigger).toBeFocused()
    await filterTrigger.click()
    for (let index = 1; index <= 2; index++) {
      await filters.getByRole('button', { name: '添加条件', exact: true }).click()
      await filters.getByRole('button', { name: `第${index}条筛选操作`, exact: true }).click()
      await page.getByRole('option', { name: '不为空', exact: true }).click()
    }
    await filters.getByRole('button', { name: '选择筛选条件关系', exact: true }).click()
    await page.keyboard.press('Escape')
    await sortTrigger.click()
    for (let index = 0; index < 3; index++) await sorts.getByRole('button', { name: '添加排序', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-workspace-filter-count]')).toHaveText('2')
    await expect(page.locator('[data-workspace-sort-count]')).toHaveText('3')
    await filterTrigger.click()
    await expect(filters.getByRole('button', { name: '选择筛选条件关系', exact: true })).toHaveText('任一')
    await expect(filters.locator('[data-workspace-filter-row]')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await sortTrigger.click()
    await expect(sorts.locator('[data-workspace-sort-row]')).toHaveCount(3)
    await page.keyboard.press('Escape')
    await expect.poll(() => queries.at(-1)?.searchParams.get('columnFilterLogic')).toBe('or')
    await expect(page.locator('[data-workspace-filter-sort-summary], [data-condition-summary]')).toHaveCount(0)
    expect((await toolbar.boundingBox())!.height).toBe(before.height)
    expect((await page.locator('thead').boundingBox())!.y).toBe(tableTop)
    if ('writes' in state) expect(state.writes.filter(write => write !== 'PUT /api/production-workspace/public-columns')).toEqual([])
    else expect([state.posts, state.uploads, state.deletes, state.unexpectedWrites].flat()).toEqual([])
  })
}
