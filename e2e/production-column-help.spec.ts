import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { openWorkspaceFieldFilter } from './workspace-condition-assertions'

test('production header help shows only three compact visual groups without changing data', async ({ page }) => {
  const f = await fixture(page)
  const label = page.getByLabel('SKU字段说明', { exact: true })
  await label.hover()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toBeVisible()
  for (const text of ['字段含义', '谁可编辑', '可编辑状态', '按当前状态', '列表只读']) await expect(tooltip).toContainText(text)
  await expect(tooltip.locator('dt')).toHaveText(['字段含义', '谁可编辑', '可编辑状态'])
  for (const text of ['取值说明', '阅读权限', '当前身份', 'Ctrl+C', '服务端']) await expect(tooltip).not.toContainText(text)
  await expect(tooltip.locator('svg')).toHaveCount(4)
  await tooltip.hover()
  await expect(tooltip).toBeVisible()
  const box = (await tooltip.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  expect(box.height).toBeLessThan(360)
  expect(await tooltip.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('production-column-help.png') })
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)
  await label.focus()
  await expect(tooltip).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(tooltip).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('header help preserves column selection and resize while filters stay in the toolbar', async ({ page }) => {
  const f = await fixture(page)
  const label = page.getByLabel('SKU字段说明', { exact: true })
  const header = page.locator('th[data-workspace-column="sku"]')
  await label.hover()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await label.click()
  await expect(page.locator('[data-production-field="sku"][data-production-range-selected="true"]')).toHaveCount(6)
  await expect(page.locator('[data-production-field="image"][data-production-range-selected="true"]')).toHaveCount(0)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  const copied = await page.locator('table').evaluate((table) => {
    const data = new DataTransfer()
    table.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
    return data.getData('text/plain')
  })
  expect(copied.split('\n')).toEqual(f.records.map((record) => record.sku))
  await expect(header.getByRole('button', { name: '筛选SKU', exact: true })).toHaveCount(0)
  const opened = await openWorkspaceFieldFilter(page, 'SKU')
  await expect(opened.row.getByRole('textbox', { name: '包含文本', exact: true })).toBeVisible()
  await opened.panel.getByRole('button', { name: '取消', exact: true }).click()
  const handle = page.getByRole('separator', { name: '调整SKU列宽', exact: true })
  const width = Number(await handle.getAttribute('aria-valuenow'))
  await handle.focus()
  await handle.press('ArrowRight')
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 10))
  expect(f.writes).toHaveLength(0)
})

test('offscreen columns show readable help within the viewport and dismiss on table scroll', async ({ page }) => {
  await fixture(page, 'order_follower', true)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  if (await drawer.isVisible()) await drawer.getByRole('button', { name: '收起评论区' }).click()
  const label = page.getByLabel('记录编号字段说明', { exact: true })
  await label.scrollIntoViewIfNeeded()
  await label.focus()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('列表只读')
  const box = (await tooltip.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.locator('table').locator('..').evaluate((element) => { element.scrollLeft = 0 })
  await expect(tooltip).toHaveCount(0)
})

test('editable field cards show owners and actual stage differences as badges', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const cases = [
    { label: '马帮单号', expected: ['本单业务负责人', '超级管理员', '全部状态（含结束）'], absent: ['通常', '本人兼任业务与跟单'] },
    { label: 'CAD图', expected: ['本单跟单员', '跟单提交CAD图', '业务确认CAD图', '跟单确认供应商'], absent: ['仅大货'] },
    { label: '跟单生产要求', expected: ['本单跟单员', '跟单提交CAD图', '业务确认CAD图', '跟单确认供应商'], absent: ['全部状态'] },
    { label: '供应商', expected: ['本单跟单员', '跟单确认供应商', '无关联合同', '关联工费无冲突'], absent: ['跟单提交CAD图'] },
    { label: '最终确认图片', expected: ['本单跟单员', '全部状态（含结束）'], absent: ['通常', '本人兼任业务与跟单'] },
    { label: '需要确认版种', expected: ['本单业务负责人', '业务指派跟单', '仅大货'], absent: ['跟单提交CAD图'] },
  ]
  for (const { label, expected, absent } of cases) {
    await page.mouse.move(0, 0)
    const trigger = page.getByLabel(label + '字段说明', { exact: true })
    await trigger.scrollIntoViewIfNeeded()
    await trigger.focus()
    const tooltip = page.getByRole('tooltip')
    await expect(tooltip).toBeVisible()
    await tooltip.hover()
    for (const text of expected) await expect(tooltip).toContainText(text)
    for (const text of absent) await expect(tooltip).not.toContainText(text)
    for (const text of ['本人兼任业务与跟单', '未结束阶段', '通常（未结束）']) await expect(tooltip).not.toContainText(text)
    await expect(tooltip.locator('[data-help-badge]').first()).toBeVisible()
    const box = (await tooltip.boundingBox())!
    expect(box.height).toBeLessThan(440)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    const anchor = (await trigger.boundingBox())!
    expect(box.x + box.width <= anchor.x || box.x >= anchor.x + anchor.width || box.y + box.height <= anchor.y || box.y >= anchor.y + anchor.height).toBe(true)
    expect(await tooltip.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
    if (['马帮单号', '供应商', '跟单生产要求'].includes(label)) await tooltip.screenshot({ path: test.info().outputPath(label + '-compact-help.png') })
    await trigger.click()
    await expect(tooltip).toHaveCount(0)
  }
  expect(f.writes).toHaveLength(0)
})
