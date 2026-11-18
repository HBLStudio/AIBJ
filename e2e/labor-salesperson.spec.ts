import { expect, test } from '@playwright/test'
import { openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

test('shows labor salesperson by default and supports filtering, sorting and column preferences', async ({ page }, testInfo) => {
  const listUrls: string[] = []
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'on-admin', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }],
  } } }))
  await page.route('**/api/labor-fee-confirmations?**', (route) => {
    listUrls.push(route.request().url())
    const base = {
      productionQuoteId: 'pq-1', feishuRecordId: null, productionRecordId: null,
      relatedQuoteId: null, sku: 'LABOR-SALES', quantity: '10', image: null,
      productionRequirements: null, supplierName: null, laborType: '原始工费',
      laborStatus: '报价处理', contractStatus: null, quoter: null, purchaser: null,
      finalAmount: null, purchaseCost: null, plateFee: null, finalPlateFee: null,
      syncStatus: 'synced', updatedAt: '2026-11-05T01:00:00.000Z',
    }
    return route.fulfill({ json: {
      records: [
        { ...base, id: 'labor-sales', salesperson: { unionId: 'on-sales', name: '业务员甲' } },
        { ...base, id: 'labor-empty', sku: 'LABOR-EMPTY', salesperson: null },
        { ...base, id: 'labor-long', sku: 'LABOR-LONG', salesperson: { unionId: 'on-long', name: `on_${'1234567890'.repeat(8)}` } },
      ], total: 3, summary: { total: 3, byStatus: { 报价处理: 3 } },
      columnFilterFields: [{ field: 'salesperson', type: 'select', options: ['业务员甲'] }],
    } })
  })
  await page.goto('/labor-fee')
  const header = page.locator('th[data-workspace-column="salesperson"]')
  await expect(header).toContainText('业务员')
  await page.locator('[data-workspace-table-scroll]').evaluate((element) => { element.scrollLeft = Math.max(0, element.scrollLeft - 140) })
  const index = await header.evaluate((element) => (element as HTMLTableCellElement).cellIndex)
  await expect(page.locator('tbody tr').nth(0).locator('td').nth(index)).toContainText('业务员甲')
  await expect(page.locator('tbody tr').nth(1).locator('td').nth(index)).toHaveText('未分配')
  const longCell = page.locator('tbody tr').nth(2).locator('td').nth(index)
  const geometry = await longCell.evaluate((cell) => {
    const badge = cell.querySelector('span[title]')!
    const name = badge.lastElementChild!
    return {
      cellRight: cell.getBoundingClientRect().right,
      badgeRight: badge.getBoundingClientRect().right,
      nameWidth: name.clientWidth,
      nameScrollWidth: name.scrollWidth,
    }
  })
  expect(geometry.badgeRight).toBeLessThanOrEqual(geometry.cellRight)
  expect(geometry.nameScrollWidth).toBeGreaterThan(geometry.nameWidth)
  await page.screenshot({ path: testInfo.outputPath('labor-salesperson.png') })

  let panel = await openWorkspaceFilterSortPanel(page)
  await panel.getByRole('button', { name: '添加条件', exact: true }).click()
  const row = panel.locator('[data-workspace-filter-row]').last()
  await row.getByRole('combobox').selectOption({ label: '业务员' })
  await row.getByText('业务员甲', { exact: true }).click()
  await row.getByRole('button', { name: '应用', exact: true }).click()
  await panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => listUrls.some((url) => new URL(url).searchParams.get('columnFilters')?.includes('salesperson'))).toBe(true)
  panel = await openWorkspaceFilterSortPanel(page)
  await panel.getByLabel('排序字段').selectOption({ label: '业务员' })
  await panel.getByRole('button', { name: '升序', exact: true }).click()
  await panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => listUrls.some((url) => new URL(url).searchParams.get('sortField') === 'salesperson')).toBe(true)

  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await page.getByRole('button', { name: '隐藏业务员', exact: true }).click()
  await expect(header).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.labor-table-columns.v2') || '{}').hidden?.includes('salesperson'))).toBe(true)
  await page.reload()
  await expect(page.getByText('LABOR-SALES', { exact: true })).toBeVisible()
  await expect(header).toHaveCount(0)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await page.getByRole('button', { name: '恢复默认', exact: true }).click()
  await expect(header).toContainText('业务员')
})
