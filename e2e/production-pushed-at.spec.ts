import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { productionFields } from '../web/src/productionWorkspaceTypes'

test('push time migrates old layouts, displays Beijing time, is readonly and honors hiding after refresh', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'createdAt', 'updatedAt', 'pushedAt'])
  Object.assign(f.records[0], { pushedAt: '2026-11-12T02:03:04Z', updatedAt: '2026-11-12T08:00:00Z' })
  await page.addInitScript(order => {
    if (!localStorage.getItem('push-time-layout-seeded')) {
      const columns = { order, visible: ['sku', 'createdAt', 'updatedAt'], frozen: ['sku'], widths: {} }
      localStorage.setItem('aibj.production-public-columns.v1.sales', JSON.stringify({ columns, pending: true }))
      localStorage.setItem('push-time-layout-seeded', 'true')
    }
  }, productionFields.map(field => field.id).filter(id => id !== 'pushedAt'))
  await page.reload()
  const first = page.locator('.production-workspace-table tbody tr').first()
  const pushed = first.locator('[data-production-field="pushedAt"]')
  await expect(pushed).toHaveText('2026-11-12 10:03:04')
  await expect(first.locator('[data-production-field="updatedAt"]')).toHaveText('2026-11-12 16:00:00')
  await expect(page.locator('.production-workspace-table tbody tr').nth(1).locator('[data-production-field="pushedAt"]')).toHaveText('—')
  await pushed.scrollIntoViewIfNeeded()
  await pushed.dblclick()
  const viewer = pushed.locator('textarea')
  await expect(viewer).toHaveAttribute('readonly', '')
  await expect(viewer).toHaveValue('2026-11-12 10:03:04')
  await viewer.press('Escape')
  await pushed.click()
  await page.keyboard.press('Delete')
  await expect(pushed).toHaveText('2026-11-12 10:03:04')
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('production-pushed-at.png') })
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  for (const label of ['产品确认结果', '更新时间', '流程更新时间', '记录编号']) {
    await expect(dialog.getByRole('button', { name: '定位' + label + '列', exact: true })).toHaveCount(1)
  }
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('时间')
  for (const label of ['创建时间', '更新时间', '流程更新时间']) {
    await expect(dialog.getByRole('button', { name: '隐藏' + label, exact: true })).toBeVisible()
  }
  await dialog.getByRole('button', { name: '隐藏流程更新时间', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(pushed).toHaveCount(0)
  await expect.poll(() => f.publicColumns()?.visible).not.toContain('pushedAt')
  await page.reload()
  await expect(first.locator('[data-production-field="createdAt"]')).toBeVisible()
  await expect(pushed).toHaveCount(0)
})
