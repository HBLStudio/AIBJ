import { expect, test } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'

test('clicking a column heading then Ctrl+C copies its rows and reports success', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('sentinel'))
  await page.locator('th[data-workspace-column="sku"]').click({ position: { x: 24, y: 20 } })
  await page.keyboard.press('Control+c')
  await expect(page.locator('[data-operation-toast]')).toContainText('已复制')
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'))).toBe(f.records.map((record) => record.sku).join('\n'))
  expect(f.writes).toHaveLength(0)
})

test('one copied option can be pasted after clicking a dropdown editor', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'urgency'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('正常交期'))
  await edit(page, 'urgency')
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'urgency')).toHaveText('正常交期')
  await expect(page.locator('[data-operation-toast]')).toContainText('已粘贴')
  expect(f.writes).toHaveLength(0)
})

test('a searchable person dropdown accepts spreadsheet rows while its portal search has focus', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'handler'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('新跟单员\r\n新跟单员\r\n'))
  await edit(page, 'handler')
  await expect(page.getByRole('textbox', { name: '搜索' + f.records[0]!.businessId + ' 跟单员' })).toBeFocused()
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'handler')).toHaveText('新跟单员')
  await expect(cell(page, 'handler', 1)).toHaveText('新跟单员')
  await expect(page.locator('[data-operation-toast]')).toContainText('已粘贴')
  expect(f.writes).toHaveLength(0)
})

test('copying from an active numeric editor gives the same copied toast as other cells', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await edit(page, 'expectedQuantity')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await expect(page.locator('[data-operation-toast]')).toContainText('已复制')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('100')
  expect(f.writes).toHaveLength(0)
})

test('a paste that only skips protected cells never claims all supplied values were unchanged', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  f.records[1]!.salesperson = { unionId: 'other', name: '其他业务员' }
  await page.reload()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('100\r\n22\r\n'))
  await cell(page, 'expectedQuantity').click({ position: { x: 2, y: 20 } })
  await page.keyboard.press('Control+v')
  await expect(page.locator('[data-operation-toast]')).toContainText(/跳过.*1.*个/)
  await expect(cell(page, 'expectedQuantity', 1)).toContainText('100')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})

test('copy from an active dropdown copies its displayed choice and shows a toast', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'urgency'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('sentinel'))
  await edit(page, 'urgency')
  await page.keyboard.press('Control+c')
  await expect(page.locator('[data-operation-toast]')).toContainText('已复制')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('紧急')
  expect(f.writes).toHaveLength(0)
})

test('numeric editing keeps the same centered alignment as the displayed number', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  const input = await edit(page, 'expectedQuantity')
  await expect(input).toHaveCSS('text-align', 'center')
  expect(f.writes).toHaveLength(0)
})

test('the edit icon never shifts the displayed number away from the cell center', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  const target = cell(page, 'expectedQuantity')
  await target.hover()
  const offset = await target.evaluate((node) => {
    const label = node.querySelector('[data-production-edit-trigger] > span')!
    const valueBounds = label.getBoundingClientRect()
    const cellBounds = node.getBoundingClientRect()
    return Math.abs((valueBounds.left + valueBounds.right - cellBounds.left - cellBounds.right) / 2)
  })
  expect(offset).toBeLessThanOrEqual(1)
  await page.screenshot({ path: test.info().outputPath('numeric-center.png') })
  expect(f.writes).toHaveLength(0)
})

test('pasting a person search term filters candidates without claiming a business value was pasted', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'handler'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('新跟单员'))
  await edit(page, 'handler')
  const search = page.getByRole('textbox', { name: '搜索' + f.records[0]!.businessId + ' 跟单员' })
  await expect(search).toBeFocused()
  await page.keyboard.press('Control+v')
  await expect(search).toHaveValue('新跟单员')
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(page.getByRole('option', { name: '新跟单员' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
  await expect(page.locator('[data-operation-toast]')).not.toContainText('点击保存')
  expect(f.writes).toHaveLength(0)
})

test('scrolling over a focused quantity does not silently change its value', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  const input = await edit(page, 'expectedQuantity')
  await input.hover()
  await page.mouse.wheel(0, 120)
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(input).toHaveValue('100')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})

test('scrolling a searchable dropdown keeps the editor open', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['style'])
  await edit(page, 'style')
  const menu = page.locator('.ui-menu').last()
  const list = menu.locator('[role="listbox"]')
  await expect(list).toBeVisible()
  const scrollTopBefore = await list.evaluate((element) => element.scrollTop)
  await list.hover()
  await page.mouse.wheel(0, 240)
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(scrollTopBefore)
  // Native scrollbar drags may blur the trigger without a relatedTarget.
  await cell(page, 'style').getByRole('combobox').evaluate((element) => element.dispatchEvent(new FocusEvent('blur', { bubbles: true })))
  await expect(menu).toBeVisible()
  await expect(cell(page, 'style').getByRole('combobox')).toBeVisible()
  expect(f.writes).toHaveLength(0)
})
