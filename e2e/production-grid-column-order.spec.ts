import { expect, test, type Page } from '@playwright/test'

async function openGrid(page: Page, roles = ['sales'], order?: string[]) {
  await page.route('**/api/**', (route) => {
    const pathname = new URL(route.request().url()).pathname
    return route.fulfill({ json: pathname === '/api/auth/me' ? { user: {
      unionId: 'order-test', name: '字段排序测试', grayEnabled: true, roles: roles.map((code) => ({ code, name: code })),
    } } : pathname === '/api/production-orders/handlers' ? { users: [{ unionId: 'on-order-follower', name: '排序跟单员' }] } : { records: [], total: 0, page: 1, pageSize: 10, summary: { all: 0 }, permissions: { createManual: true, actions: [] } } })
  })
  await page.goto('/production-orders')
  if (order) await page.evaluate((value) => localStorage.setItem('aibj.production-create.columns.v2.sales', JSON.stringify(value)), order)
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '新建生产单', exact: true })).not.toContainText('按正常生产流程创建。')
}

test('sales defaults include all twenty requested fields and replace the legacy browser order', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('aibj.production-create.columns.v1.sales', JSON.stringify(['productImages', 'sku'])))
  await openGrid(page)
  const grid = page.getByRole('dialog', { name: '新建生产单', exact: true }).getByLabel('生产单编辑表格', { exact: true })
  const headers = grid.getByRole('columnheader')
  await expect(headers).toHaveCount(22)
  expect((await headers.allTextContents()).map((label) => label.replace(/[\s*]/g, ''))).toEqual([
    '行号', '业务SKU', '业务生产要求', '马帮订单', '报价明细', '产品图', 'LOGO图', 'DXF', '跟单员', '款式', '材质',
    '订单类型', '紧急程度', '是否需要确认模具', '是否需要确认CAD', '下单数量', '预计大货数量', '售价', '售价单位', '客户版费', '业务备注', '操作',
  ])
  await page.screenshot({ path: testInfo.outputPath('sales-default-field-order.png'), animations: 'disabled' })
})

test('changes field order with arrows and drag, retains drafts and persists across reopen and reload', async ({ page }, testInfo) => {
  await openGrid(page)
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  const grid = dialog.getByLabel('生产单编辑表格', { exact: true })
  await expect(dialog.getByText('每行一张生产单，单条与批量统一填写。', { exact: true })).toHaveCount(0)
  await expect(dialog.locator('details')).toHaveCount(0)
  await dialog.getByLabel('第1行 业务SKU', { exact: true }).fill('KEEP-DRAFT')
  await dialog.getByRole('button', { name: '字段顺序', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '字段顺序', exact: true })
  await settings.getByRole('button', { name: '下移业务SKU', exact: true }).click()
  await expect(settings.locator('li').first()).toHaveAttribute('data-column-order-id', 'productionRequirements')
  await settings.getByRole('button', { name: '上移业务SKU', exact: true }).click()
  await settings.locator('[data-column-order-id=sku]').dragTo(settings.locator('[data-column-order-id=productionRequirements]'))
  await expect(settings.locator('li').first()).toHaveAttribute('data-column-order-id', 'productionRequirements')
  await settings.getByRole('button', { name: '移动业务SKU', exact: true }).press('ArrowUp')
  await expect(settings.locator('li').first()).toHaveAttribute('data-column-order-id', 'sku')
  await settings.getByRole('button', { name: '下移业务SKU', exact: true }).click()
  await page.screenshot({ path: testInfo.outputPath('field-order-controls.png'), animations: 'disabled' })
  await settings.getByRole('button', { name: '完成', exact: true }).click()
  await expect(grid.getByRole('columnheader').nth(1)).toContainText('业务生产要求')
  await expect(grid.getByRole('columnheader').nth(2)).toContainText('业务SKU')
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-DRAFT')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  await expect(grid.getByRole('columnheader').nth(1)).toContainText('业务生产要求')
  await page.reload()
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  await expect(grid.getByRole('columnheader').nth(1)).toContainText('业务生产要求')
  await page.getByRole('button', { name: '字段顺序', exact: true }).click()
  await settings.getByRole('button', { name: '恢复默认', exact: true }).click()
  await settings.press('Escape')
  await expect(settings).not.toBeVisible()
  await expect(dialog.getByRole('button', { name: '字段顺序', exact: true })).toBeFocused()
  await expect(grid.getByRole('columnheader').nth(1)).toContainText('业务SKU')
})

test('reordered mixed columns keep paste, attachments, fill and keyboard navigation aligned', async ({ page }, testInfo) => {
  await openGrid(page, ['sales'], ['orderQuantity', 'productImages', 'sku', 'customerLogos'])
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  const quantity = dialog.getByLabel('第1行下单数量', { exact: true })
  await quantity.evaluate((element) => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16
    canvas.getContext('2d')!.fillRect(0, 0, 16, 16)
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]!), (character) => character.charCodeAt(0))
    const data = new DataTransfer()
    data.setData('text/plain', '2\t\tMIXED-SKU\t')
    data.setData('text/html', '<table><tr><td>2</td><td><img src="product.png"></td><td>MIXED-SKU</td><td><img src="logo.png"></td></tr></table>')
    data.items.add(new File([bytes], 'product.png', { type: 'image/png' }))
    data.items.add(new File([bytes], 'logo.png', { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(quantity).toHaveValue('2')
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('MIXED-SKU')
  const product = dialog.getByLabel('第1行产品图附件单元格', { exact: true })
  await expect(product.locator('img[alt="product.png"]')).toBeVisible()
  await expect(dialog.getByLabel('第1行LOGO图附件单元格', { exact: true }).locator('img[alt="logo.png"]')).toBeAttached()
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await quantity.focus()
  await quantity.press('Tab')
  await expect(product).toBeFocused()
  await product.press('Tab')
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toBeFocused()
  await dialog.getByLabel('第2行下单数量', { exact: true }).press('Control+d')
  await expect(dialog.getByLabel('第2行下单数量', { exact: true })).toHaveValue('2')
  await dialog.getByLabel('第2行产品图附件单元格', { exact: true }).press('Control+d')
  await expect(dialog.getByLabel('第2行产品图附件单元格', { exact: true }).locator('img[alt="product.png"]')).toBeVisible()
  await expect(dialog.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('')
  await page.screenshot({ path: testInfo.outputPath('reordered-mixed-grid.png'), animations: 'disabled' })
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('super admin has independent saved field orders for each creation identity', async ({ page }) => {
  await openGrid(page, ['super_admin', 'sales', 'design_dev', 'quoter'])
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('sales')
  await dialog.getByRole('button', { name: '字段顺序', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '字段顺序', exact: true })
  await settings.getByRole('button', { name: '下移业务SKU', exact: true }).click()
  await settings.getByRole('button', { name: '完成', exact: true }).click()
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('design_dev')
  await expect(dialog.getByRole('columnheader').nth(1)).toHaveText('SKU')
  await dialog.getByRole('button', { name: '字段顺序', exact: true }).click()
  await expect(settings.getByText('包装图', { exact: true })).toBeVisible()
  await expect(settings.getByText('售价', { exact: true })).toHaveCount(0)
  await settings.getByRole('button', { name: '下移SKU', exact: true }).click()
  await settings.getByRole('button', { name: '完成', exact: true }).click()
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('quoter')
  await expect(dialog.getByRole('columnheader').nth(1)).toHaveText('SKU')
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('sales')
  await expect(dialog.getByRole('columnheader').nth(1)).toContainText('业务生产要求')
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('design_dev')
  await expect(dialog.getByRole('columnheader').nth(1)).toContainText('订单类型')
})

test('storage failure keeps the new order usable and reports the persistence limitation', async ({ page }) => {
  await openGrid(page)
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('aibj.production-create.columns.')) throw new DOMException('blocked', 'SecurityError')
      write.call(this, key, value)
    }
  })
  await page.getByRole('button', { name: '字段顺序', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '字段顺序', exact: true })
  await settings.getByRole('button', { name: '下移业务SKU', exact: true }).click()
  await settings.getByRole('button', { name: '完成', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await expect(dialog.getByRole('columnheader').nth(1)).toContainText('业务生产要求')
  await expect(dialog.getByRole('status')).toContainText('浏览器未能保存')
})
