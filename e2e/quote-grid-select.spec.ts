import { expect, test } from '@playwright/test'

const userPayload = {
  user: { unionId: 'e2e-sales-union', name: '测试业务员', enName: null, email: 'sales@example.com', avatarUrl: null, roles: [{ code: 'sales', name: '业务员' }] },
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0 } }) }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价' }).click()
})

test('searches dropdown options and accepts a valid pasted value', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  const material = dialog.getByRole('combobox', { name: '第1行 材质' })
  await material.click()
  const search = page.getByRole('textbox', { name: '搜索第1行 材质' })
  await search.fill('pt9')
  await expect(page.getByRole('option', { name: 'PT950' })).toBeVisible()
  await expect(page.getByRole('option', { name: 'PT900' })).toBeVisible()
  await expect(page.getByRole('option', { name: 'S925' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await material.hover()
  await material.evaluate((element) => {
    const data = new DataTransfer()
    data.setData('text/plain', ' 18K金 ')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(material).toHaveAttribute('data-value', '18K')
})

test('rejects pasted dropdown values outside the allowed list and keeps the row unchanged', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  const style = dialog.getByRole('combobox', { name: '第1行 款式' })
  await style.hover()
  await style.evaluate((element) => {
    const data = new DataTransfer()
    data.setData('text/plain', '不是有效款式')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(dialog.getByRole('alert')).toContainText('第 1 行款式“不是有效款式”不在下拉选项中')
  await expect(style).toHaveAttribute('data-value', '')
})

test('allows typing a custom row height after replacing the preset value', async ({ page }) => {
  const customRowHeight = page.getByLabel('自定义行高', { exact: true })
  await customRowHeight.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('160')
  await expect(customRowHeight).toHaveValue('160')
  await expect(page.locator('[aria-label="报价编辑表格"] tbody tr').first()).toHaveCSS('height', '160px')
})

test('fills a selected quote cell down with the fill handle', async ({ page }) => {
  const sku = page.getByLabel('第1行 SKU', { exact: true })
  await sku.evaluate((target) => {
    const data = new DataTransfer()
    data.setData('text/plain', 'FILL-1\nFILL-2\nFILL-3')
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.getByLabel('第3行 SKU', { exact: true })).toHaveValue('FILL-3')
  await sku.click()
  const handle = page.getByRole('button', { name: '向下填充第1行 SKU', exact: true })
  await expect(handle).toBeVisible()
  await handle.dblclick()
  await expect(page.getByLabel('第2行 SKU', { exact: true })).toHaveValue('FILL-1')
  await expect(page.getByLabel('第3行 SKU', { exact: true })).toHaveValue('FILL-1')
})

test('maps all images from a pasted row to the product image column', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  const material = dialog.getByRole('combobox', { name: '第1行 材质' })
  await material.evaluate((element) => {
    const bytes = new Uint8Array([137, 80, 78, 71])
    const data = new DataTransfer()
    data.setData('text/plain', 'S925\t戒指\t111\t')
    data.items.add(new File([bytes], 'first.png', { type: 'image/png' }))
    data.items.add(new File([bytes], 'second.png', { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })

  await expect(material).toHaveAttribute('data-value', 'S925')
  await expect(dialog.getByRole('combobox', { name: '第1行 款式' })).toHaveAttribute('data-value', '戒指')
  await expect(dialog.getByRole('textbox', { name: '第1行 客户名称' })).toHaveValue('111')
  await expect(dialog.locator('[data-image-row="0"] img')).toHaveCount(2)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('keeps HTML clipboard images with their source rows when headers reorder columns', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  await dialog.getByRole('combobox', { name: '第1行 材质' }).evaluate((element) => {
    const data = new DataTransfer()
    const image = '<img src="data:image/png;base64,iVBORw0KGgo=">'
    data.setData('text/html', '<table><tr><td>产品图片</td><td>客户名称</td><td>款式</td><td>材质</td></tr><tr><td>' + image + image + '</td><td>客户甲</td><td>戒指</td><td>S925</td></tr><tr><td>' + image + '</td><td>客户乙</td><td>戒指</td><td>18K</td></tr></table>')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(dialog.getByRole('combobox', { name: '第1行 材质' })).toHaveAttribute('data-value', 'S925')
  await expect(dialog.getByRole('combobox', { name: '第2行 材质' })).toHaveAttribute('data-value', '18K')
  await expect(dialog.getByRole('textbox', { name: '第1行 客户名称' })).toHaveValue('客户甲')
  await expect(dialog.getByRole('textbox', { name: '第2行 客户名称' })).toHaveValue('客户乙')
  await expect(dialog.locator('[data-image-row="0"] img')).toHaveCount(2)
  await expect(dialog.locator('[data-image-row="1"] img')).toHaveCount(1)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})
