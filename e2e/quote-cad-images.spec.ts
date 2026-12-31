import { expect, test, type Request } from '@playwright/test'
import ExcelJS from 'exceljs'
import { makePng } from '../shared/test-image-bytes'
import { selectFieldValue } from './fieldSelect'

async function readForm(request: Request) {
  return new globalThis.Request('http://localhost', { method: 'POST', headers: request.headers(), body: new Uint8Array(request.postDataBuffer()!) }).formData()
}
const image = (name: string) => ({ name, mimeType: 'image/png', buffer: makePng(64, 64) })

for (const grid of [false, true]) {
  test(`${grid ? 'grid' : 'card'} quote keeps optional CAD separate from product recognition`, async ({ page }, testInfo) => {
    let saved = false
    let recognized = false
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'cad-sales', name: 'CAD测试', roles: [{ code: 'sales', name: '业务员' }, { code: 'design_dev', name: '设计开发' }] } } })
      if (path === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
      if (path === '/api/quotes/pre-recognition') {
        const form = await readForm(route.request())
        expect(form.getAll('image').map((file) => (file as File).name)).toEqual(['product.png'])
        recognized = true
        return route.fulfill({ json: { jobId: '11111111-1111-4111-8111-111111111111', clientProductId: form.get('clientProductId'), status: 'completed', outputResult: '按图制作', lastError: null } })
      }
      if (path === '/api/quotes' && route.request().method() === 'POST') {
        const form = await readForm(route.request())
        const [product] = JSON.parse(String(form.get('products'))) as Array<{ imageFields: string[]; cadImageFields: string[] }>
        expect(product.imageFields.map((field) => (form.get(field) as File).name)).toEqual(['product.png'])
        expect(product.cadImageFields.map((field) => (form.get(field) as File).name)).toEqual(['cad.png'])
        saved = true
        return route.fulfill({ json: { records: [{ localId: 'cad-quote', recordId: null, status: 'pending' }] } })
      }
      return route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0 }, notifications: [], unreadCount: 0, users: [], records: [] } })
    })
    if (grid) await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
    await page.goto('/quotes')
    await page.getByRole('button', { name: '新建报价', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
    if (grid) {
      await dialog.getByRole('button', { name: '第1行添加产品图片', exact: true }).click()
      await dialog.locator('input[type=file]').setInputFiles(image('product.png'))
      await dialog.getByRole('button', { name: '第1行添加CAD图', exact: true }).click()
      await dialog.locator('input[type=file]').setInputFiles(image('cad.png'))
    } else {
      await dialog.locator('input[type=file]').first().setInputFiles(image('product.png'))
      await dialog.getByLabel('选择CAD图', { exact: true }).setInputFiles(image('cad.png'))
      await dialog.getByRole('button', { name: '删除CAD图 cad.png', exact: true }).click()
      await dialog.locator('[data-quote-cad-field]').evaluate((element, bytes) => {
        const data = new DataTransfer()
        data.items.add(new File([new Uint8Array(bytes)], 'cad.png', { type: 'image/png' }))
        element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      }, Array.from(makePng(64, 64)))
      await expect(dialog.locator('[data-product-id]')).toHaveCount(1)
      await expect(dialog.getByRole('button', { name: '删除CAD图 cad.png', exact: true })).toBeVisible()
    }
    const field = (name: string, role: 'textbox' | 'combobox') => grid
      ? dialog.getByRole(role, { name: `第1行 ${name}`, exact: true })
      : dialog.locator('[data-product-id]').getByRole(role, { name: name === '客户名称' ? /^客户名称/ : name, exact: true })
    await field('补充描述', 'textbox').fill('按图制作')
    await field('客户名称', 'textbox').fill('CAD测试客户')
    await selectFieldValue(field('材质', 'combobox'), 'S925')
    await selectFieldValue(field('款式', 'combobox'), '戒指')
    if (!grid) {
      await dialog.getByRole('button', { name: 'AI识别', exact: true }).click()
      await expect.poll(() => recognized).toBe(true)
      await expect(dialog.getByRole('button', { name: 'AI识别', exact: true })).toBeEnabled()
    }
    await dialog.screenshot({ path: testInfo.outputPath('quote-cad.png') })
    await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
    await expect.poll(() => saved).toBe(true)
    await expect(dialog).toHaveCount(0)
  })
}

for (const grid of [false, true]) {
  test(`${grid ? 'grid' : 'card'} hides quote CAD upload for ordinary sales`, async ({ page }) => {
    await page.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'sales', name: '普通业务员', roles: [{ code: 'sales', name: '业务员' }] } } })
      return route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0 }, notifications: [], unreadCount: 0, records: [] } })
    })
    if (grid) await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
    await page.goto('/quotes')
    await page.getByRole('button', { name: '新建报价', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
    if (grid) {
      await expect(dialog.getByRole('columnheader', { name: 'CAD图（选填）' })).toHaveCount(0)
      await dialog.getByRole('textbox', { name: '第1行 SKU', exact: true }).evaluate((element) => {
        const data = new DataTransfer()
        data.setData('text/html', '<table><tr><td>CAD图</td><td>客户名称</td></tr><tr><td><img src="data:image/png;base64,iVBORw0KGgo="></td><td>客户甲</td></tr></table>')
        element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      })
      await expect(dialog.getByRole('alert')).toHaveText('报价阶段仅设计开发可上传CAD图。')
      await expect(dialog.getByRole('textbox', { name: '第1行 客户名称' })).toHaveValue('')
      await expect(dialog.locator('[data-image-row="0"] img')).toHaveCount(0)
      await dialog.getByRole('button', { name: '第1行添加产品图片', exact: true }).click()
      await dialog.locator('input[type=file]').setInputFiles(image('product.png'))
    } else {
      await dialog.locator('input[type=file]').first().setInputFiles(image('product.png'))
      await expect(dialog.locator('[data-quote-cad-field]')).toHaveCount(0)
    }
    await expect(dialog.getByRole('img', { name: 'product.png', exact: true })).toBeVisible()
    if (!grid) {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('报价')
      sheet.addRow(['补充描述', '材质', '款式', '客户名称', '图片', 'CAD图'])
      sheet.addRow(['按图制作', 'S925', '戒指', '客户甲'])
      const imageId = workbook.addImage({ base64: makePng(64, 64).toString('base64'), extension: 'png' })
      sheet.addImage(imageId, { tl: { col: 4, row: 1 }, ext: { width: 64, height: 64 } })
      sheet.addImage(imageId, { tl: { col: 5, row: 1 }, ext: { width: 64, height: 64 } })
      await dialog.getByRole('tab', { name: 'Excel 导入', exact: true }).click()
      await dialog.getByLabel('选择 Excel 文件').setInputFiles({ name: '含CAD图.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) })
      await expect(dialog.getByRole('alert')).toHaveText('报价阶段仅设计开发可上传CAD图。')
      await expect(dialog.locator('[data-product-id]')).toHaveCount(1)
    }
  })
}

for (const keepCad of [true, false]) {
  test(`production inherits CAD with remove/restore and optional empty CAD, keep=${keepCad}`, async ({ page }, testInfo) => {
    const sourceUrl = `data:image/png;base64,${makePng(64, 64).toString('base64')}`
    let created = false
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'cad-sales', name: 'CAD测试', roles: [{ code: 'sales', name: '业务员' }] } } })
      if (path === '/api/quotes') return route.fulfill({ json: { quotes: [{ localId: 'cad-local', feishuRecordId: 'cad-record', sku: 'CAD-001', style: '戒指', material: 'S925', status: '审核通过', canCopy: true, salespersonUnionId: 'cad-sales', salesperson: 'CAD测试', description: '按图制作', image: sourceUrl, images: [{ id: 'asset:product', name: 'product.png', url: sourceUrl }], cadImages: [{ id: 'asset:cad', name: 'source-cad.png', url: sourceUrl }] }], total: 1, summary: { all: 1, approved: 1 } } })
      if (path === '/api/production-orders/defaults') return route.fulfill({ json: { sku: 'CAD-001', productionRequirements: '按图制作' } })
      if (path === '/api/quotes/cad-record/production-orders') {
        const request = route.request()
        const form = request.headers()['content-type']?.includes('multipart') ? await readForm(request) : null
        const payload = form ? JSON.parse(String(form.get('payload'))) : request.postDataJSON()
        expect(payload.cadImageKeepIds).toEqual(keepCad ? ['asset:cad'] : [])
        expect(payload.productImageKeepIds).toEqual(['asset:product'])
        if (keepCad) expect((form?.get('cadImages') as File)?.name).toBe('extra-cad.png')
        created = true
        return route.fulfill({ status: 201, json: { orderId: 'cad-order' } })
      }
      return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
    })
    await page.goto('/quotes')
    const row = page.getByRole('row').filter({ hasText: 'CAD-001' })
    await row.getByRole('button', { name: '按此报价创建生产单', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '创建生产单', exact: true })
    await expect(dialog.getByText('原报价CAD图', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '删除source-cad.png', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '恢复source-cad.png', exact: true })).toBeVisible()
    if (keepCad) {
      await dialog.getByRole('button', { name: '恢复source-cad.png', exact: true }).click()
      await dialog.getByLabel('选择CAD图', { exact: true }).setInputFiles(image('extra-cad.png'))
      await expect(dialog.getByText('extra-cad.png', { exact: true })).toBeVisible()
    }
    await dialog.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
    await dialog.getByRole('radiogroup', { name: '需要确认CAD图', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
    await dialog.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
    const create = dialog.getByRole('button', { name: '创建生产单', exact: true })
    await create.click()
    await expect(dialog.getByRole('alert')).toContainText('请选择紧急程度')
    await expect(dialog.getByRole('alert')).toContainText('请填写下单数量')
    expect(created).toBe(false)
    await dialog.getByRole('radio', { name: '正常交期', exact: true }).click()
    await dialog.getByRole('spinbutton', { name: /^下单数量/ }).fill('1')
    await dialog.getByLabel('选择CAD图', { exact: true }).scrollIntoViewIfNeeded()
    await dialog.screenshot({ path: testInfo.outputPath('production-cad.png') })
    await create.click()
    await expect.poll(() => created).toBe(true)
    await expect(dialog).toHaveCount(0)
  })
}
