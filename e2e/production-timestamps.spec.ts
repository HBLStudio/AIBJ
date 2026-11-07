import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { productionFields } from '../web/src/productionWorkspaceTypes'

test('production timestamps display Beijing time, remain read-only and can be hidden after migration', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'createdAt', 'updatedAt'])
  Object.assign(f.records[0], { updatedAt: '2026-11-07T08:12:34Z' })
  await page.addInitScript((order) => {
    if (!localStorage.getItem('timestamp-layout-seeded')) {
      localStorage.setItem('aibj.production-table-columns.v2', JSON.stringify({ order, hidden: order.filter((id) => id !== 'sku') }))
      localStorage.setItem('timestamp-layout-seeded', 'true')
    }
  }, productionFields.map((field) => field.id).filter((id) => id !== 'updatedAt'))
  await page.goto('/production-orders')
  const row = page.locator('.production-workspace-table tbody tr').first()
  const created = row.locator('[data-production-field="createdAt"]')
  const updated = row.locator('[data-production-field="updatedAt"]')
  await expect(created).toHaveText('2026-10-28 09:00:00')
  await expect(updated).toHaveText('2026-11-07 16:12:34')
  await expect(page.locator('.production-workspace-table tbody tr').nth(1).locator('[data-production-field="updatedAt"]')).toHaveText('—')
  await updated.scrollIntoViewIfNeeded()
  await updated.dblclick()
  await expect(updated.locator('textarea')).toHaveAttribute('readonly', '')
  await updated.locator('textarea').press('Escape')
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('production-timestamps.png') })
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('时间')
  for (const label of ['创建时间', '最后更新时间']) {
    await expect(dialog.getByRole('button', { name: '隐藏' + label, exact: true })).toBeVisible()
  }
  await dialog.getByRole('button', { name: '隐藏最后更新时间', exact: true }).click()
  await expect(updated).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect.poll(() => f.publicColumnWrites.length).toBeGreaterThan(0)
  await page.reload()
  await expect(created).toHaveText('2026-10-28 09:00:00')
  await expect(updated).toHaveCount(0)
})
