import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'

for (const workspace of uiWorkspaces) {
  test(`${workspace.path}: 每页 10、50、100、500 条请求与分页显示一致`, async ({ page }, testInfo) => {
    test.setTimeout(60_000)
    await mockUiWorkspaces(page, workspace.api)
    const sizes: number[] = []
    // Reuse the business-shaped fixture, expanding only the list response.
    await page.route((url) => url.pathname === workspace.api, async (route) => {
      const url = new URL(route.request().url())
      const pageSize = Number(url.searchParams.get('pageSize') || 10)
      const current = Number(url.searchParams.get('page') || 1)
      sizes.push(pageSize)
      const sample = {
        id: 'page-record', localId: 'page-record', feishuRecordId: 'page-record', businessId: workspace.id,
        sku: 'PAGE-SKU', businessSku: 'PAGE-SKU', item: '分页验证', status: workspace.path === '/quotes' ? '业务确认' : '报价处理',
        laborStatus: '报价处理', contractStatus: '未下发', orderType: '大货', createMethod: 'manual',
        image: null, images: [], productImages: [], payload: {}, salesperson: null, handler: null,
        createdAt: '2026-11-23T00:00:00Z', updatedAt: '2026-11-23T00:00:00Z',
      }
      const total = 507
      const records = Array.from({ length: Math.min(pageSize, total - (current - 1) * pageSize) }, (_, index) => {
        const suffix = (current - 1) * pageSize + index
        return { ...sample, id: `page-${suffix}`, localId: `page-${suffix}`, feishuRecordId: `page-${suffix}`, sku: `PAGE-${suffix}`, businessId: `SC20261123${String(suffix).padStart(4, '0')}` }
      })
      return route.fulfill({ json: {
        records, quotes: records, total, page: current, pageSize,
        permissions: { actions: [], canSeeSupplier: true },
        summary: { all: total, total, byStatus: {}, businessConfirmation: total },
      } })
    })
    await page.goto(workspace.path)
    const select = page.getByRole('combobox', { name: '每页条数', exact: true })
    await expect(select).toBeVisible({ timeout: 30_000 })
    await expect(select.locator('option')).toHaveText(['10', '50', '100', '500'])
    for (const size of [10, 50, 100, 500]) {
      await select.selectOption(String(size))
      await expect.poll(() => sizes.at(-1)).toBe(size)
      await expect(select).toHaveValue(String(size))
      await expect(page.getByRole('group', { name: `第 1 / ${Math.ceil(507 / size)} 页`, exact: true })).toBeVisible()
      await expect(page.locator('[data-workspace-pagination]')).toContainText(`显示 1-${size} 条，共 507 条`)
      const bounds = (await select.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    }
    const checkLargePage = ['/production-orders', '/supplier-contracts'].includes(workspace.path)
    const checkbox = (index: number) => page.locator(`tr[data-production-record="page-${index}"] td:first-child input[type=checkbox]`)
    if (checkLargePage) {
      const queries = sizes.length
      await checkbox(0).check()
      await expect(checkbox(0)).toBeFocused()
      if (workspace.path === '/production-orders') expect(await page.locator('tbody tr[data-production-record]').count()).toBeLessThan(50)
      await page.locator('[data-workspace-table-scroll]').first().evaluate(node => {
        if (node.dataset.pageVerticalScroll === 'false') node.scrollTop = node.scrollHeight
        else window.scrollTo(0, document.body.scrollHeight)
      })
      await checkbox(499).check()
      await expect(page.locator('[data-workspace-selection-summary]')).toContainText('已选择 2 条')
      expect(sizes).toHaveLength(queries)
    }
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(page.locator('[data-workspace-pagination]')).toContainText('显示 501-507 条，共 507 条')
    if (checkLargePage) {
      await checkbox(506).check()
      await expect(page.locator('[data-workspace-selection-summary]')).toContainText('已选择 3 条（含其他页）')
      await expect(checkbox(500)).not.toBeChecked()
    }
    await page.reload()
    await expect(select).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('combobox', { name: '每页条数', exact: true })).toHaveValue('500')
    // Production clears transient paging on reload; labor's existing category
    // initialization also returns to page one. Both retain the chosen size.
    await expect(page.locator('[data-workspace-pagination]')).toContainText(['/production-orders', '/labor-fee'].includes(workspace.path) ? '显示 1-500 条，共 507 条' : '显示 501-507 条，共 507 条')
    await page.locator('[data-workspace-pagination]').screenshot({ path: testInfo.outputPath('pagination-500.png') })
    await page.screenshot({ path: testInfo.outputPath('page-size-500.png') })
  })
}
