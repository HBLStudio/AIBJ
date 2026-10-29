import { expect, test } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

const readOnlyBackground = 'rgb(241, 243, 245)'
const readOnlyHoverBackground = 'rgb(232, 238, 240)'

test('readonly production cells keep gray semantics and show hover feedback', async ({ page }, info) => {
  const f = await fixture(page, 'sales', true)
  for (const field of ['recordId', 'salesperson', 'saleExchangeRate', 'salePriceRmb', 'status', 'packagingImages', 'cadImages']) {
    await expect(cell(page, field)).toHaveCSS('background-color', readOnlyBackground)
  }
  for (const field of ['sku', 'productionRequirements', 'orderType', 'expectedQuantity', 'image', 'customerLogos', 'dxfFiles']) {
    await expect(cell(page, field)).not.toHaveCSS('background-color', readOnlyBackground)
  }
  for (const field of ['sku', 'productionRequirements', 'orderType', 'image']) {
    await expect(cell(page, field, 4)).toHaveCSS('background-color', readOnlyBackground)
  }
  await cell(page, 'sku', 4).hover()
  await expect(cell(page, 'sku', 4)).toHaveCSS('background-color', readOnlyHoverBackground)
  await page.getByRole('checkbox', { name: '选择生产单 ' + f.records[4].businessId, exact: true }).check()
  await page.mouse.move(5, 5)
  await expect(cell(page, 'sku', 4)).toHaveCSS('background-color', readOnlyBackground)
  const scroller = page.locator('table').locator('..')
  await scroller.evaluate((element) => { element.scrollLeft = element.scrollWidth })
  await expect(cell(page, 'sku', 4)).toHaveCSS('background-color', readOnlyBackground)
  await expect(cell(page, 'recordId')).toHaveCSS('background-color', readOnlyBackground)
  await scroller.evaluate((element) => { element.scrollLeft = 0 })
  await page.screenshot({ path: info.outputPath('readonly-gray-cells.png') })
  expect(f.writes).toHaveLength(0)
})

test('follower editable fields and CAD uploads keep their normal background', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  for (const field of ['sku', 'followerRequirements', 'supplier', 'quoter']) {
    await expect(cell(page, field, 5)).not.toHaveCSS('background-color', readOnlyBackground)
  }
  for (const field of ['sku', 'followerRequirements', 'supplier', 'quoter', 'image', 'cadImages']) {
    await expect(cell(page, field)).toHaveCSS('background-color', readOnlyBackground)
  }
  f.records[5].status = '待提交CAD'
  await page.reload()
  await expect(cell(page, 'cadImages', 5)).not.toHaveCSS('background-color', readOnlyBackground)
  await expect(cell(page, 'supplier', 5)).toHaveCSS('background-color', readOnlyBackground)
  expect(f.writes).toHaveLength(0)
})

test('closed orders and readonly identities show gray data cells including attachments', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  f.records[0].complete = true
  f.records[1].voided = true
  f.records[2].orderType = '样品'
  await page.reload()
  for (const row of [0, 1]) {
    for (const field of ['sku', 'productionRequirements', 'orderType', 'image', 'customerLogos', 'dxfFiles']) {
      await expect(cell(page, field, row)).toHaveCSS('background-color', readOnlyBackground)
    }
  }
  await expect(cell(page, 'needsMold', 2)).toHaveCSS('background-color', readOnlyBackground)
  await expect(cell(page, 'orderType', 2)).not.toHaveCSS('background-color', readOnlyBackground)
  await fixture(page, 'production_reader', true)
  for (const field of ['sku', 'productionRequirements', 'orderType', 'image', 'customerLogos', 'dxfFiles', 'recordId']) {
    await expect(cell(page, field)).toHaveCSS('background-color', readOnlyBackground)
  }
  await expect(page.locator('tbody [aria-label^="编辑 "], tbody [aria-label^="上传 "]')).toHaveCount(0)
})
