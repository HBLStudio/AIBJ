import { expect, test, type Page } from '@playwright/test'
import { edit, fixture } from './production-table-fixture'
import { productionFields } from '../web/src/productionWorkspaceTypes'

const finalField = productionFields.find((field) => field.id === 'finalConfirmationImages')!

async function openFields(page: Page, query: string) {
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill(query)
  return dialog
}

async function expectVisibleColumn(page: Page, field: string) {
  const header = page.locator('th[data-workspace-column="' + field + '"]')
  await expect.poll(() => header.evaluate((node) => {
    const box = node.getBoundingClientRect()
    const viewport = node.closest('table')!.parentElement!.getBoundingClientRect()
    const siblings = Array.from(node.parentElement!.children).filter((other) => other !== node && getComputedStyle(other).position === 'sticky')
    const left = Math.max(viewport.left, ...siblings.filter((other) => getComputedStyle(other).left !== 'auto').map((other) => other.getBoundingClientRect().right))
    const right = Math.min(viewport.right, ...siblings.filter((other) => getComputedStyle(other).right !== 'auto').map((other) => other.getBoundingClientRect().left))
    return box.left >= left - 1 && box.right <= right + 1
  })).toBe(true)
}

test('clicking a searched field locates its visible column without changing vertical scroll or data', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ listPageVerticalScroll: false })))
  const f = await fixture(page, 'order_follower', true)
  f.records.forEach((record) => { record.rowHeight = 160 })
  await page.reload()
  const scroller = page.locator('.production-workspace-table').locator('..')
  await scroller.evaluate((node) => { node.scrollTop = 140 })
  const top = await scroller.evaluate((node) => node.scrollTop)
  expect(top).toBeGreaterThan(0)
  const dialog = await openFields(page, '合同确认')
  const locate = dialog.getByRole('button', { name: '定位合同确认图列', exact: true })
  await expect(locate).toBeVisible({ timeout: 2000 })
  await locate.click()
  await expect(dialog).toHaveCount(0)
  await expectVisibleColumn(page, finalField.id)
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(top)
  expect(await scroller.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0)
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath('located-final-confirmation.png') })
})

test('located column flashes twice and can replay after the first flash', async ({ page }) => {
  const f = await fixture(page)
  const header = page.locator('th[data-workspace-column="' + finalField.id + '"]')
  const cells = page.locator('tbody td[data-production-field="' + finalField.id + '"]')
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()

  await expect(header).toHaveClass(/production-column-navigation-flash/)
  await expect.poll(() => cells.evaluateAll((items) => items.filter((item) => item.classList.contains('production-column-navigation-flash')).length)).toBeGreaterThan(0)
  const firstAnimation = await header.evaluate((node) => {
    const animation = node.getAnimations().find((item) => item instanceof CSSAnimation)
    const timing = animation?.effect?.getComputedTiming()
    return { iterations: timing?.iterations, duration: timing?.duration }
  })
  expect(firstAnimation).toEqual({ iterations: 2, duration: 680 })
  const backgroundAt = (time: number) => header.evaluate((node, currentTime) => {
    const animation = node.getAnimations().find((item) => item instanceof CSSAnimation)
    if (!animation) return ''
    animation.currentTime = currentTime
    void node.offsetWidth
    return { background: getComputedStyle(node).backgroundColor, shadow: getComputedStyle(node).boxShadow }
  }, time)
  expect((await backgroundAt(160)).background).toContain('rgba(8, 127, 104')
  expect((await backgroundAt(840)).background).toContain('rgba(8, 127, 104')
  expect((await backgroundAt(320)).shadow).not.toContain('8, 127, 104')

  await expect(header).not.toHaveClass(/production-column-navigation-flash/, { timeout: 3000 })
  const reopened = await openFields(page, '合同确认')
  await reopened.getByRole('button', { name: '定位合同确认图列', exact: true }).click()
  await expect(header).toHaveClass(/production-column-navigation-flash/)
  const replayedAnimation = await header.evaluate((node) => {
    const animation = node.getAnimations().find((item) => item instanceof CSSAnimation)
    const timing = animation?.effect?.getComputedTiming()
    return { iterations: timing?.iterations, duration: timing?.duration }
  })
  expect(replayedAnimation).toEqual({ iterations: 2, duration: 680 })
  expect(f.writes).toHaveLength(0)
})

test('reduced-motion preference still plays two visible column flashes', async ({ page }) => {
  const f = await fixture(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const header = page.locator('th[data-workspace-column="' + finalField.id + '"]')
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()

  await expect(header).toHaveClass(/production-column-navigation-flash/)
  const feedback = await header.evaluate((node) => ({
    animation: getComputedStyle(node).animationName,
    timing: node.getAnimations().find((item) => item instanceof CSSAnimation)?.effect?.getComputedTiming(),
  }))
  expect(feedback.animation).toBe('production-column-navigation-flash')
  expect(feedback.timing).toMatchObject({ iterations: 2, duration: 680 })
  const activeBackground = await header.evaluate((node) => {
    const animation = node.getAnimations().find((item) => item instanceof CSSAnimation)
    if (!animation) return ''
    animation.currentTime = 160
    void node.offsetWidth
    return getComputedStyle(node).backgroundColor
  })
  expect(activeBackground).toContain('rgba(8, 127, 104')
  expect(f.writes).toHaveLength(0)
})

test('a hidden field is shown, located and retained in column preferences', async ({ page }) => {
  const f = await fixture(page)
  const header = page.locator('th[data-workspace-column="' + finalField.id + '"]')
  await expect(header).toHaveCount(0)
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()
  await expectVisibleColumn(page, finalField.id)
  await expect.poll(() => page.evaluate((field) => {
    const preference = JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.sales') || '{}') as { columns?: { visible?: string[] } }
    return preference.columns?.visible?.includes(field)
  }, finalField.id)).toBe(true)
  const reopened = await openFields(page, '合同确认')
  await expect(reopened.getByRole('button', { name: '隐藏合同确认图', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(f.writes).toHaveLength(0)
})

test('keyboard activation locates columns after changing their order and width', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const dialog = await openFields(page, '合同确认')
  const move = dialog.getByRole('button', { name: '调整合同确认图顺序；可用上下箭头移动', exact: true })
  await move.press('ArrowDown')
  await move.press('ArrowDown')
  const locate = dialog.getByRole('button', { name: '定位合同确认图列', exact: true })
  await locate.focus()
  await locate.press('Enter')
  await expectVisibleColumn(page, finalField.id)
  const resize = page.locator('[data-column-resize="' + finalField.id + '"]')
  await resize.press('ArrowRight')
  await resize.press('ArrowRight')
  const reopened = await openFields(page, '合同确认')
  await reopened.getByRole('button', { name: '定位合同确认图列', exact: true }).press('Space')
  await expectVisibleColumn(page, finalField.id)
  expect(f.writes).toHaveLength(0)
})

test('locating SKU respects actual frozen behavior on desktop and narrow screens', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()
  const scroller = page.locator('.production-workspace-table').locator('..')
  const before = await scroller.evaluate((node) => node.scrollLeft)
  const sku = page.locator('th[data-workspace-column=sku]')
  const frozen = await sku.evaluate((node) => getComputedStyle(node).left !== 'auto')
  const reopened = await openFields(page, 'SKU')
  await reopened.getByRole('button', { name: '定位当前SKU列', exact: true }).click()
  if (frozen) expect(await scroller.evaluate((node) => node.scrollLeft)).toBe(before)
  else {
    expect(await scroller.evaluate((node) => node.scrollLeft)).toBeLessThan(before)
    await expectVisibleColumn(page, 'sku')
  }
  const box = (await sku.boundingBox())!
  const viewport = (await scroller.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(viewport.x)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.x + viewport.width)
  expect(f.writes).toHaveLength(0)
})

test('visibility buttons keep the menu open without locating a different column', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const scroller = page.locator('.production-workspace-table').locator('..')
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '隐藏合同确认图', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(page.locator('th[data-workspace-column="' + finalField.id + '"]')).toHaveCount(0)
  expect(await scroller.evaluate((node) => node.scrollLeft)).toBe(0)
  await dialog.getByRole('button', { name: '显示合同确认图', exact: true }).click()
  await expect(dialog).toBeVisible()
  expect(await scroller.evaluate((node) => node.scrollLeft)).toBe(0)
  expect(f.writes).toHaveLength(0)
})

test('empty production lists and read-only users can locate headers', async ({ page }) => {
  const f = await fixture(page, 'production_reader', true)
  f.records.splice(0)
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody [data-production-field]')).toHaveCount(0)
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()
  await expectVisibleColumn(page, finalField.id)
  expect(f.writes).toHaveLength(0)
})

test('locating a field retains an unfinished editor as an unsaved draft', async ({ page }) => {
  const f = await fixture(page)
  const editor = await edit(page, 'productionRequirements')
  await editor.fill('定位列时保留的未保存草稿')
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()
  await expectVisibleColumn(page, finalField.id)
  const reopened = await openFields(page, '业务生产要求')
  await reopened.getByRole('button', { name: '定位业务生产要求列', exact: true }).click()
  await expect(await edit(page, 'productionRequirements')).toHaveValue('定位列时保留的未保存草稿')
  expect(f.writes).toHaveLength(0)
})

test('locating the last column handles the end of horizontal scrolling', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const field = productionFields.at(-1)!
  const dialog = await openFields(page, field.label)
  await dialog.getByRole('button', { name: '定位' + field.label + '列', exact: true }).click()
  await expectVisibleColumn(page, field.id)
  expect(f.writes).toHaveLength(0)
})

test('a column wider than the available viewport aligns its leading edge', async ({ page }) => {
  await page.addInitScript((field) => localStorage.setItem('aibj.production-table-widths.v1:follower', JSON.stringify({ [field]: 1000 })), finalField.id)
  const f = await fixture(page, 'order_follower', true)
  const dialog = await openFields(page, '合同确认')
  await dialog.getByRole('button', { name: '定位合同确认图列', exact: true }).click()
  const alignment = await page.locator('th[data-workspace-column="' + finalField.id + '"]').evaluate((node) => {
    const viewport = node.closest('table')!.parentElement!.getBoundingClientRect()
    const left = Math.max(viewport.left, ...Array.from(node.parentElement!.children).filter((other) => other !== node && getComputedStyle(other).position === 'sticky' && getComputedStyle(other).left !== 'auto').map((other) => other.getBoundingClientRect().right))
    return node.getBoundingClientRect().left - left
  })
  expect(alignment).toBeCloseTo(4, 0)
  expect(f.writes).toHaveLength(0)
})
