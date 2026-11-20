import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test.beforeEach(async ({ page }) => {
  await fixture(page)
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  await page.getByRole('dialog', { name: '设置筛选条件', exact: true }).getByRole('button', { name: '添加条件', exact: true }).click()
})

test('中文输入法组合按键不会误选字段或关闭筛选面板', async ({ page }) => {
  const field = page.getByRole('button', { name: '第1条筛选字段', exact: true })
  await field.click()
  const menu = page.getByRole('listbox', { name: '第1条筛选字段', exact: true })
  const search = menu.getByRole('textbox', { name: '搜索字段', exact: true })
  await search.fill('马帮')
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) {
    await search.dispatchEvent('keydown', { key, isComposing: true })
    await expect(menu).toBeVisible()
    await expect(search).toBeFocused()
    await expect(field).toContainText('流程状态')
  }
  await search.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 })
  await expect(menu).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(field).toContainText('马帮单号')
})

test('切换筛选字段后不沿用上一字段的候选搜索', async ({ page }) => {
  await page.getByRole('button', { name: '候选值', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索候选值', exact: true }).fill('供应商')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
  const fields = page.getByRole('listbox', { name: '第1条筛选字段', exact: true })
  await fields.getByRole('textbox', { name: '搜索字段', exact: true }).fill('订单类型')
  await fields.getByRole('option', { name: '订单类型', exact: true }).click()
  await page.getByRole('button', { name: '候选值', exact: true }).click()
  await expect(page.getByRole('textbox', { name: '搜索候选值', exact: true })).toHaveValue('')
  await expect(page.getByRole('option', { name: '大货', exact: true })).toBeVisible()
})
