import { expect, test } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'

test('field configuration retains header responsibility colors through search and controls', async ({ page }) => {
  test.setTimeout(90_000)
  const f = await fixture(page, 'sales', true)
  await collapseComments(page)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '字段配置', exact: true })
  const cases = [
    { id: 'image', label: '产品图', color: 'rgb(226, 239, 255)' },
    { id: 'followerRequirements', label: '跟单生产要求', color: 'rgb(221, 243, 235)' },
    { id: 'sku', label: 'SKU', color: 'rgb(237, 240, 243)' },
  ]
  for (const { label, color } of cases) {
    await panel.getByRole('textbox', { name: '搜索字段' }).fill(label)
    const row = panel.getByRole('button', { name: '定位' + label + '列', exact: true }).locator('..')
    await expect(row).toHaveCSS('background-color', color)
    await row.hover()
    await expect(row).toHaveCSS('background-color', color)
    await row.getByRole('button', { name: '隐藏' + label, exact: true }).click()
    await expect(row.getByRole('button', { name: '显示' + label, exact: true })).toHaveAttribute('aria-pressed', 'false')
    await expect(row).toHaveCSS('background-color', color)
    await row.getByRole('button', { name: '显示' + label, exact: true }).click()
    const pin = row.getByRole('button', { name: new RegExp(`^(取消冻结|冻结)${label}列$`) })
    const wasFrozen = await pin.getAttribute('aria-pressed')
    await pin.click()
    await expect(pin).toHaveAttribute('aria-pressed', wasFrozen === 'true' ? 'false' : 'true')
    await expect(row).toHaveCSS('background-color', color)
    await row.getByRole('button', { name: `调整${label}顺序；可用上下箭头移动`, exact: true }).press('ArrowDown')
    await expect(row).toHaveCSS('background-color', color)
  }
  await panel.getByRole('textbox', { name: '搜索字段' }).fill('')
  await panel.getByRole('button', { name: '恢复默认', exact: true }).click()
  await panel.locator('[data-workspace-field="sku"]').scrollIntoViewIfNeeded()
  const box = (await panel.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await panel.screenshot({ path: test.info().outputPath('production-field-colors.png') })
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  for (const { id, color } of cases) await expect(page.locator(`th[data-workspace-column="${id}"]`)).toHaveCSS('background-color', color)
  expect(f.writes).toHaveLength(0)
})
