import { expect, test, type Locator, type Page } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

async function dragText(page: Page, target: Locator, text: string, start: number, end: number) {
  const points = await target.evaluate((element, args) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) if (node.textContent === args.text) break
    if (!node) throw new Error('Expected visible text')
    const first = document.createRange(); first.setStart(node, args.start); first.setEnd(node, args.start + 1)
    const last = document.createRange(); last.setStart(node, args.end - 1); last.setEnd(node, args.end)
    const a = first.getBoundingClientRect(); const b = last.getBoundingClientRect()
    return { start: { x: a.left + 0.5, y: a.top + a.height / 2 }, end: { x: b.right - 0.5, y: b.top + b.height / 2 } }
  }, { text, start, end })
  await page.mouse.move(points.start.x, points.start.y)
  await page.mouse.down()
  await page.mouse.move(points.end.x, points.end.y, { steps: 12 })
  await page.mouse.up()
}

test('readonly cells show no lock icon or visible view button', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['supplier', 'status', 'salesperson', 'mabangOrder'])
  f.records[0].supplier = '军盛纯银'
  await page.reload()
  for (const field of ['supplier', 'status', 'salesperson']) {
    await expect(cell(page, field)).toBeVisible()
    await expect(cell(page, field).locator('.lucide-lock-keyhole')).toHaveCount(0)
    await expect(cell(page, field).getByRole('button', { name: /^查看 / })).toHaveCount(0)
  }
  expect(f.writes).toHaveLength(0)
})

test('visible readonly supplier text can be dragged and copied directly without opening a viewer', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const f = await fixture(page, 'order_follower', false, false, ['supplier', 'mabangOrder'])
  f.records[0].supplier = '军盛纯银'
  await page.reload()
  const target = cell(page, 'supplier')
  await dragText(page, target, '军盛纯银', 0, 2)
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('军盛')
  await page.keyboard.press('Control+c')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('军盛')
  await expect(target.locator('textarea')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath('direct-readonly-substring.png') })
})

test('readonly role can drag digits directly and double click still opens the complete clipped value', async ({ page }) => {
  const f = await fixture(page, 'production_reader', false, false, ['mabangOrder', 'productionRequirements'])
  f.records[0].mabangOrder = '123456'
  f.records[0].productionRequirements = '超长业务生产要求。'.repeat(40)
  await page.reload()
  await dragText(page, cell(page, 'mabangOrder'), '123456', 2, 4)
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('34')
  const target = cell(page, 'productionRequirements')
  await target.dblclick({ position: { x: 18, y: 28 } })
  const viewer = target.locator('textarea[readonly]')
  await expect(viewer).toHaveValue(f.records[0].productionRequirements)
  await viewer.press('Escape')
  await expect(viewer).toHaveCount(0)
  await target.press('F2')
  await expect(viewer).toBeFocused()
  await viewer.press('Escape')
  await target.press('Enter')
  await expect(viewer).toBeFocused()
  expect(f.writes).toHaveLength(0)
})

test('readonly cell margins and Shift still select a grid rectangle and copy whole cells', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const f = await fixture(page, 'production_reader', false, false, ['mabangOrder', 'productionRequirements'])
  f.records[0].mabangOrder = '123456'; f.records[1].mabangOrder = 'second'
  await page.reload()
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await cell(page, 'mabangOrder', 1).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await expect(page.locator('td[data-production-range-selected="true"]')).toHaveCount(2)
  await page.keyboard.press('Control+c')
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'))).toBe('123456\nsecond')
  await page.keyboard.press('Delete')
  await expect(cell(page, 'mabangOrder')).toHaveText('123456')
  expect(f.writes).toHaveLength(0)
})
