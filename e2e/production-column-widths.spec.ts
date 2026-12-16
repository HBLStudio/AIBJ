import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

const handle = (page: Page, label: string) => page.getByRole('separator', { name: '调整' + label + '列宽', exact: true })
const header = (page: Page, field: string) => page.locator('th[data-workspace-column="' + field + '"]')
const width = async (page: Page, field: string) => (await header(page, field).boundingBox())!.width

async function dragWidth(page: Page, label: string, delta: number, cancel = false) {
  const grip = handle(page, label)
  await grip.scrollIntoViewIfNeeded()
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + delta, box.y + box.height / 2, { steps: 8 })
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
}

test('column width drag updates the header, cells and frozen offsets and survives reload', async ({ page }) => {
  const f = await fixture(page)
  const original = await width(page, 'sku')
  const imageLeft = (await cell(page, 'image').boundingBox())!.x
  await expect(handle(page, '当前SKU')).toBeVisible()
  await dragWidth(page, '当前SKU', 90)
  expect(await width(page, 'sku')).toBeCloseTo(original + 90, 0)
  expect((await cell(page, 'sku').boundingBox())!.width).toBeCloseTo(original + 90, 0)
  expect((await cell(page, 'image').boundingBox())!.x).toBeCloseTo(imageLeft + 90, 0)
  expect(f.writes).toHaveLength(0)
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
  await page.waitForTimeout(350)
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  expect(await width(page, 'sku')).toBeCloseTo(original + 90, 0)
  await handle(page, '当前SKU').dblclick()
  expect(await width(page, 'sku')).toBeCloseTo(original, 0)
})

test('column resize preserves manual drafts and cancellation restores the prior width', async ({ page }) => {
  const f = await fixture(page)
  const original = await width(page, 'sku')
  const input = await edit(page, 'businessSku')
  await input.fill('WIDTH-DRAFT')
  await dragWidth(page, '当前SKU', 65, true)
  expect(await width(page, 'sku')).toBeCloseTo(original, 0)
  expect(f.writes).toHaveLength(0)
  await handle(page, '当前SKU').focus()
  await expect(cell(page, 'businessSku')).toContainText('WIDTH-DRAFT')
  await handle(page, '当前SKU').press('ArrowRight')
  expect(await width(page, 'sku')).toBeCloseTo(original + 10, 0)
  await saveChanges(page)
  expect(f.writes).toHaveLength(1)
  expect(f.records[0].sku).toBe('WIDTH-DRAFT')
})

test('operation column is resizable and narrow widths cannot hide the resize handle', async ({ page }) => {
  await fixture(page)
  const action = handle(page, '操作')
  const initial = Number(await action.getAttribute('aria-valuenow'))
  await action.focus()
  await action.press('ArrowRight')
  await expect(action).toHaveAttribute('aria-valuenow', String(initial + 10))
  for (let n = 0; n < 4; n++) await action.press('Shift+ArrowLeft')
  await expect(action).toHaveAttribute('aria-valuemin', String(initial))
  await expect(action).toHaveAttribute('aria-valuenow', String(initial))
  await dragWidth(page, '操作', -120)
  await expect(action).toHaveAttribute('aria-valuenow', String(initial))
  expect((await page.locator('[data-production-actions]').first().boundingBox())!.width).toBeCloseTo(initial, 0)
  expect(await page.locator('[data-production-actions]').first().evaluate((td) => {
    const bounds = td.getBoundingClientRect()
    return Array.from(td.querySelectorAll('button')).every((button) => {
      const box = button.getBoundingClientRect()
      return box.left >= bounds.left && box.right <= bounds.right
    })
  })).toBe(true)
  const sku = handle(page, '当前SKU')
  await sku.focus()
  for (let n = 0; n < 5; n++) await sku.press('Shift+ArrowLeft')
  await expect(sku).toHaveAttribute('aria-valuenow', '80')
  await expect(sku).toBeVisible()
  await sku.press('ArrowRight')
  await expect(sku).toHaveAttribute('aria-valuenow', '90')
  await page.getByRole('button', { name: /^排序/ }).first().click()
  const panel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
  await panel.getByRole('button', { name: '添加排序', exact: true }).click()
  await panel.getByRole('button', { name: '第1级排序字段', exact: true }).click()
  await page.getByRole('option', { name: '当前SKU', exact: true }).click()
  await expect(panel.getByRole('button', { name: '升序' }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
})
