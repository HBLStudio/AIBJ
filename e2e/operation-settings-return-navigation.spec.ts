import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { dataCategory, setupDataRecovery } from './ui-data-fixtures'

test('操作设置返回后仍可切换数据管理首张表', async ({ page }) => {
  test.setTimeout(60_000)
  await setupDataRecovery(page)
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: {
    tables: ['链条表', dataCategory].map((category) => ({
      category, idField: '编号', total: 1, pending: 0,
      permissions: { canRead: true, canEdit: true, canManage: false },
    })),
  } }))
  await page.goto('/data?table=' + encodeURIComponent(dataCategory))
  await expect(page.locator('[data-workspace-cell][data-column="商品名"]')).toHaveText('已有淡水珠', { timeout: 30_000 })
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  await page.getByRole('radio', { name: '表头筛选排序', exact: true }).check()
  await page.goBack()
  await expect(page.getByRole('heading', { name: dataCategory, exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^链条表/ }).click()
  await expect(page.getByRole('heading', { name: '链条表', exact: true })).toBeVisible()
})

test('操作设置中进入明确的新生产查询时不沿用旧条件', async ({ page }) => {
  test.setTimeout(60_000)
  await fixture(page)
  const search = page.getByRole('textbox', { name: '搜索', exact: true })
  await search.fill('PREVIOUS-QUERY')
  await search.press('Tab')
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  await expect(page.getByRole('heading', { name: '操作设置', exact: true })).toBeVisible()
  // Exercise the new SPA route used by a notification, without reloading the
  // document (a reload would discard the old in-memory snapshot).
  await page.evaluate(() => {
    window.history.pushState({}, '', '/production-orders?query=NOTICE-TARGET')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(search).toHaveValue('NOTICE-TARGET', { timeout: 30_000 })
})
