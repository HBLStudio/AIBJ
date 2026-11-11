import { expect, test } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'

for (const role of ['sales', 'order_follower']) test(`header colors describe field responsibility for ${role}`, async ({ page }) => {
  const f = await fixture(page, role, true)
  await collapseComments(page)
  await expect(page.getByLabel('表头颜色说明')).toHaveCount(0)
  await expect(page.getByText('可编辑字段仍受本单归属、流程阶段及账号权限限制；悬停表头查看说明。', { exact: true })).toHaveCount(0)
  const workflow = page.getByRole('group', { name: '流程状态', exact: true })
  for (const button of await workflow.getByRole('button').all()) {
    const label = (await button.innerText()).trim()
    const owner = label.startsWith('业务') ? 'sales' : label.startsWith('跟单') ? 'follower' : 'readonly'
    const color = owner === 'sales' ? 'rgb(226, 239, 255)' : owner === 'follower' ? 'rgb(221, 243, 235)' : 'rgb(237, 240, 243)'
    await expect(button).toHaveClass(new RegExp(`production-workflow-${owner}`))
    await expect(button).toHaveCSS('background-color', color)
  }
  const groups = [
    { owner: 'sales', color: 'rgb(226, 239, 255)', fields: ['image', 'mabangOrder', 'businessSku', 'handler', 'needsMold', 'customerLogos'] },
    { owner: 'follower', color: 'rgb(221, 243, 235)', fields: ['followerRequirements', 'cadImages', 'finalConfirmationImages'] },
    { owner: 'readonly', color: 'rgb(237, 240, 243)', fields: ['sku', 'status', 'salesperson', 'purchaser', 'salePriceRmb', 'sampleImages', 'moldImages', 'packagingImages', 'createdAt', 'updatedAt'] },
  ]
  for (const { owner, color, fields } of groups) for (const field of fields) {
    const header = page.locator(`th[data-workspace-column="${field}"]`)
    await expect(header).toHaveClass(new RegExp(`production-header-${owner}`))
    await expect(header).toHaveCSS('background-color', color)
  }
  const readonlyHeader = page.locator('th[data-workspace-column="status"]')
  await readonlyHeader.scrollIntoViewIfNeeded()
  await readonlyHeader.getByLabel('流程状态字段说明', { exact: true }).hover()
  await expect(page.getByRole('tooltip')).toContainText('双方均不可编辑')
  await page.keyboard.press('Escape')
  const scroller = page.locator('.production-workspace-table').locator('..')
  await scroller.evaluate((element) => { element.scrollLeft = 0 })
  await expect(page.locator('th[data-workspace-column="image"]')).toHaveCSS('background-color', 'rgb(226, 239, 255)')
  const active = workflow.getByRole('button', { name: /跟单确认供应商/ })
  await active.click()
  await expect(active).toHaveAttribute('aria-pressed', 'true')
  await expect(active).toHaveCSS('border-top-color', 'rgb(28, 101, 82)')
  const box = (await workflow.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.screenshot({ path: test.info().outputPath('production-header-colors.png') })
  expect(f.writes).toHaveLength(0)
})
