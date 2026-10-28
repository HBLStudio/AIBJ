import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test('production action column remains visible at both horizontal scroll ends', async ({ page }, info) => {
  await fixture(page)
  await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toBeVisible()
  await expect(page.locator('[data-production-actions]')).toHaveCount(6)
  const action = page.locator('[data-production-actions]').first()
  const scroller = page.locator('table').locator('..')
  for (const end of [false, true]) {
    await scroller.evaluate((node, right) => { node.scrollLeft = right ? node.scrollWidth : 0 }, end)
    await expect(action.getByRole('button', { name: /^查看详情 / })).toBeVisible()
    await expect.poll(async () => {
      const box = await scroller.boundingBox()
      const button = await action.boundingBox()
      return Math.abs(box!.x + box!.width - button!.x - button!.width)
    }).toBeLessThanOrEqual(3)
  }
  await page.screenshot({ path: resolve('logs/production-actions-preview-20261028-' + info.project.name + '.png') })
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: '操作', exact: true })).toHaveCount(0)
})

test('detail action opens the correct record without writing data', async ({ page }) => {
  const f = await fixture(page)
  await page.evaluate(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ selectOnlyFromCheckboxColumn: false })))
  await page.reload()
  await page.getByRole('button', { name: '查看详情 ' + f.records[1].businessId, exact: true }).click()
  await expect(page).toHaveURL(new RegExp('/production-orders/' + f.records[1].businessId + '$'))
  expect(f.writes).toHaveLength(0)
})

test('detail action keeps a rejected cell draft on the current page', async ({ page }) => {
  const f = await fixture(page)
  const input = await edit(page, 'orderQuantity')
  await input.fill('-1')
  await input.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert').filter({ hasText: '有效数字' })).toBeVisible()
  await page.getByRole('button', { name: '查看详情 ' + f.records[0].businessId, exact: true }).click()
  await expect(page).toHaveURL(new RegExp('/production-orders$'))
  await expect(page.getByRole('alert').filter({ hasText: '请先完成当前保存' })).toBeVisible()
  await expect(cell(page, 'orderQuantity')).toContainText('-1')
  expect(f.writes).toHaveLength(0)
  await page.getByRole('button', { name: '取消修改', exact: true }).click()
})
