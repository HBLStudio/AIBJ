import { expect, test } from '@playwright/test'

const userPayload = {
  user: { unionId: 'e2e-sales-union', name: '测试业务员', enName: null, email: 'sales@example.com', avatarUrl: null, roles: [{ code: 'sales', name: '业务员' }, { code: 'design_dev', name: '设计开发' }] },
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0 } }) }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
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

test('maps reordered CAD and product image columns independently', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  await dialog.getByRole('textbox', { name: '第1行 SKU', exact: true }).evaluate((element) => {
    const data = new DataTransfer()
    const image = '<img src="data:image/png;base64,iVBORw0KGgo=">'
    data.setData('text/html', `<table><tr><td>CAD图</td><td>产品图片</td><td>客户名称</td></tr><tr><td>${image}${image}</td><td>${image}</td><td>客户甲</td></tr><tr><td></td><td>${image}</td><td>客户乙</td></tr></table>`)
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(dialog.locator('[data-image-row="0"][data-image-slot="cadImages"] img')).toHaveCount(2)
  await expect(dialog.locator('[data-image-row="0"][data-image-slot="images"] img')).toHaveCount(1)
  await expect(dialog.locator('[data-image-row="1"][data-image-slot="cadImages"] img')).toHaveCount(0)
  await expect(dialog.locator('[data-image-row="1"][data-image-slot="images"] img')).toHaveCount(1)
  await expect(dialog.getByRole('textbox', { name: '第2行 客户名称', exact: true })).toHaveValue('客户乙')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('does not append flattened clipboard images to HTML-positioned product cells', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  await dialog.getByRole('combobox', { name: '第1行 材质' }).evaluate((element) => {
    const colors = ['red', 'blue', 'green', 'gold', 'purple']
    const images = colors.map((color) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 8
      const context = canvas.getContext('2d')!
      context.fillStyle = color
      context.fillRect(0, 0, 8, 8)
      return canvas.toDataURL('image/png')
    })
    const rows = [
      '<tr><td>SKU</td><td>补充描述</td><td>材质</td><td>款式</td><td>客户名称</td><td>图片</td></tr>',
      ...images.map((image, index) => `<tr><td>SKU-${index}</td><td>产品${index}</td><td>S925</td><td>戒指</td><td>客户${index}</td><td><img src="${image}"></td></tr>`),
    ]
    const fallback = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const data = new DataTransfer()
    data.setData('text/plain', 'SKU\t补充描述\t材质\t款式\t客户名称\t图片\n' + images.map((_, index) => `SKU-${index}\t产品${index}\tS925\t戒指\t客户${index}\t`).join('\n'))
    data.setData('text/html', `<table>${rows.join('')}</table>`)
    data.items.add(new File([fallback], 'flattened-selection-a.png', { type: 'image/png' }))
    data.items.add(new File([fallback], 'flattened-selection-b.png', { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })

  for (let row = 0; row < 5; row++) {
    await expect(dialog.locator(`[data-image-row="${row}"] img`)).toHaveCount(1)
    await expect(dialog.getByRole('textbox', { name: `第${row + 1}行 客户名称` })).toHaveValue(`客户${row}`)
  }
  const pastedColors = await dialog.locator('[data-image-row] img').evaluateAll(async (images) => Promise.all(images.map(async (image) => {
    const bitmap = await createImageBitmap(await (await fetch((image as HTMLImageElement).src)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0, 1, 1)
    bitmap.close()
    return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3)
  })))
  expect(pastedColors).toEqual([[255, 0, 0], [0, 0, 255], [0, 128, 0], [255, 215, 0], [128, 0, 128]])
  await expect(dialog.locator('[data-image-row="5"] img')).toHaveCount(0)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})
