import { expect, test, type Page } from '@playwright/test'
import { dismissProductionIntro } from './production-first-visit'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { readSheet } from 'read-excel-file/browser'
import { gridColumns, gridAttachmentColumns, PRODUCTION_GRID_TEMPLATE } from '../web/src/productionOrderGridModel'

const headers = [...gridColumns.map(({ label }) => label), ...gridAttachmentColumns.filter(({ slot }) => slot !== 'dxfFiles').map(({ label }) => label)]

async function openGrid(page: Page) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'import-sales', name: '模板测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: { users: [{ unionId: 'on-import-follower', name: '导入跟单员' }] } }))
  await page.route('**/api/production-workspace**', (route) => route.fulfill({ json: {
    view: 'all', page: 1, pageSize: 10, total: 0, records: [], summary: { all: 0, done: 0, void: 0 },
    permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, actions: [] },
  } }))
  await page.route('**/api/production-workspace/public-columns', (route) => route.fulfill({ json: { columns: null } }))
  await page.route('**/api/production-workspace/personal-views', (route) => route.fulfill({ json: { views: [], maxViews: 20 } }))
  await page.goto('/production-orders')
  await dismissProductionIntro(page)
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  return page.getByRole('dialog', { name: '新建生产单', exact: true })
}

async function importFile(page: Page, count = 1, numbered = false, large = false, legacy = false) {
  const sourceHeaders = legacy ? headers.filter((label) => label !== '是否需要提供产品影像') : headers
  const columns = numbered ? [...sourceHeaders.filter((label) => label !== '产品图'), '产品图3', '产品图1', '产品图2'] : sourceHeaders
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('生产单')
  sheet.addRow(columns)
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
    return canvas.toDataURL('image/png')
  })
  const imageBytes = Buffer.from(image.split(',')[1], 'base64')
  const imageId = workbook.addImage({ base64: large ? `data:image/png;base64,${Buffer.concat([imageBytes, Buffer.alloc(17 * 1024 * 1024)]).toString('base64')}` : image, extension: 'png' })
  for (let row = 0; row < count; row++) {
    const values: Record<string, string> = { 业务SKU: `IMPORT-${row + 1}`, 订单类型: '样品', 需要确认CAD图: '否', 是否需要提供产品影像: row === 0 ? '是' : '否', 紧急程度: '正常交期',
      下单数量: '2', 款式: '戒指', 材质: 'S925', 售价: '12.5', 售价单位: 'CNY', 生产要求: '按图制作，保留换行\n第二行要求', 生产单业务备注: '客户业务备注' }
    sheet.addRow(columns.map((label) => values[label] ?? (label === '跟单员' ? '导入跟单员' : '')))
    for (const label of numbered ? ['产品图3', '产品图1', '产品图2', 'LOGO图'] : ['产品图', 'LOGO图']) {
      if (large && label === 'LOGO图') continue
      sheet.addImage(imageId, { tl: { col: columns.indexOf(label), row: row + 1 }, ext: { width: 64, height: 64 } })
    }
  }
  return { name: 'production.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) }
}

test('downloads the current blank template with no DXF column', async ({ page }) => {
  const dialog = await openGrid(page)
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载 Excel 模板', exact: true }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe(PRODUCTION_GRID_TEMPLATE)
  const bytes = await readFile((await download.path())!)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes as never)
  const imageChoiceColumn = book.worksheets[0].getRow(1).values as string[]
  for (let row = 2; row <= 101; row++) {
    expect(book.worksheets[0].getCell(row, headers.indexOf('订单类型') + 1).dataValidation.formulae).toEqual(['"样品,大货,串珠款"'])
    expect(book.worksheets[0].getCell(row, imageChoiceColumn.indexOf('是否需要提供产品影像')).dataValidation.formulae).toEqual(['"是,否"'])
  }
  expect(await readSheet(Uint8Array.from(bytes).buffer)).toEqual([[...headers.filter((label) => !['跟单员', '是否需要提供产品影像'].includes(label)).flatMap((label) => label === '产品图' ? ['产品图1', '产品图2', '产品图3'] : [label]), '跟单员', '是否需要提供产品影像']])
  expect(headers).not.toContain('DXF')
})

test('imports pictures and fields, adds DXF separately, and retries only failed rows', async ({ page }, testInfo) => {
  const dialog = await openGrid(page)
  const posts: Array<{ sku: string; remark: string; key: string; body: string; needsProductImages: boolean }> = []
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataBuffer()!.toString('utf8')
    const payload = JSON.parse(body.match(/name="payload"\r\n\r\n([^\r\n]+)/)![1]!)
    posts.push({ sku: payload.sku, remark: payload.remark, key: route.request().headers()['idempotency-key']!, body, needsProductImages: payload.needsProductImages })
    if (payload.sku === 'IMPORT-2' && posts.filter(({ sku }) => sku === 'IMPORT-2').length === 1) {
      return route.fulfill({ status: 400, json: { error: 'production_order_upload_invalid' } })
    }
    return route.fulfill({ status: 201, json: { orderId: `created-${payload.sku}` } })
  })
  await dialog.getByLabel('导入生产单 Excel', { exact: true }).setInputFiles(await importFile(page, 2, true))
  const rows = dialog.getByLabel('生产单编辑表格').locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('IMPORT-1')
  await expect(dialog.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('IMPORT-2')
  await expect(dialog.getByLabel('第1行业务生产要求', { exact: true })).toHaveValue('按图制作，保留换行\n第二行要求')
  await expect(dialog.getByRole('combobox', { name: '第1行跟单员', exact: true })).toHaveAttribute('data-value', 'on-import-follower')
  await expect(rows.first().locator('td[aria-label$="附件单元格"] img')).toHaveCount(4)
  await expect(rows.last().locator('td[aria-label$="附件单元格"] img')).toHaveCount(4)
  expect(posts).toHaveLength(0)
  await dialog.getByLabel('第1行添加DXF', { exact: true }).setInputFiles({ name: 'customer.dxf', mimeType: 'application/dxf', buffer: Buffer.from('0\nEOF') })
  await dialog.getByLabel('生产单编辑表格').evaluate((element) => { element.scrollLeft = 0 })
  await page.screenshot({ path: testInfo.outputPath('production-grid-import.png'), fullPage: true })
  await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('第 2 行')
  expect(posts.map(({ sku }) => sku)).toEqual(['IMPORT-1', 'IMPORT-2'])
  expect(posts[0]!.remark).toBe('客户业务备注')
  await expect(dialog.getByRole('columnheader', { name: '生产单业务备注', exact: true })).toHaveCount(1)
  expect(posts[0]!.body).toContain('on-import-follower')
  expect(posts[0]!.body).toContain('name="productImages"')
  expect(posts[0]!.body.match(/name="productImages"/g)).toHaveLength(3)
  expect(posts[0]!.body).toContain('name="customerLogos"')
  expect(posts[0]!.body).toContain('name="dxfFiles"')
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(posts.map(({ sku }) => sku)).toEqual(['IMPORT-1', 'IMPORT-2', 'IMPORT-2'])
  expect(posts.map(({ needsProductImages }) => needsProductImages)).toEqual([true, false, false])
  expect(posts[1]!.key).toBe(posts[2]!.key)
})

test('an imported product image above 16MB remains visible and reaches submission', async ({ page }) => {
  test.setTimeout(60_000)
  const dialog = await openGrid(page)
  let uploadedBytes = 0
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    uploadedBytes = route.request().postDataBuffer()!.length
    return route.fulfill({ status: 201, json: { orderId: 'large-import' } })
  })
  // Only the product column has a large image; other attachment types retain their existing limit.
  await dialog.getByLabel('导入生产单 Excel', { exact: true }).setInputFiles(await importFile(page, 1, false, true))
  await expect(dialog.getByLabel('生产单编辑表格').locator('tbody img')).toHaveCount(1)
  await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(uploadedBytes).toBeGreaterThan(17 * 1024 * 1024)
})

test('a legacy workbook without a product-image choice opens the exact cell for completion', async ({ page }) => {
  const dialog = await openGrid(page)
  const posts: string[] = []
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posts.push(route.request().postDataBuffer()!.toString('utf8'))
    return route.fulfill({ status: 201, json: { orderId: 'legacy-completed' } })
  })
  await dialog.getByLabel('导入生产单 Excel', { exact: true }).setInputFiles(await importFile(page, 1, false, false, true))
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('IMPORT-1')
  const imageChoice = dialog.getByRole('combobox', { name: '第1行是否需要提供产品影像', exact: true })
  await expect(imageChoice).toHaveText('请选择')
  await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(imageChoice).toBeFocused()
  expect(posts).toHaveLength(0)
  await imageChoice.click()
  await page.getByRole('option', { name: '否', exact: true }).click()
  await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(posts).toHaveLength(1)
  expect(posts[0]).toContain('"needsProductImages":false')
  expect(posts[0]).toContain('name="productImages"')
})

test('failed import preserves the draft and a valid import appends without overwriting', async ({ page }) => {
  const dialog = await openGrid(page)
  const input = dialog.getByLabel('导入生产单 Excel', { exact: true })
  await dialog.getByLabel('第1行 业务SKU', { exact: true }).fill('KEEP-DRAFT')
  await input.setInputFiles({ name: 'broken.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('invalid zip') })
  await expect(dialog.getByRole('alert')).toContainText('Excel 文件无法读取')
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-DRAFT')
  await input.setInputFiles(await importFile(page))
  await expect(dialog.getByLabel('生产单编辑表格').locator('tbody tr')).toHaveCount(2)
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-DRAFT')
  await expect(dialog.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('IMPORT-1')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.getByLabel('添加行数', { exact: true }).fill('98')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await input.setInputFiles(await importFile(page))
  await expect(dialog.getByRole('alert')).toContainText('导入后超过 100 行')
  await expect(dialog.getByLabel('生产单编辑表格').locator('tbody tr')).toHaveCount(100)
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-DRAFT')
})
