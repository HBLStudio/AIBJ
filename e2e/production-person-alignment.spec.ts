import { expect, test, type Locator } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

async function personGeometry(target: Locator) {
  return target.evaluate((td) => {
    const rect = td.getBoundingClientRect()
    const avatar = td.querySelector<HTMLImageElement>('img[alt$="头像"]')!.parentElement!.getBoundingClientRect()
    const name = td.querySelector<HTMLImageElement>('img[alt$="头像"]')!.parentElement!.nextElementSibling!.getBoundingClientRect()
    return { avatarWidth: avatar.width, avatarHeight: avatar.height, avatarLeft: avatar.left - rect.left, nameLeft: name.left - rect.left, centerOffset: avatar.top + avatar.height / 2 - rect.top - rect.height / 2, nameWidth: name.width }
  })
}

test('person content shares avatar size and text axis across permissions, row heights and focus', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  const f = await fixture(page, 'sales', false, false, ['sku', 'handler', 'salesperson', 'orderQuantity', 'remark'])
  f.records[0].rowHeight = 180
  f.records[1].rowHeight = 218
  f.records[1].status = '待提交CAD'
  f.records[2].rowHeight = 80
  f.records[2].handler = { unionId: 'long-name', name: '姓名特别长的跟单员测试人员' }
  f.records[3].rowHeight = 56
  f.records[3].handler = null
  f.records[4].rowHeight = 56
  await page.reload()
  await expect(cell(page, 'handler', 0)).toHaveAttribute('data-production-readonly', 'false')
  await expect(cell(page, 'handler', 1)).toHaveAttribute('data-production-readonly', 'true')
  const before = await personGeometry(cell(page, 'handler', 0))
  const readonly = await personGeometry(cell(page, 'handler', 1))
  expect(before.avatarWidth).toBe(24)
  expect(readonly.avatarWidth).toBe(24)
  expect(readonly.avatarLeft).toBeCloseTo(before.avatarLeft, 1)
  expect(readonly.nameLeft).toBeCloseTo(before.nameLeft, 1)
  expect(Math.abs(before.centerOffset)).toBeLessThan(1)
  expect(Math.abs(readonly.centerOffset)).toBeLessThan(1)
  const personCellOverflow = await cell(page, 'handler', 1).locator('.production-row-cell-scroll').evaluate((element) => ({
    x: element.scrollWidth - element.clientWidth,
    y: element.scrollHeight - element.clientHeight,
    overflow: getComputedStyle(element).overflow,
  }))
  expect(personCellOverflow.overflow).toBe('clip')
  expect(personCellOverflow.x).toBeLessThanOrEqual(1)
  expect(personCellOverflow.y).toBeLessThanOrEqual(1)
  expect(await cell(page, 'handler', 0).getByText('测试跟单员', { exact: true }).evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(false)
  await cell(page, 'handler', 0).click({ position: { x: 3, y: 3 } })
  expect(await personGeometry(cell(page, 'handler', 0))).toEqual(before)
  expect(await cell(page, 'handler', 0).evaluate((td) => {
    const actions = td.parentElement!.querySelector('[data-production-actions]')!.getBoundingClientRect()
    return td.getBoundingClientRect().right <= actions.left + 1
  })).toBe(true)
  const clear = cell(page, 'handler', 0).getByRole('button', { name: /^清空 / })
  const edit = cell(page, 'handler', 0).getByRole('button', { name: /^编辑 / })
  await expect(clear).toBeVisible()
  await expect(edit).toBeVisible()
  const controlsBottom = await edit.evaluate((button) => button.parentElement!.getBoundingClientRect().bottom)
  const avatarTop = await cell(page, 'handler', 0).getByAltText('测试跟单员头像').evaluate((img) => img.getBoundingClientRect().top)
  expect(controlsBottom).toBeLessThanOrEqual(avatarTop)
  const long = await personGeometry(cell(page, 'handler', 2))
  expect(long.avatarLeft).toBeCloseTo(before.avatarLeft, 1)
  expect(long.nameLeft).toBeCloseTo(before.nameLeft, 1)
  expect(long.nameWidth).toBeGreaterThan(0)
  const short = await personGeometry(cell(page, 'handler', 4))
  expect(short.avatarLeft).toBeCloseTo(before.avatarLeft, 1)
  expect(Math.abs(short.centerOffset)).toBeLessThan(1)
  await expect(cell(page, 'handler', 3)).toContainText('—')
  await page.screenshot({ path: test.info().outputPath('person-alignment.png'), fullPage: true })
  expect(f.writes).toHaveLength(0)
})

test('text keeps the same left inset when its row becomes readonly', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'remark', 'mabangOrder'])
  f.records[1].status = '待提交CAD'
  f.records[0].remark = '核对文字起点'
  f.records[1].remark = '核对文字起点'
  await page.reload()
  for (const field of ['sku', 'remark', 'mabangOrder']) {
    const offsets = []
    for (const row of [0, 1]) {
      offsets.push(await cell(page, field, row).evaluate((td) => {
        const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT)
        let text = walker.nextNode()
        while (text && !text.textContent?.trim()) text = walker.nextNode()
        const range = document.createRange()
        range.selectNodeContents(text!)
        return range.getBoundingClientRect().left - td.getBoundingClientRect().left
      }))
    }
    expect(offsets[0]).toBeCloseTo(offsets[1], 1)
  }
  expect(f.writes).toHaveLength(0)
})

test('production column headers are centered while cell alignment follows field content', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'handler', 'salesperson', 'orderQuantity', 'remark', 'image'])
  for (const field of ['sku', 'handler', 'salesperson', 'orderQuantity', 'remark', 'image']) {
    await expect(page.locator('th[data-workspace-column="' + field + '"]')).toHaveCSS('text-align', 'center')
  }
  for (const field of ['sku', 'handler', 'salesperson', 'remark']) {
    await expect(cell(page, field)).toHaveCSS('text-align', 'left')
  }
  for (const field of ['image', 'orderQuantity']) {
    await expect(cell(page, field)).toHaveCSS('text-align', 'center')
  }
  expect(f.writes).toHaveLength(0)
})

test('production column labels wrap instead of truncating in narrow headers', async ({ page }) => {
  await fixture(page, 'sales', false, false, ['status'])
  const header = page.locator('th[data-workspace-column="status"]')
  await expect(header).toHaveCSS('text-align', 'center')
  const label = header.getByLabel('流程状态字段说明')
  await expect(label).toHaveCSS('white-space', 'normal')
  const geometry = await label.evaluate((element) => {
    element.style.flex = 'none'
    element.style.width = '24px'
    const style = getComputedStyle(element)
    return { labelHeight: element.getBoundingClientRect().height, lineHeight: Number.parseFloat(style.lineHeight) }
  })
  expect(geometry.labelHeight).toBeGreaterThan(geometry.lineHeight)
})
