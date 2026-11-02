import { expect, test, type Page } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'

async function openDirectVoid(page: Page, requirements = '按确认图纸制作，注意表面抛光。') {
  const f = await fixture(page)
  const record = Object.assign(f.records[0], { actions: ['void'], productionRequirements: requirements })
  await page.route(new RegExp('/api/production-workspace/' + record.id + '$'), (route) => route.fulfill({ json: { ...record, payload: {}, cadImages: [] } }))
  await page.reload()
  await collapseComments(page)
  const trigger = page.getByRole('button', { name: '作废 ' + record.businessId, exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '列表办理：直接作废', exact: true })
  await expect(dialog.getByRole('note')).toContainText('确认后将直接作废并删除此生产单')
  return { ...f, dialog, trigger }
}

test('direct void separates context and risk with a compact dialog and explicit cancel', async ({ page }, info) => {
  const f = await openDirectVoid(page)
  expect((await f.dialog.boundingBox())!.width).toBeLessThanOrEqual(576)
  await expect(f.dialog.getByRole('region', { name: '业务生产要求', exact: true })).toContainText('按确认图纸制作')
  await expect(f.dialog.getByRole('textbox')).toHaveCount(0)
  await expect(f.dialog.getByRole('button', { name: '确认作废', exact: true })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('direct-void.png'), animations: 'disabled' })
  await f.dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(f.dialog).toHaveCount(0)
  await expect(f.trigger).toBeFocused()
  expect(f.writes).toHaveLength(0)
})

test('long requirements wrap and scroll without pushing actions outside a short viewport', async ({ page }, info) => {
  const f = await openDirectVoid(page, '10000000000000000000'.repeat(100) + '\n000')
  await page.setViewportSize({ width: info.project.name === 'desktop' ? 1280 : 900, height: 500 })
  const requirements = f.dialog.getByRole('region', { name: '业务生产要求', exact: true })
  const content = requirements.locator('p')
  expect(await content.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
  expect(await content.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  const button = f.dialog.getByRole('button', { name: '确认作废', exact: true })
  await button.scrollIntoViewIfNeeded()
  const box = (await button.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(500)
  expect(await f.dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: info.outputPath('direct-void-long-short.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(f.dialog).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('empty requirements stay readable and keyboard focus loops across cancel and continue', async ({ page }) => {
  const f = await openDirectVoid(page, '')
  await expect(f.dialog.getByRole('region', { name: '业务生产要求', exact: true })).toContainText('未填写')
  const close = f.dialog.getByRole('button', { name: '关闭办理弹窗', exact: true })
  const proceed = f.dialog.getByRole('button', { name: '确认作废', exact: true })
  await proceed.focus()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(proceed).toBeFocused()
  expect(f.writes).toHaveLength(0)
})
