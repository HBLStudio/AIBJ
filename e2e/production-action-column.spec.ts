import { expect, test } from '@playwright/test'
import { cell, collapseComments, edit, fixture } from './production-table-fixture'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

test.setTimeout(60_000)

test('the production operation column stays on the right during horizontal scrolling', async ({ page }, info) => {
  const f = await fixture(page, 'sales', true)
  await collapseComments(page)
  const cells = page.locator('[data-production-actions]')
  const scroller = page.locator('.production-workspace-table').locator('..')
  await expect(cells).toHaveCount(f.records.length)
  await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toBeVisible()
  const history = cells.first().getByRole('button', { name: '单据关系与历史 ' + f.records[0].businessId, exact: true })
  for (const right of [false, true]) {
    const scrollLeft = await scroller.evaluate((node, end) => {
      node.scrollLeft = end ? node.scrollWidth : 0
      return node.scrollLeft
    }, right)
    if (right) expect(scrollLeft).toBeGreaterThan(0)
    else expect(scrollLeft).toBe(0)
    await expect(history).toBeInViewport()
    await expect.poll(() => scroller.evaluate((node) => {
      const cell = node.querySelector('[data-production-actions]')!
      return Math.abs(node.getBoundingClientRect().right - cell.getBoundingClientRect().right)
    })).toBeLessThanOrEqual(3)
  }
  await page.screenshot({ path: info.outputPath('production-sticky-actions.png') })
  expect(f.writes).toHaveLength(0)
})

test('dismissing the copy category preserves the checked production order and list draft', async ({ page }) => {
  const f = await fixture(page, 'sales', false, true, ['sku', 'orderQuantity'])
  await collapseComments(page)
  const check = page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true })
  const input = await edit(page, 'orderQuantity')
  await input.fill('42')
  await input.press('Control+Enter')
  await check.check()
  const menu = await openWorkspaceOperationMenu(page, '复制')
  await expect(menu.getByRole('menuitem', { name: '复制已选生产单', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(page.getByRole('button', { name: '复制', exact: true })).toBeFocused()
  await expect(check).toBeChecked()
  await expect(cell(page, 'orderQuantity')).toContainText('42')
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  expect(f.writes).toHaveLength(0)
})

test('a read-only user can read the production order history from the operation column', async ({ page }) => {
  const f = await fixture(page, 'workspace_reader', false, false, ['sku'])
  await collapseComments(page)
  const record = f.records[0]
  const path = '**/api/production-workspace/' + record.id + '/history?page=1'
  await page.route(path, (route) => route.fulfill({ json: { entries: [{
    id: 'assign-history', kind: 'workflow', label: '指派跟单', actorName: '测试业务员',
    createdAt: '2026-10-28T01:10:00Z', reason: null, changes: [],
  }], page: 1, hasMore: false } }))
  const controls = page.locator('[data-production-actions]').first()
  const history = controls.getByRole('button', { name: '单据关系与历史 ' + record.businessId, exact: true })
  await expect(controls.getByRole('button')).toHaveCount(1)
  const request = page.waitForRequest(path)
  await history.click()
  expect((await request).method()).toBe('GET')
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog.getByRole('button', { name: '历史记录', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByText(record.businessId, { exact: true })).toBeVisible()
  await expect(dialog.getByRole('listitem').filter({ hasText: '指派跟单' })).toContainText('测试业务员')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(history).toBeFocused()
  expect(f.writes).toHaveLength(0)
})
