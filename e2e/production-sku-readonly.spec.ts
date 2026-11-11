import { expect, test } from '@playwright/test'
import { cell, collapseComments, edit, fixture, saveChanges } from './production-table-fixture'

for (const role of ['sales', 'order_follower', 'super_admin']) test(`dynamic SKU is readonly for ${role} and follows returned workflow values`, async ({ page }) => {
  test.setTimeout(90_000)
  const f = await fixture(page, role, false, false, ['sku', 'businessSku', 'followerSku'])
  await collapseComments(page)
  f.records[0].sku = 'BUSINESS-CURRENT'
  f.records[0].businessSku = 'BUSINESS-CURRENT'
  f.records[0].followerSku = 'FOLLOWER-HIDDEN'
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6, { timeout: 20000 })
  const target = cell(page, 'sku')
  await expect(target).toContainText('BUSINESS-CURRENT')
  await expect(target).toHaveAttribute('data-production-readonly', 'true')
  await expect(page.locator('th[data-workspace-column="sku"]')).toHaveCSS('background-color', 'rgb(237, 240, 243)')
  await target.dblclick({ position: { x: 3, y: 3 } })
  const viewer = target.getByRole('textbox', { name: /查看.*SKU/ })
  await expect(viewer).toHaveAttribute('readonly', '')
  await viewer.press('Escape')
  await target.click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Delete')
  await expect(target).toContainText('BUSINESS-CURRENT')
  await target.evaluate((element) => {
    const data = new DataTransfer()
    data.setData('text/plain', 'MUST-NOT-WRITE')
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(target).toContainText('BUSINESS-CURRENT')
  await expect(target.locator('[data-production-fill-handle]')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
  f.records[0].status = '待合同下单'
  f.records[0].sku = 'FOLLOWER-VISIBLE'
  f.records[0].followerSku = 'FOLLOWER-VISIBLE'
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6, { timeout: 20000 })
  await expect(target).toContainText('FOLLOWER-VISIBLE')
  await expect(target).toHaveAttribute('data-production-readonly', 'true')
  expect(f.writes).toHaveLength(0)
})

test('explicit business SKU remains editable and dynamic SKU updates after save', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'businessSku', 'followerSku'])
  await collapseComments(page)
  const input = await edit(page, 'businessSku')
  await input.fill('BUSINESS-NEW')
  await input.press('Enter')
  await expect(cell(page, 'sku')).toContainText(f.records[0].sku!)
  await saveChanges(page)
  await expect(cell(page, 'sku')).toContainText('BUSINESS-NEW')
  expect(f.writes).toHaveLength(1)
  expect(f.writes[0].body).toEqual({ sku: 'BUSINESS-NEW' })
})
