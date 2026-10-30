import { expect, test } from '@playwright/test'
import { cell, collapseComments, fixture } from './production-table-fixture'

test('person picker opens below the whole cell without overlapping it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1200 })
  await fixture(page, 'sales', false, false, ['handler'])
  await collapseComments(page)
  const target = cell(page, 'handler')
  await target.getByText('测试跟单员', { exact: true }).dblclick()
  const menu = page.locator('.ui-menu').filter({ has: page.getByRole('textbox', { name: /搜索.*跟单/ }) })
  await expect(menu).toBeVisible()
  await expect.poll(async () => {
    const anchor = await target.boundingBox()
    const popup = await menu.boundingBox()
    return anchor && popup ? popup.y - anchor.y - anchor.height : -1000
  }).toBeGreaterThanOrEqual(3)
  const anchor = (await target.boundingBox())!
  const popup = (await menu.boundingBox())!
  expect(Math.abs(popup.x - anchor.x)).toBeLessThanOrEqual(1)
  expect(popup.y + popup.height).toBeLessThanOrEqual(page.viewportSize()!.height - 7)
  await page.screenshot({ path: 'outputs/person-popup-below-' + testInfo.project.name + '.png' })
})

test('person picker flips above the whole cell and follows page scrolling', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 700 })
  await fixture(page, 'sales', false, false, ['handler'])
  await collapseComments(page)
  const target = cell(page, 'handler', 3)
  await target.evaluate((element) => element.scrollIntoView({ block: 'end', inline: 'nearest' }))
  await target.getByText('测试跟单员', { exact: true }).dblclick()
  const menu = page.locator('.ui-menu').filter({ has: page.getByRole('textbox', { name: /搜索.*跟单/ }) })
  await expect(menu).toBeVisible()
  const gap = async () => {
    const anchor = await target.boundingBox()
    const popup = await menu.boundingBox()
    return anchor && popup ? anchor.y - popup.y - popup.height : -1000
  }
  await expect.poll(gap).toBeGreaterThanOrEqual(3)
  expect(await gap()).toBeLessThanOrEqual(5)
  await page.screenshot({ path: 'outputs/person-popup-above-' + testInfo.project.name + '.png' })
  const beforeScroll = (await target.boundingBox())!.y
  await target.evaluate((element) => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollTop > 0 && parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
        parent.scrollTop -= 30
        return
      }
    }
    window.scrollBy(0, -30)
  })
  await expect.poll(async () => (await target.boundingBox())!.y).not.toBe(beforeScroll)
  await expect.poll(gap).toBeGreaterThanOrEqual(3)
  expect(await gap()).toBeLessThanOrEqual(5)
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1200 })
  await expect.poll(async () => {
    const anchor = (await target.boundingBox())!
    const popup = (await menu.boundingBox())!
    return popup.y - anchor.y - anchor.height
  }).toBeGreaterThanOrEqual(3)
})
