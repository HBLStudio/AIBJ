import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  await page.addInitScript(() => {
    localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ listPageVerticalScroll: false }))
    localStorage.setItem('aibj.production-table-widths.v1:sales', JSON.stringify({ sku: 140, image: 154, mabangOrder: 160, productionRequirements: 270 }))
  })
})

async function boundaries(page: Page) {
  return page.locator('.production-workspace-table').evaluate((table) => Array.from(table.querySelectorAll<HTMLElement>('thead [data-column-resize]')).map((grip) => {
    const field = grip.dataset.columnResize!
    const header = grip.closest('th')!.getBoundingClientRect()
    const body = table.querySelector<HTMLElement>(field === '__actions' ? 'tbody [data-production-actions]' : 'tbody [data-production-field="' + field + '"]')!.getBoundingClientRect()
    const line = grip.querySelector('span')!.getBoundingClientRect()
    return { field, headerRight: header.right, bodyRight: body.right, dividerRight: line.right, delta: line.right - body.right, gripWidth: grip.getBoundingClientRect().width, lineWidth: line.width }
  }))
}

async function checkBoundaries(page: Page, name: string) {
  const values = await boundaries(page)
  await test.info().attach(name + '-coordinates', { body: JSON.stringify(values, null, 2), contentType: 'application/json' })
  const box = (await page.locator('.production-workspace-table').locator('..').boundingBox())!
  await page.screenshot({ path: test.info().outputPath(name + '.png'), clip: { x: box.x, y: box.y, width: box.width, height: Math.min(160, box.height) } })
  expect(values.filter((item) => Math.abs(item.delta) > 0.1 || Math.abs(item.headerRight - item.bodyRight) > 0.1)).toEqual([])
  expect(values.every((item) => item.gripWidth === 8 && item.lineWidth === 1)).toBe(true)
}

test('visible header divider lines align with body column borders before and after scrolling', async ({ page }) => {
  const f = await fixture(page)
  f.records.forEach((record) => { record.rowHeight = 120 })
  await page.reload()
  await checkBoundaries(page, 'initial-boundaries')
  for (const left of [180, 350]) {
    await page.locator('.production-workspace-table').locator('..').evaluate((node, x) => { node.scrollLeft = x; node.scrollTop = 120 }, left)
    await checkBoundaries(page, 'scrolled-' + left)
  }
  expect(f.writes).toHaveLength(0)
})

test('resizing frozen and normal columns preserves visible divider alignment', async ({ page }) => {
  const f = await fixture(page)
  for (const label of ['SKU', '产品图', '马帮单号']) {
    const grip = page.getByRole('separator', { name: '调整' + label + '列宽', exact: true })
    await grip.focus()
    await grip.press('ArrowRight')
  }
  await checkBoundaries(page, 'resized-boundaries')
  await page.locator('.production-workspace-table').locator('..').evaluate((node) => { node.scrollLeft = 350 })
  await checkBoundaries(page, 'resized-scrolled-boundaries')
  expect(f.writes).toHaveLength(0)
})
