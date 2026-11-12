import { expect, test } from '@playwright/test'
import { cell, collapseComments, fixture } from './production-table-fixture'

test('production-only SKU comparison uses colored content tags without prefixes and wraps within the chosen row height', async ({ page }) => {
  const f = await fixture(page, 'super_admin', false, false, ['sku', 'businessSku', 'followerSku'])
  Object.assign(f.records[0], { businessSku: 'SFKR251-G-1.5-18K-012345', followerSku: 'GHE758-18K-0123456789', sku: 'GHE758-18K-0123456789' })
  Object.assign(f.records[1], { businessSku: null, followerSku: '0', sku: '0', rowHeight: 56 })
  Object.assign(f.records[2], { businessSku: '长业务编码-0123456789-ABCDEFGHIJKLMN', followerSku: '长跟单编码-0123456789-ABCDEFGHIJKLMN', rowHeight: 120 })
  await page.reload()
  await collapseComments(page)
  const sku = cell(page, 'sku')
  await expect(sku.locator('[data-production-sku-owner]')).toHaveText(['SFKR251-G-1.5-18K-012345', 'GHE758-18K-0123456789'])
  await expect(sku.locator('[data-production-sku-owner="business"]')).toHaveCSS('color', 'rgb(33, 79, 131)')
  await expect(sku.locator('[data-production-sku-owner="follower"]')).toHaveCSS('color', 'rgb(28, 101, 82)')
  await expect(sku.locator('[data-production-sku-owner="business"]')).toHaveCSS('background-color', 'rgb(226, 239, 255)')
  await expect(sku.locator('[data-production-sku-owner="follower"]')).toHaveCSS('background-color', 'rgb(221, 243, 235)')
  const lines = sku.locator('[data-production-sku-line]')
  await expect(lines).toHaveText(['SFKR251-G-1.5-18K-012345', 'GHE758-18K-0123456789'])
  for (const line of await lines.all()) {
    await expect(line).toHaveCSS('white-space', 'pre-wrap')
    expect((await line.boundingBox())!.height).toBeGreaterThanOrEqual(32)
  }
  for (const index of [0, 1, 2]) {
    const target = cell(page, 'sku', index)
    const bounds = (await target.boundingBox())!
    for (const line of await target.locator('[data-production-sku-line]').all()) {
      const box = (await line.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(bounds.y)
      expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height)
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width)
    }
  }
  await expect(cell(page, 'sku', 1).locator('[data-production-sku-line]')).toHaveText(['—', '0'])
  await sku.dblclick({ position: { x: 3, y: 3 } })
  await expect(sku.getByRole('textbox')).toHaveValue('SFKR251-G-1.5-18K-012345\nGHE758-18K-0123456789')
  await sku.getByRole('textbox').press('Escape')
  await page.screenshot({ path: `.tmp/production-sku-wrap-${test.info().project.name}.png`, fullPage: false })
  expect(f.writes).toHaveLength(0)
})

test('SKU shows business then masked follower; separate column explains waiting and readonly viewer agrees', async ({ page }) => {
  test.setTimeout(90_000)
  const f = await fixture(page, 'sales', false, false, ['sku', 'businessSku', 'followerSku'])
  Object.assign(f.records[0], { businessSku: 'BUSINESS-01', sku: 'BUSINESS-01', followerSku: null, followerSkuHidden: true })
  Object.assign(f.records[1], { businessSku: '0', sku: '0', followerSku: null, followerSkuHidden: false })
  await page.reload()
  await collapseComments(page)
  const sku = cell(page, 'sku')
  await expect(sku.locator('[data-production-sku-line]')).toHaveText(['BUSINESS-01', '******'])
  const lines = await sku.locator('[data-production-sku-line]').evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().top))
  expect(lines[1]).toBeGreaterThan(lines[0])
  const follower = cell(page, 'followerSku')
  await expect(follower).toContainText('******')
  const hint = follower.getByText('待下单后显示', { exact: true })
  await expect(hint).toHaveCSS('color', 'rgb(185, 28, 28)')
  await expect(cell(page, 'sku', 1).locator('[data-production-sku-line]')).toHaveText(['0', '—'])
  await expect(cell(page, 'followerSku', 1)).toHaveText('—')
  await expect(cell(page, 'followerSku', 1).getByText('待下单后显示')).toHaveCount(0)
  await sku.dblclick({ position: { x: 3, y: 3 } })
  await expect(sku.getByRole('textbox')).toHaveValue('BUSINESS-01\n******')
  await sku.getByRole('textbox').press('Escape')
  await follower.dblclick({ position: { x: 3, y: 3 } })
  await expect(follower.getByRole('textbox')).toHaveValue('******\n待下单后显示')
  await follower.getByRole('textbox').press('Escape')
  const emptyFollower = cell(page, 'followerSku', 1)
  await emptyFollower.dblclick({ position: { x: 3, y: 3 } })
  await expect(emptyFollower.getByRole('textbox')).toHaveValue('—')
  await emptyFollower.getByRole('textbox').press('Escape')
  await page.screenshot({ path: `.tmp/production-sku-display-${test.info().project.name}.png`, fullPage: false })
  expect(f.writes).toHaveLength(0)

  Object.assign(f.records[0], { sku: 'FOLLOWER-01', followerSku: 'FOLLOWER-01', followerSkuHidden: false, orderStatus: '已下发' })
  await page.reload()
  await expect(sku.locator('[data-production-sku-line]')).toHaveText(['BUSINESS-01', 'FOLLOWER-01'])
  await expect(follower).toHaveText('FOLLOWER-01')
  await expect(page.getByText('待下单后显示')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

for (const role of ['order_follower', 'super_admin', 'sales']) test(`authorized follower SKU remains visible before ordering: ${role}`, async ({ page }) => {
  test.setTimeout(90_000)
  const f = await fixture(page, role, false, false, ['sku', 'businessSku', 'followerSku'])
  Object.assign(f.records[0], {
    sku: 'FOLLOWER-01', businessSku: 'BUSINESS-01', followerSku: 'FOLLOWER-01', followerSkuHidden: false,
    ...(role === 'sales' ? { handler: f.records[0].salesperson, sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: [] } } : {}),
  })
  await page.reload()
  await collapseComments(page)
  await expect(cell(page, 'sku').locator('[data-production-sku-line]')).toHaveText(['BUSINESS-01', 'FOLLOWER-01'])
  await expect(cell(page, 'followerSku')).toHaveText('FOLLOWER-01')
  await expect(page.getByText('待下单后显示')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})
