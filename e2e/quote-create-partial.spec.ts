import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { makePng } from '../shared/test-image-bytes'
import { selectFieldValue } from './fieldSelect'

for (const grid of [false, true]) {
  test(`${grid ? 'grid' : 'image'} creation saves valid rows, identifies every failure and retries only retained rows`, async ({ page }, testInfo) => {
    if (!grid && testInfo.project.name === 'narrow-desktop') await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'partial-test', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] } } }))
    await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
    await page.route('**/api/notifications**', (route) => route.fulfill({ json: { notifications: [], unreadCount: 0 } }))
    await page.route('**/api/quotes?*', (route) => route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0 } } }))
    if (grid) await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
    const calls: Array<{ sku: string; batch: string; sequence: string; filename: string; supplierNote: string }> = []
    let rejectBad = true
    await page.route('**/api/quotes', async (route) => {
      const headers = route.request().headers()
      const form = await new Request('http://localhost/api/quotes', { method: 'POST', headers, body: new Uint8Array(route.request().postDataBuffer()!) }).formData()
      const products = JSON.parse(String(form.get('products'))) as Array<{ sku: string; imageFields: string[]; supplierNote: string }>
      expect(products).toHaveLength(1)
      const product = products[0]
      const filename = (form.get(product.imageFields[0]) as File).name
      calls.push({ sku: product.sku, batch: headers['x-quote-upload-batch'], sequence: headers['x-quote-upload-seq'], filename, supplierNote: product.supplierNote })
      if (product.sku === 'SKU-2' && rejectBad) return route.fulfill({ status: 415, headers: { 'x-request-id': 'bad-product-request' }, json: { error: 'image_type_invalid', details: filename } })
      return route.fulfill({ json: { records: [{ localId: `local-${product.sku}`, recordId: null, status: 'pending' }] } })
    })
    await page.goto('/quotes')
    await page.getByRole('button', { name: '新建报价', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
    const files = Array.from({ length: 4 }, (_, index) => ({ name: `product-${index + 1}.png`, mimeType: 'image/png', buffer: makePng(64, 64) }))
    if (grid) {
      await dialog.getByRole('spinbutton', { name: '添加行数' }).fill('3')
      await dialog.getByRole('button', { name: '添加', exact: true }).click()
      for (let index = 0; index < files.length; index += 1) {
        await dialog.locator('input[type=file]').evaluate((input, row) => input.setAttribute('data-row', String(row)), index)
        await dialog.locator('input[type=file]').setInputFiles(files[index])
      }
    } else await dialog.locator('input[type=file]').first().setInputFiles(files)
    const field = (index: number, name: string, role: 'textbox' | 'combobox'): Locator => grid
      ? dialog.getByRole(role, { name: `第${index + 1}行 ${name}`, exact: true })
      : dialog.locator('[data-product-id]').nth(index).getByRole(role, { name: name === '客户名称' ? /^客户名称/ : name, exact: true })
    for (let index = 0; index < 4; index += 1) {
      await field(index, 'SKU', 'textbox').fill(`SKU-${index + 1}`)
      if (index < 2) await field(index, '供应商备注', 'textbox').fill(`供应商说明 ${index + 1}\n保留换行`)
      await field(index, '补充描述', 'textbox').fill(`产品 ${index + 1}`)
      await selectFieldValue(field(index, '材质', 'combobox'), 'S925')
      await selectFieldValue(field(index, '款式', 'combobox'), '戒指')
      if (index !== 2) await field(index, '客户名称', 'textbox').fill('测试客户')
    }
    if (!grid) {
      const card = dialog.locator('[data-product-id]').first()
      const note = await field(0, '供应商备注', 'textbox').boundingBox()
      for (const [name, role] of [['款式', 'combobox'], ['SKU', 'textbox']] as const) {
        const box = await field(0, name, role).boundingBox()
        expect(box!.y + box!.height).toBeLessThanOrEqual(note!.y)
      }
      await card.screenshot({ path: testInfo.outputPath('supplier-note-layout.png') })
    }
    // Two immediate clicks must share one in-flight submission.
    await dialog.getByRole('button', { name: '提交报价', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
    const result = dialog.getByRole('alert', { name: '报价保存结果' })
    await expect(result).toContainText('已保存 2 款，失败 2 款。')
    await expect(result).toContainText('原第 2 行 · SKU：SKU-2')
    await expect(result).toContainText('原第 3 行 · SKU：SKU-3')
    await expect(result).toContainText('product-2.png')
    await expect(result).toContainText('图片格式不支持')
    await expect(result).toContainText('请输入客户名称')
    await expect(result).toContainText('bad-product-request')
    await expect(dialog.locator('[data-product-id]')).toHaveCount(2)
    expect(calls.map((call) => call.sku)).toEqual(['SKU-1', 'SKU-2', 'SKU-4'])
    expect(calls.map((call) => call.supplierNote)).toEqual(['供应商说明 1\n保留换行', '供应商说明 2\n保留换行', ''])
    await result.screenshot({ path: testInfo.outputPath('partial-result.png') })
    await result.getByRole('button', { name: '定位', exact: true }).first().click()
    await expect(field(0, 'SKU', 'textbox')).toHaveValue('SKU-2')
    await expect(field(0, '供应商备注', 'textbox')).toHaveValue('供应商说明 2\n保留换行')
    await expect(field(1, 'SKU', 'textbox')).toHaveValue('SKU-3')
    await field(1, '客户名称', 'textbox').fill('补齐客户')
    rejectBad = false
    await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(calls.map((call) => call.sku)).toEqual(['SKU-1', 'SKU-2', 'SKU-4', 'SKU-2', 'SKU-3'])
    expect(calls.map((call) => call.sequence)).toEqual(['1', '2', '4', '2', '3'])
    expect(calls.map((call) => call.filename)).toEqual(['product-1.png', 'product-2.png', 'product-4.png', 'product-2.png', 'product-3.png'])
    expect(new Set(calls.map((call) => call.batch)).size).toBe(1)
  })

  test(`${grid ? 'grid' : 'image'} creation still submits after the selected local image file is deleted from disk`, async ({ page }) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aibj-deleted-image-'))
    const tempFile = path.join(tempDir, 'a1817420280fe29d40beeb5ea61c16de.png')
    const pngBytes = makePng(64, 64)
    fs.writeFileSync(tempFile, pngBytes)
    try {
      await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'deleted-file-test', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] } } }))
      await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
      await page.route('**/api/notifications**', (route) => route.fulfill({ json: { notifications: [], unreadCount: 0 } }))
      await page.route('**/api/quotes?*', (route) => route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0 } } }))
      if (grid) await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
      const uploaded: Array<{ name: string; size: number }> = []
      await page.route('**/api/quotes', async (route) => {
        const headers = route.request().headers()
        const form = await new Request('http://localhost/api/quotes', { method: 'POST', headers, body: new Uint8Array(route.request().postDataBuffer()!) }).formData()
        const products = JSON.parse(String(form.get('products'))) as Array<{ sku: string; imageFields: string[] }>
        const file = form.get(products[0].imageFields[0]) as File
        uploaded.push({ name: file.name, size: file.size })
        return route.fulfill({ json: { records: [{ localId: `local-${products[0].sku}`, recordId: null, status: 'pending' }] } })
      })
      await page.goto('/quotes')
      await page.getByRole('button', { name: '新建报价', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
      if (grid) {
        await dialog.locator('input[type=file]').evaluate((input) => input.setAttribute('data-row', '0'))
        await dialog.locator('input[type=file]').setInputFiles(tempFile)
      } else {
        await dialog.locator('input[type=file]').first().setInputFiles(tempFile)
      }
      await expect(dialog.locator('[data-product-id] img')).toHaveCount(1)
      // Remove the underlying disk file before submitting to reproduce cache cleanup / temp file deletion.
      fs.unlinkSync(tempFile)
      const field = (name: string, role: 'textbox' | 'combobox'): Locator => grid
        ? dialog.getByRole(role, { name: `第1行 ${name}`, exact: true })
        : dialog.locator('[data-product-id]').first().getByRole(role, { name: name === '客户名称' ? /^客户名称/ : name, exact: true })
      await field('SKU', 'textbox').fill('GSN2710')
      await field('补充描述', 'textbox').fill('925银+铑镀+莫桑1克拉请报价')
      await selectFieldValue(field('材质', 'combobox'), 'S925')
      await selectFieldValue(field('款式', 'combobox'), '戒指')
      await field('客户名称', 'textbox').fill('Rawan')
      await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      expect(uploaded).toEqual([{ name: 'a1817420280fe29d40beeb5ea61c16de.png', size: pngBytes.length }])
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })
}
