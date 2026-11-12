import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test('conditions stay left of search without moving the table, with bounded summaries and a complete overflow panel', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  const f = await fixture(page)
  const head = page.locator('.production-workspace-table thead')
  const baseline = (await head.boundingBox())!.y
  const conditions = page.getByRole('group', { name: '已应用筛选和排序', exact: true })
  await expect(conditions).toContainText('暂无筛选或排序')
  const emptyBox = (await conditions.boundingBox())!
  const searchBox = (await page.getByRole('textbox', { name: '搜索', exact: true }).boundingBox())!
  expect(emptyBox.x + emptyBox.width).toBeLessThan(searchBox.x)
  const filters = [
    { field: 'image', values: [], empty: 'not_empty' },
    { field: 'mabangOrder', values: ['很长的马帮单号筛选条件'.repeat(15)] },
    { field: 'style', values: ['耳夹'] },
    { field: 'material', values: ['S925'] },
    { field: 'remark', values: ['文字0'] },
  ]
  const params = new URLSearchParams({ columnFilters: JSON.stringify(filters), sortField: 'createdAt', sortDirection: 'desc' })
  await page.goto('/production-orders?' + params)
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await expect(conditions).toContainText('产品图：不为空')
  expect((await head.boundingBox())!.y).toBe(baseline)
  expect((await conditions.boundingBox())!.height).toBe(emptyBox.height)
  expect((await conditions.boundingBox())!.width).toBe(emptyBox.width)
  expect(await conditions.locator('[data-condition-summary]').count()).toBe(info.project.name === 'desktop' ? 2 : 1)
  await page.screenshot({ path: info.outputPath('production-toolbar-conditions.png') })
  const more = conditions.getByRole('button', { name: /查看全部6项条件/ })
  await more.click()
  const panel = page.getByRole('dialog', { name: '筛选和排序条件', exact: true })
  await expect(panel).toContainText('创建时间：降序')
  await expect(panel).toContainText('马帮单号：' + filters[1].values[0])
  expect((await head.boundingBox())!.y).toBe(baseline)
  const panelBox = (await panel.boundingBox())!
  expect(panelBox.x).toBeGreaterThanOrEqual(0)
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.screenshot({ path: info.outputPath('production-toolbar-overflow.png') })
  await panel.getByRole('button', { name: '清除创建时间排序', exact: true }).click()
  await expect(panel).not.toContainText('创建时间：降序')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(conditions.getByRole('button', { name: /查看全部5项条件/ })).toBeFocused()
  await conditions.getByRole('button', { name: /查看全部5项条件/ }).click()
  await page.getByRole('textbox', { name: '搜索', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await conditions.getByRole('button', { name: /查看全部5项条件/ }).click()
  await panel.getByRole('button', { name: '清除全部', exact: true }).click()
  await expect(conditions).toContainText('暂无筛选或排序')
  expect((await head.boundingBox())!.y).toBe(baseline)
  await page.screenshot({ path: info.outputPath('production-toolbar-empty.png') })
  await page.goto('/production-orders?sortField=createdAt&sortDirection=desc')
  await expect(conditions).toContainText('创建时间：降序')
  await conditions.getByRole('button', { name: '清除创建时间排序', exact: true }).click()
  await expect(conditions).toContainText('暂无筛选或排序')
  await page.goto('/production-orders?columnFilters=' + encodeURIComponent(JSON.stringify([filters[0]])))
  await expect(conditions).toContainText('产品图：不为空')
  await conditions.getByRole('button', { name: '清除产品图：不为空', exact: true }).click()
  await expect(conditions).toContainText('暂无筛选或排序')
  expect(f.writes).toHaveLength(0)
})
