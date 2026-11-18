import { expect, test, type Locator, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { mockUiWorkspaces, uiAuditQuote } from './ui-workspace-fixtures'
import { openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

const appHeader = (page: Page) => page.locator('main > header')

async function expectPinned(page: Page, header: Locator, checkHit = true) {
  await expect.poll(async () => {
    const bar = (await appHeader(page).boundingBox())!
    return Math.abs((await header.boundingBox())!.y - bar.y - bar.height)
  }).toBeLessThanOrEqual(1)
  if (checkHit) expect(await header.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })).toBe(true)
}

test('production page scrolling pins real column headers and preserves horizontal alignment and filters', async ({ page }) => {
  const f = await fixture(page)
  f.records.forEach((record) => { record.rowHeight = 200 })
  await page.reload()
  const table = page.locator('.production-workspace-table')
  const header = table.locator('th[data-workspace-column="sku"]')
  const originalTop = (await header.boundingBox())!.y
  await page.evaluate(() => window.scrollTo(0, 430))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await expectPinned(page, header)
  const covered = await table.locator('thead th').evaluateAll((headers) => headers.filter((element) => {
    const box = element.getBoundingClientRect()
    const viewport = element.closest('table')!.parentElement!.getBoundingClientRect()
    if (box.left < viewport.left || box.right > viewport.right) return false
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('thead') !== element.closest('thead')
  }).map((element) => element.textContent))
  expect(covered).toEqual([])
  await table.locator('..').evaluate((element) => { element.scrollLeft = 360 })
  await expectPinned(page, header, false)
  await expect.poll(async () => Math.abs((await table.locator('th[data-workspace-column="productionRequirements"]').boundingBox())!.y - (await header.boundingBox())!.y)).toBeLessThanOrEqual(1)
  const frozenHeader = table.locator('thead th[data-workspace-column="image"]')
  expect((await frozenHeader.boundingBox())!.x).toBeCloseTo((await table.locator('tbody tr').nth(3).locator('[data-production-field="image"]').boundingBox())!.x, 0)
  await table.locator('..').evaluate((element) => { element.scrollLeft = 0 })
  const grip = frozenHeader.getByRole('separator', { name: '调整产品图列宽', exact: true })
  const gripBox = (await grip.boundingBox())!
  const originalWidth = (await frozenHeader.boundingBox())!.width
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(gripBox.x + gripBox.width / 2 + 24, gripBox.y + gripBox.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await frozenHeader.boundingBox())!.width).toBeCloseTo(originalWidth + 24, 0)
  await expectPinned(page, frozenHeader)
  const filterPanel = await openWorkspaceFilterSortPanel(page)
  await expect(filterPanel.getByRole('button', { name: '添加条件', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: test.info().outputPath('production-page-frozen-header.png') })
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(async () => (await header.boundingBox())!.y).toBeCloseTo(originalTop, 0)
  expect(f.writes).toEqual([])
})

test('page headers release at the table bottom, update after resizing and reset when scroll mode changes', async ({ page }) => {
  const f = await fixture(page)
  f.records.forEach((record) => { record.rowHeight = 200 })
  await page.reload()
  const table = page.locator('.production-workspace-table')
  const head = table.locator('thead')
  const header = table.locator('th[data-workspace-column="sku"]')
  await expect(table.locator('tbody tr')).toHaveCount(6)
  await expect(table.locator('tbody tr').first()).toHaveCSS('height', '200px')
  await page.evaluate(() => {
    const spacer = document.createElement('div')
    spacer.style.height = '1000px'
    spacer.setAttribute('data-test-footer', '')
    document.querySelector('[data-app-page-shell]')!.append(spacer)
  })
  await page.evaluate(() => window.scrollTo(0, 430))
  await expectPinned(page, header)
  await page.locator('.production-workbench-controls').evaluate((controls) => {
    const status = document.createElement('div')
    status.dataset.testTableStatus = ''
    status.style.height = '32px'
    controls.append(status)
  })
  await expectPinned(page, header)
  await page.locator('[data-test-table-status]').evaluate((status) => status.remove())
  await expectPinned(page, header)
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 740 })
  await expectPinned(page, header)
  await table.evaluate((element) => window.scrollTo(0, element.getBoundingClientRect().bottom + window.scrollY - 60))
  await expect.poll(async () => {
    const h = (await header.boundingBox())!
    const t = (await table.boundingBox())!
    return Math.abs(h.y + h.height - t.y - t.height)
  }).toBeLessThanOrEqual(1)
  expect((await header.boundingBox())!.y).toBeLessThan(69)

  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('[data-test-footer]')!.remove() })
  await page.getByRole('button', { name: '显示设置', exact: true }).click()
  await page.getByRole('radio', { name: '列表', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(head).not.toHaveAttribute('style', /--workspace-page-header-offset/)
  await expect(header).toHaveCSS('transform', 'none')
  const top = (await header.boundingBox())!.y
  await table.locator('..').evaluate((element) => { element.scrollTop = 200 })
  await expect.poll(async () => (await header.boundingBox())!.y).toBeCloseTo(top, 0)

  await page.getByRole('button', { name: '显示设置', exact: true }).click()
  await page.getByRole('radio', { name: '整页', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect.poll(async () => head.getAttribute('style')).toContain('--workspace-page-header-offset: 0px')
  await page.evaluate(() => window.scrollTo(0, 430))
  await expectPinned(page, header)
})

for (const [path, api] of [
  ['/quotes', '/api/quotes'],
  ['/labor-fee', '/api/labor-fee-confirmations'],
  ['/supplier-contracts', '/api/supplier-contracts'],
]) {
  test(`${path} pins page headers with both horizontal scrollbar positions`, async ({ page }) => {
    const state = await mockUiWorkspaces(page, api)
    const records = Array.from({ length: 20 }, (_, index) => ({
      ...uiAuditQuote, id: `header-${index}`, localId: `header-${index}`, feishuRecordId: `header-${index}`,
      businessId: `HEADER-${index}`, quantity: '12', supplierName: '表头测试供应商',
      laborStatus: '报价处理', contractStatus: '未下发', laborType: '原始工费',
      quoter: null, purchaser: null, finalAmount: 20, purchaseCost: 10, finalPlateFee: 0,
      syncStatus: 'synced', updatedAt: uiAuditQuote.submittedAt,
    }))
    await page.route(`**${api}?*`, (route) => route.fulfill({ json: {
      quotes: records, records, page: 1, pageSize: 20, total: 20,
      summary: { all: 20, total: 20, businessConfirmation: 20, byStatus: { 报价处理: 20, 未下发: 20 } },
    } }))
    await page.goto(path)
    const viewport = page.locator('[data-workspace-table-scroll]')
    const table = viewport.locator('table')
    const header = table.locator('thead th').nth(1)
    await expect(table.locator('tbody tr').first()).toBeVisible()
    for (const position of ['底部', '顶部']) {
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.getByRole('button', { name: '显示设置', exact: true }).click()
      await page.getByRole('radio', { name: position, exact: true }).check()
      await page.keyboard.press('Escape')
      await page.evaluate(() => window.scrollTo(0, 440))
      await expectPinned(page, header)
      const originalLeft = (await header.boundingBox())!.x
      await viewport.evaluate((element) => { element.scrollLeft = 300 })
      await expectPinned(page, header)
      expect((await header.boundingBox())!.x).toBeCloseTo(originalLeft, 0)
      const ordinaryHeader = table.locator('thead th[data-workspace-column]').last()
      await expect.poll(async () => Math.abs((await ordinaryHeader.boundingBox())!.y - (await header.boundingBox())!.y)).toBeLessThanOrEqual(1)
      await viewport.evaluate((element) => { element.scrollLeft = 0 })
    }
    await page.screenshot({ path: test.info().outputPath('page-frozen-header.png') })
    expect(state.writes).toEqual([])
  })
}
