import { expect, test } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test('Excel two-row values paste into consecutive empty quantity cells after one ordinary click', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  f.records[0]!.expectedQuantity = ''
  f.records[1]!.expectedQuantity = ''
  await page.reload()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('11\r\n22\r\n'))
  await cell(page, 'expectedQuantity').click({ position: { x: 3, y: 3 } })
  await expect(cell(page, 'expectedQuantity')).toBeFocused()
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'expectedQuantity')).toHaveText('11')
  await expect(cell(page, 'expectedQuantity', 1)).toHaveText('22')
  await expect(page.locator('[data-operation-toast]')).toContainText('已粘贴')
  await expect(page.locator('[data-production-range-selected=true]')).toHaveCount(2)
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath('excel-two-cells-pasted.png') })
  await saveChanges(page)
  await expect.poll(() => f.writes.length).toBe(2)
  expect(f.writes.map(({ body }) => body)).toEqual([{ expectedQuantity: '11' }, { expectedQuantity: '22' }])
})

test('Excel two-row values paste from a single selected destination without preselecting both rows', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  f.records[0]!.expectedQuantity = ''
  f.records[1]!.expectedQuantity = ''
  await page.reload()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('11\r\n22\r\n'))
  await cell(page, 'expectedQuantity').click({ position: { x: 2, y: 20 } })
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'expectedQuantity')).toHaveText('11')
  await expect(cell(page, 'expectedQuantity', 1)).toHaveText('22')
  expect(f.writes).toHaveLength(0)
})

test('Excel multiple columns start at the clicked text cell rather than an older selected column', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'mabangOrder', 'productionRequirements'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.locator('th[data-workspace-column="sku"]').click({ position: { x: 24, y: 20 } })
  await page.evaluate(() => navigator.clipboard.writeText('ORDER-11\t要求甲\r\nORDER-22\t要求乙\r\n'))
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'mabangOrder')).toHaveText('ORDER-11')
  await expect(cell(page, 'productionRequirements')).toHaveText('要求甲')
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('ORDER-22')
  await expect(cell(page, 'productionRequirements', 1)).toHaveText('要求乙')
  await expect(cell(page, 'sku')).toContainText(f.records[0]!.sku)
  expect(f.writes).toHaveLength(0)
})

test('invalid second Excel number preserves both existing values and reports the field', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'expectedQuantity'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('11\r\n错误值\r\n'))
  await cell(page, 'expectedQuantity').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+v')
  await expect(page.locator('[data-operation-toast]')).toContainText('粘贴失败')
  await expect(page.locator('[data-operation-toast]')).toContainText('第 2 行「预计大货数量」')
  await expect(cell(page, 'expectedQuantity')).toHaveText('100')
  await expect(cell(page, 'expectedQuantity', 1)).toHaveText('100')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})

test('ordinary prose stays in one text area while Excel HTML distributes rows and retains paste focus', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'productionRequirements'])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const originalSecond = f.records[1]!.productionRequirements
  await page.evaluate(() => navigator.clipboard.writeText('普通第一行\n普通第二行'))
  const prose = await edit(page, 'productionRequirements')
  await prose.press('Control+a')
  await page.keyboard.press('Control+v')
  await expect(prose).toHaveValue('普通第一行\n普通第二行')
  await expect(cell(page, 'productionRequirements', 1)).toHaveText(originalSecond)
  await prose.press('Escape')
  await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob(['Excel 第一条\r\nExcel 第二条\r\n'], { type: 'text/plain' }),
    'text/html': new Blob(['<html><body><table><tr><td>Excel 第一条</td></tr><tr><td>Excel 第二条</td></tr></table></body></html>'], { type: 'text/html' }),
  })]))
  await cell(page, 'productionRequirements').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'productionRequirements')).toHaveText('Excel 第一条')
  await expect(cell(page, 'productionRequirements', 1)).toHaveText('Excel 第二条')
  await expect(cell(page, 'productionRequirements')).toBeFocused()
  await page.evaluate(() => navigator.clipboard.writeText('重新第一条\r\n重新第二条\r\n'))
  await page.keyboard.press('Control+v')
  await expect(cell(page, 'productionRequirements')).toHaveText('重新第一条')
  await expect(cell(page, 'productionRequirements', 1)).toHaveText('重新第二条')
  expect(f.writes).toHaveLength(0)
})
