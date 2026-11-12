import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test('production list shows the record number label and preserves the full business number', async ({ page }, testInfo) => {
  const f = await fixture(page, 'order_follower', false, false, ['recordId', 'sampleResult', 'supplierUnitPrice'])
  const header = page.locator('th[data-workspace-column="recordId"]')
  await expect(header).toContainText('记录编号')
  for (const [field, label] of [['sampleResult', '产品确认结果'], ['supplierUnitPrice', '供应商单价（参考）']]) {
    await expect(page.locator('th[data-workspace-column="' + field + '"]')).toContainText(label)
  }
  const cell = page.locator('[data-production-field="recordId"]').first()
  await expect(cell).toHaveText(f.records[0].businessId)
  await cell.dblclick()
  await expect(cell.locator('textarea')).toHaveAttribute('readonly', '')
  await expect(cell.locator('textarea')).toHaveValue(f.records[0].businessId)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  for (const label of ['记录编号', '产品确认结果', '供应商单价（参考）']) {
    await dialog.getByRole('textbox', { name: '搜索字段' }).fill(label)
    await expect(dialog.getByRole('button', { name: '定位' + label + '列', exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await page.screenshot({ path: testInfo.outputPath('production-field-names.png') })
  expect(f.writes).toHaveLength(0)
})
