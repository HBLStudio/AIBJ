import { expect, test } from '@playwright/test'
import { cell, collapseComments, edit, fixture } from './production-table-fixture'

test.setTimeout(60_000)

test('action column defaults to expanded, switches all rows and remembers both choices', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, undefined, 'skip', false)
  await collapseComments(page)
  const cells = page.locator('[data-production-actions]')
  const header = page.getByRole('columnheader', { name: '操作', exact: true })
  await expect(cells).toHaveCount(6)
  for (let i = 0; i < 6; i++) {
    const buttons = cells.nth(i).getByRole('button')
    await expect(buttons.first()).toHaveAccessibleName(/^提交 /)
    await expect(buttons.nth(-2)).toHaveAccessibleName(/^查看生产单详情 /)
    await expect(buttons.last()).toHaveAccessibleName(/^单据关系与历史 /)
    await expect(buttons.last()).toBeEnabled()
  }
  await expect(page.getByRole('button', { name: '收起操作列', exact: true })).toHaveAttribute('aria-expanded', 'true')
  const expandedWidth = (await header.boundingBox())!.width
  const scroller = page.locator('.production-workspace-table').locator('..')
  for (const end of [false, true]) {
    await scroller.evaluate((node, right) => { node.scrollLeft = right ? node.scrollWidth : 0 }, end)
    for (const label of ['提交', '退回或撤回', '作废', '复制', '查看生产单详情', '单据关系与历史']) await expect(cells.first().getByRole('button', { name: new RegExp('^' + label + ' ') })).toBeVisible()
    await expect.poll(async () => { const box = await scroller.boundingBox(); const action = await cells.first().boundingBox(); return Math.abs(box!.x + box!.width - action!.x - action!.width) }).toBeLessThanOrEqual(3)
  }
  await page.screenshot({ path: info.outputPath('actions-expanded.png') })
  await page.getByRole('button', { name: '收起操作列', exact: true }).click()
  for (let i = 0; i < 6; i++) await expect(cells.nth(i).getByRole('button')).toHaveCount(3)
  const compactWidth = (await header.boundingBox())!.width
  expect(compactWidth).toBeCloseTo(124, 0)
  expect(expandedWidth).toBeGreaterThan(compactWidth)
  await expect(page.getByRole('button', { name: '展开操作列', exact: true })).toHaveAttribute('aria-expanded', 'false')
  await page.screenshot({ path: info.outputPath('actions-compact.png') })
  await page.reload()
  await expect(cells.first().getByRole('button')).toHaveCount(3)
  await page.getByRole('button', { name: '展开操作列', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: '收起操作列', exact: true })).toBeVisible()
  await expect(cells.first().getByRole('button', { name: /^复制 / })).toBeVisible()
  expect(f.writes).toHaveLength(0)
})

test('switching preserves row choices and an unsaved draft', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'orderQuantity'], 'skip', false)
  await collapseComments(page)
  const check = page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true })
  const input = await edit(page, 'orderQuantity')
  await input.fill('42')
  await input.press('Control+Enter')
  await check.check()
  await page.getByRole('button', { name: '收起操作列', exact: true }).click()
  await expect(check).toBeChecked()
  await expect(cell(page, 'orderQuantity')).toContainText('42')
  await page.getByRole('button', { name: '展开操作列', exact: true }).click()
  await expect(check).toBeChecked()
  await expect(cell(page, 'orderQuantity')).toContainText('42')
  expect(f.writes).toHaveLength(0)
})

test('compact controls retain read-only permissions and open history', async ({ page }) => {
  const f = await fixture(page, 'workspace_reader', false, false, ['sku'], 'skip', false)
  await collapseComments(page)
  await page.route('**/history?**', (route) => route.fulfill({ json: { entries: [], page: 1, hasMore: false } }))
  const controls = page.locator('[data-production-actions]').first()
  for (const label of ['提交', '退回或撤回', '作废', '复制']) await expect(controls.getByRole('button', { name: new RegExp('^' + label + ' ') })).toBeDisabled()
  await page.getByRole('button', { name: '收起操作列', exact: true }).click()
  await expect(controls.getByRole('button', { name: /^提交 / })).toBeDisabled()
  await expect(controls.getByRole('button', { name: /^查看生产单详情 / })).toBeEnabled()
  await controls.getByRole('button', { name: /^单据关系与历史 / }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '历史记录' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: '展开操作列', exact: true }).click()
  for (const label of ['提交', '退回或撤回', '作废', '复制']) await expect(controls.getByRole('button', { name: new RegExp('^' + label + ' ') })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})

test('unavailable browser storage defaults to expanded and still allows switching', async ({ page }) => {
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem
    const setItem = Storage.prototype.setItem
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('aibj.production-actions-expanded.v1:')) throw new DOMException('Storage unavailable', 'SecurityError')
      return getItem.call(this, key)
    }
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('aibj.production-actions-expanded.v1:')) throw new DOMException('Storage unavailable', 'SecurityError')
      setItem.call(this, key, value)
    }
  })
  const f = await fixture(page, 'sales', false, false, ['sku'], 'skip', false)
  const controls = page.locator('[data-production-actions]').first()
  await expect(controls.getByRole('button', { name: /^复制 / })).toBeVisible()
  await page.getByRole('button', { name: '收起操作列', exact: true }).click()
  await expect(controls.getByRole('button')).toHaveCount(3)
  await page.getByRole('button', { name: '展开操作列', exact: true }).click()
  await expect(controls.getByRole('button', { name: /^复制 / })).toBeVisible()
  await page.reload()
  await expect(controls.getByRole('button', { name: /^复制 / })).toBeVisible()
  expect(f.writes).toHaveLength(0)
})
