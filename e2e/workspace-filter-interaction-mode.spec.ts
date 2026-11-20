import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'
import { setupDataRecovery } from './ui-data-fixtures'

test.describe('筛选排序交互模式', () => {
  test('从右上角操作设置切换筛选排序方式并保留条件', async ({ page }) => {
    test.setTimeout(60_000)
    await fixture(page)

    const modeSwitcher = page.locator('[data-workspace-filter-interaction-mode]')
    await expect(modeSwitcher).toHaveAttribute('data-workspace-filter-interaction-mode', 'multidimensional')
    await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '排序', exact: true })).toBeVisible()
    await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)

    await page.getByRole('button', { name: '筛选', exact: true }).click()
    const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
    await expect(filterPanel).toBeVisible()
    await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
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

    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: '操作设置', exact: true }).click()
    const settings = page.locator('.operation-settings-page')
    await settings.getByRole('radio', { name: '表头筛选排序', exact: true }).check()
    await page.goBack()
    await expect(modeSwitcher).toHaveAttribute('data-workspace-filter-interaction-mode', 'header')
    await expect(page.locator('[data-workspace-filter-trigger]')).toBeVisible()
    await expect(page.locator('[data-workspace-sort-trigger]')).toBeVisible()
    expect(await page.locator('thead [data-workspace-header-filter-trigger]').count()).toBeGreaterThan(0)

    await page.getByRole('link', { name: '操作设置', exact: true }).click()
    await settings.getByRole('radio', { name: '多维表格筛选排序', exact: true }).check()
    await page.goBack()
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

  for (const workspace of [...uiWorkspaces, { path: '/data', api: '', id: 'ZZF-0001' }]) {
    test(`${workspace.path}: 模式切换只在右上角操作设置且返回保留条件`, async ({ page }, testInfo) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1440 : 900, height: 560 })
      if (workspace.path === '/data') await setupDataRecovery(page)
      else {
        await mockUiWorkspaces(page, workspace.api)
        await page.goto(workspace.path)
      }
      const loadedRecord = page.locator('tbody').getByText(workspace.path === '/data' ? workspace.id : 'UI-RING-001', { exact: true }).first()
      await expect(loadedRecord).toBeVisible({ timeout: 30_000 })
      await expect(page.getByRole('button', { name: '切换筛选和排序方式' })).toHaveCount(0)
      const queries: string[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        const isList = workspace.api ? url.pathname === workspace.api : url.pathname.startsWith('/api/data/tables/') && url.pathname.endsWith('/records')
        if (isList) queries.push(JSON.stringify({
          filters: url.searchParams.get('columnFilters'),
          logic: url.searchParams.get('columnFilterLogic'),
          sorts: url.searchParams.get('sortRules'),
        }))
      })
      await page.locator('[data-workspace-filter-trigger]').click()
      const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
      await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
      for (let index = 1; index <= 2; index++) {
        if (index === 2) await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
        await filterPanel.getByRole('button', { name: `第${index}条筛选操作`, exact: true }).click()
        await page.getByRole('option', { name: '不为空', exact: true }).click()
      }
      await filterPanel.getByRole('button', { name: '选择筛选条件关系', exact: true }).click()
      await page.keyboard.press('Escape')
      await page.locator('[data-workspace-sort-trigger]').click()
      const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
      for (let index = 0; index < 3; index++) await sortPanel.getByRole('button', { name: '添加排序', exact: true }).click()
      await page.keyboard.press('Escape')
      await expect.poll(() => {
        const query = JSON.parse(queries.at(-1) || '{}')
        return [JSON.parse(query.filters || '[]').length, query.logic, JSON.parse(query.sorts || '[]').length]
      }).toEqual([2, 'or', 3])
      await expect(loadedRecord).toBeVisible()
      await expect(page.locator('[aria-busy="true"]').filter({ has: page.locator('table') })).toHaveCount(0)
      await expect(page.locator('[data-workspace-filter-sort-summary], [data-condition-summary]')).toHaveCount(0)
      await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))))
      const appliedQuery = queries.at(-1)!
      const toolbar = page.locator('[data-workspace-condition-toolbar]')
      const before = (await toolbar.boundingBox())!
      const tableBefore = (await page.locator('thead').boundingBox())!
      const displayTrigger = page.getByRole('button', { name: '显示设置', exact: true })
      if (workspace.path !== '/data') {
        await displayTrigger.click()
        await expect(page.getByRole('dialog', { name: '列表显示设置', exact: true }).getByRole('radio', { name: /筛选排序/ })).toHaveCount(0)
        await page.keyboard.press('Escape')
      } else await expect(displayTrigger).toHaveCount(0)
      const trigger = page.getByRole('link', { name: '操作设置', exact: true })
      await trigger.click()
      const settings = page.locator('.operation-settings-page')
      await expect(settings.getByRole('heading', { name: '操作设置', exact: true })).toBeVisible({ timeout: 30_000 })
      const header = settings.getByRole('radio', { name: '表头筛选排序', exact: true })
      const multidimensional = settings.getByRole('radio', { name: '多维表格筛选排序', exact: true })
      await expect(multidimensional).toBeChecked()
      await header.check()
      await page.goBack()
      await expect(loadedRecord).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('[aria-busy="true"]').filter({ has: page.locator('table') })).toHaveCount(0)
      await expect(page.locator('thead [data-workspace-header-filter-trigger]').first()).toBeVisible()
      await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))))
      expect((await toolbar.boundingBox())!.height).toBe(before.height)
      expect(Math.abs((await page.locator('thead').boundingBox())!.y - tableBefore.y)).toBeLessThanOrEqual(1)
      await trigger.click()
      await multidimensional.check()
      await page.goBack()
      await expect(page.locator('[data-workspace-filter-count]')).toHaveText('2')
      await expect(page.locator('[data-workspace-sort-count]')).toHaveText('3')
      await page.locator('[data-workspace-filter-trigger]').click()
      await expect(filterPanel.getByRole('button', { name: '选择筛选条件关系', exact: true })).toHaveText('任一')
      await expect(filterPanel.locator('[data-workspace-filter-row]')).toHaveCount(2)
      await page.keyboard.press('Escape')
      await page.locator('[data-workspace-sort-trigger]').click()
      await expect(sortPanel.locator('[data-workspace-sort-row]')).toHaveCount(3)
      await page.keyboard.press('Escape')
      expect(queries.at(-1)).toBe(appliedQuery)
      await trigger.click()
      await header.check()
      await page.reload()
      await expect(header).toBeChecked()
      await multidimensional.check()
      await page.screenshot({ path: testInfo.outputPath('filter-mode-operation-settings.png'), fullPage: true })
      await page.goBack()
      await expect(page.locator('thead [data-workspace-header-filter-trigger]')).toHaveCount(0)
      await expect(page.locator('[data-workspace-filter-trigger]')).toBeVisible({ timeout: 30_000 })
    })
  }
})
