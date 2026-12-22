import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test('生产字段调序时可以按住手柄滚动并放到指针所在行', async ({ page }) => {
  const production = await fixture(page, 'sales', true)
  await expect.poll(() => production.publicColumns()?.order).toBeTruthy()
  const trigger = page.getByRole('button', { name: '字段配置', exact: true })
  await trigger.click()
  const panel = page.getByRole('dialog', { name: '字段配置', exact: true })
  const rows = panel.locator('[data-workspace-field]')
  const list = rows.first().locator('..')
  const panelOrder = () => rows.evaluateAll((elements) => elements.map((row) => row.getAttribute('data-workspace-field')))
  const scrollTop = () => list.evaluate((element) => element.scrollTop)
  const source = panel.getByRole('button', { name: /^调整业务生产要求顺序/ })
  await source.evaluate((button) => button.scrollIntoView({ block: 'center' }))
  const box = (await source.boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const original = await panelOrder()
  const initialWrites = production.publicColumnWrites.length
  const initialScroll = await scrollTop()
  const pageScroll = () => page.evaluate(() => window.scrollY)
  const initialPageScroll = await pageScroll()

  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  point.x += 6
  await page.mouse.move(point.x, point.y, { steps: 4 })
  await page.mouse.wheel(0, 420)
  await expect.poll(scrollTop, { message: '持续按住手柄时，向下滚动字段列表' }).toBeGreaterThan(initialScroll)
  const lowerScroll = await scrollTop()
  await page.mouse.wheel(0, -126)
  await expect.poll(scrollTop).toBeLessThan(lowerScroll)
  expect(await scrollTop()).toBeGreaterThan(initialScroll)
  expect(await pageScroll()).toBe(initialPageScroll)
  expect(await panelOrder()).toEqual(original)
  expect(production.publicColumnWrites).toHaveLength(initialWrites)

  // 鼠标停在原处，放开时应以滚动后显示的目标行及其上下半区为准。
  const target = await page.evaluate(({ x, y }) => {
    const row = document.elementFromPoint(x, y)?.closest('[data-workspace-field]')
    if (!row) throw new Error('滚动后指针未落在字段行内')
    const { top, height } = row.getBoundingClientRect()
    return { id: row.getAttribute('data-workspace-field'), after: y > top + height / 2 }
  }, point)
  expect(target.id).not.toBe('productionRequirements')
  const reordered = original.filter((id) => id !== 'productionRequirements')
  reordered.splice(reordered.indexOf(target.id) + Number(target.after), 0, 'productionRequirements')
  await page.mouse.up()
  await expect.poll(panelOrder).toEqual(reordered)
  await expect.poll(() => (production.publicColumns()?.order as string[] | undefined)?.filter((id) => original.includes(id))).toEqual(reordered)
  expect(production.writes).toHaveLength(0)
})

test('生产字段调序可取消拖动并继续使用键盘', async ({ page }) => {
  const production = await fixture(page, 'sales', true)
  await expect.poll(() => production.publicColumns()?.order).toBeTruthy()
  const trigger = page.getByRole('button', { name: '字段配置', exact: true })
  const panel = page.getByRole('dialog', { name: '字段配置', exact: true })
  const source = panel.getByRole('button', { name: /^调整业务生产要求顺序/ })
  const savedIndex = () => (production.publicColumns()?.order as string[] | undefined)?.indexOf('productionRequirements') ?? -1
  const originalIndex = savedIndex()
  const initialWrites = production.publicColumnWrites.length

  await trigger.click()
  await source.evaluate((button) => button.scrollIntoView({ block: 'center' }))
  const box = (await source.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 45, { steps: 4 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(panel).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(production.publicColumnWrites).toHaveLength(initialWrites)

  await trigger.press('Enter')
  await source.focus()
  await source.press('ArrowUp')
  await expect.poll(savedIndex).toBe(originalIndex - 1)
  await source.press('ArrowDown')
  await expect.poll(savedIndex).toBe(originalIndex)
})
