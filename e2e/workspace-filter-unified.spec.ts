import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { setupDataRecovery } from './ui-data-fixtures'

function querySorts(raw: string) {
  try {
    const value: unknown = JSON.parse(raw || '[]')
    return Array.isArray(value) ? value as Array<{ field: string; direction: string }> : []
  } catch {
    return []
  }
}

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

test.describe('统一筛选排序入口', () => {
  test('工具栏和表头右键共用条件，个人设置不再提供筛选模式', async ({ page }) => {
    test.setTimeout(60_000)
    await fixture(page)

    await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '排序', exact: true })).toBeVisible()
    await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)

    const header = page.locator('th[data-workspace-column="sku"]')
    await expect(header).toHaveAttribute('data-workspace-header-filter-target', 'sku')
    await rightClickHeader(page, header)
    const columnPanel = page.getByRole('dialog', { name: '列筛选', exact: true })
    await expect(columnPanel).toBeVisible()
    await columnPanel.getByRole('button', { name: '不为空', exact: true }).click()
    await columnPanel.getByRole('button', { name: '应用', exact: true }).click()
    await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')

    await page.getByRole('link', { name: '个人设置', exact: true }).click()
    await expect(page).toHaveURL(/\/settings$/)
    const settings = page.locator('.operation-settings-page')
    await expect(settings.getByRole('heading', { name: '列表操作方式', exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(settings.getByRole('heading', { name: '列表筛选与排序', exact: true })).toHaveCount(0)
    await expect(settings.getByText('筛选模式', { exact: true })).toHaveCount(0)
    await expect(settings.getByText('表头筛选排序', { exact: false })).toHaveCount(0)
    await expect(settings.getByText('多维表格筛选排序', { exact: false })).toHaveCount(0)
    await expect(settings.getByRole('radio', { name: /筛选排序/ })).toHaveCount(0)
    await page.goBack()
    await expect(header).toBeVisible()

    await rightClickHeader(page, header)
    await expect(columnPanel).toBeVisible()
    await columnPanel.getByRole('button', { name: '升序', exact: true }).click()
    await expect(page.locator('[data-workspace-sort-count]')).toHaveText('1')
    await page.locator('[data-workspace-sort-trigger]').click()
    await expect(page.getByRole('dialog', { name: '设置排序条件', exact: true }).getByRole('button', { name: '第1级排序字段', exact: true })).toHaveText('当前SKU')
    await page.keyboard.press('Escape')

    await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
    await page.locator('[data-workspace-filter-trigger]').click()
    const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(filterPanel.locator('[data-workspace-filter-row]')).toHaveCount(1)
    await expect(filterPanel.getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText('当前SKU')
    await page.keyboard.press('Escape')

    await rightClickHeader(page, header)
    await expect(columnPanel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(columnPanel).toHaveCount(0)
    await expect(header).toBeFocused()
  })

  for (const workspace of [...uiWorkspaces, { path: '/data', api: '' }]) {
    test(`${workspace.path}: 表头右键与工具栏共用筛选和排序`, async ({ page }, testInfo) => {
      test.setTimeout(90_000)
      await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1440 : 900, height: 560 })
      if (workspace.path === '/data') await setupDataRecovery(page)
      else {
        await mockUiWorkspaces(page, workspace.api)
        await page.goto(workspace.path)
      }
      const loadedRecord = page.locator('tbody').getByText(workspace.path === '/data' ? 'ZZF-0001' : 'UI-RING-001', { exact: true }).first()
      await expect(loadedRecord).toBeVisible({ timeout: 30_000 })

      const queries: string[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        const isList = workspace.api ? url.pathname === workspace.api : url.pathname.startsWith('/api/data/tables/') && url.pathname.endsWith('/records')
        if (isList) queries.push(JSON.stringify({
          filters: url.searchParams.get('columnFilters'),
          logic: url.searchParams.get('columnFilterLogic'),
          sorts: url.searchParams.get('sortRules') ?? '[]',
        }))
      })

      const field = workspace.path === '/data' ? '商品名' : 'sku'
      const fieldLabel = workspace.path === '/data' ? '商品名' : workspace.path === '/production-orders' ? '当前SKU' : 'SKU'
      const header = page.locator(`th[data-workspace-column="${field}"]`)
      await expect(header).toHaveAttribute('data-workspace-header-filter-target', field)
      await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)

      await rightClickHeader(page, header)
      const columnPanel = page.getByRole('dialog', { name: '列筛选', exact: true })
      await expect(columnPanel).toBeVisible()
      await columnPanel.getByRole('button', { name: '不为空', exact: true }).click()
      await columnPanel.getByRole('button', { name: '应用', exact: true }).click()
      await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')

      await page.locator('[data-workspace-filter-trigger]').click()
      const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
      await expect(filterPanel.locator('[data-workspace-filter-row]')).toHaveCount(1)
      await expect(filterPanel.getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText(fieldLabel)
      await page.keyboard.press('Escape')

      await page.locator('[data-workspace-sort-trigger]').click()
      const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
      for (let index = 0; index < 2; index++) await sortPanel.getByRole('button', { name: '添加排序', exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-workspace-sort-count]')).toHaveText('2')
      await expect.poll(() => querySorts(JSON.parse(queries.at(-1) || '{}').sorts).length).toBe(2)

      await rightClickHeader(page, header)
      await columnPanel.getByRole('button', { name: '降序', exact: true }).click()
      await expect(page.locator('[data-workspace-sort-count]')).toHaveText('3')
      await expect.poll(() => {
        const query = JSON.parse(queries.at(-1) || '{}')
        const sorts = querySorts(query.sorts)
        return [sorts.length, sorts[0]?.field, sorts[0]?.direction]
      }).toEqual([3, field, 'desc'])

      await expect(loadedRecord).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
      await expect(page.locator('[data-workspace-sort-count]')).toHaveText('3')
      await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)
    })
  }
})
