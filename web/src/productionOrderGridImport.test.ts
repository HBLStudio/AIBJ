import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { readSheet } from 'read-excel-file/browser'
import { makePng } from '../../shared/test-image-bytes'
import { MAX_EXCEL_IMPORT_BYTES } from '../../shared/upload-limits'
import { appendImportedProductionRows, GRID_MAX_ROWS, newGridRow, PRODUCTION_GRID_TEMPLATE } from './productionOrderGridModel'
import { parseProductionOrderGridBuffer, productionGridImportColumns as headers } from './productionOrderGridImport'

const values: Record<string, string> = {
  业务SKU: '000123', 订单类型: '大货', 需确认CAD图: '是', 需要确认CAD图: '是', 需产品影像: '否', 是否需要提供产品影像: '否', 需确认版种: '否', 需要确认版种: '否', 紧急程度: '正常交期',
  下单数量: '2', 款式: '戒指', 材质: 'S925', 预计大货数量: '50', 马帮单号: 'MB-001', 马帮订单: 'MB-001',
  客户售价: '12.5', 售价: '12.5', 售价币种: 'EUR', 售价单位: 'EUR', 客户版费: '0', 生产要求: '第一行\n第二行', 报价明细: '工费说明', 业务备注: '客户备注', 备注: '客户备注', 生产单业务备注: '客户备注',
}
async function workbook(options: { headers?: string[]; count?: number; images?: boolean; overrides?: Record<string, string>; gap?: boolean; skipFirstImageColumn?: string } = {}) {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('生产单')
  const columns = options.headers ?? [...headers]
  sheet.addRow(columns)
  if (options.gap) sheet.addRow([])
  for (let i = 0; i < (options.count ?? 1); i++) {
    const row = sheet.addRow(columns.map((name) => ({ ...values, ...options.overrides })[name] ?? ''))
    if (options.images !== false) for (const label of columns.filter((name) => /^(产品图\d*|LOGO图|客户 Logo)$/.test(name))) {
      if (i === 0 && label === options.skipFirstImageColumn) continue
      const col = columns.indexOf(label)
      if (col >= 0) {
        const imageId = book.addImage({ base64: `data:image/png;base64,${makePng(40 + col, 40).toString('base64')}`, extension: 'png' })
        sheet.addImage(imageId, { tl: { col, row: row.number - 1 }, ext: { width: 40, height: 40 } })
      }
    }
  }
  const bytes = await book.xlsx.writeBuffer()
  return Uint8Array.from(new Uint8Array(bytes)).buffer
}

test('imports bead orders with blank or conflicting workflow choices and preserves images', async () => {
  for (const choice of ['', '是']) {
    const [row] = await parseProductionOrderGridBuffer('bead.xlsx', await workbook({
      headers: [...headers].reverse(), overrides: { 订单类型: '串珠款', 需要确认CAD图: choice, 需要确认版种: choice },
    }))
    assert.deepEqual(row.orderType, ['串珠款'])
    assert.equal(row.needsCadConfirmation, false)
    assert.equal(row.needsMold, false)
    assert.equal(row.sku, '000123')
    assert.deepEqual(row.attachments!.map(({ slot }) => slot), ['productImages', 'customerLogos'])
  }
})

test('imports existing mold headers using the renamed business field', async () => {
  for (const legacy of ['需要确认版种', '需要确认模具', '是否需要确认模具', '是否需要模具']) {
    const [row] = await parseProductionOrderGridBuffer('legacy.xlsx', await workbook({
      headers: headers.map((label) => label === '需确认版种' ? legacy : label), overrides: { [legacy]: '否' },
    }))
    assert.equal(row!.needsMold, false)
  }
})

test('imports all fields and maps product and logo images even when columns move', async () => {
  const [row] = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ headers: [...headers].reverse() }))
  assert.equal(row!.sku, '000123')
  assert.deepEqual(row!.orderType, ['大货'])
  assert.equal(row!.needsCadConfirmation, true)
  assert.equal(row!.needsProductImages, false)
  assert.equal(row!.needsMold, false)
  assert.equal(row!.saleCurrency, 'EUR')
  assert.equal(row!.salePrice, '12.5')
  assert.equal(row!.customerVersionFee, '0')
  assert.equal(row!.productionRequirements, '第一行\n第二行')
  assert.equal(row!.mabangOrder, 'MB-001')
  assert.deepEqual(row!.attachments!.map(({ slot }) => slot), ['productImages', 'customerLogos'])
  assert.ok(row!.attachments!.every(({ file }) => file.size && file.type === 'image/png'))
})

test('imports numbered product columns by numeric suffix when reordered and without the old product header', async () => {
  const columns = [...headers.filter((name) => name !== '产品图'), '产品图10', '产品图2', '产品图1']
  const [row] = await parseProductionOrderGridBuffer('numbered.xlsx', await workbook({ headers: columns }))
  const products = row.attachments!.filter(({ slot }) => slot === 'productImages')
  assert.equal(products.length, 3)
  assert.deepEqual(products.map(({ file }) => file.name), ['image4.png', 'image3.png', 'image2.png'])
  assert.equal(row.attachments!.filter(({ slot }) => slot === 'customerLogos').length, 1)
})

test('keeps the original product column and skips blank numbered cells without shifting rows', async () => {
  const columns = [...headers, '产品图1', '产品图3']
  const rows = await parseProductionOrderGridBuffer('gaps.xlsx', await workbook({ headers: columns, gap: true, count: 2, skipFirstImageColumn: '产品图1' }))
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.attachments!.filter(({ slot }) => slot === 'productImages').length), [2, 3])
})

test('numbered image-only rows are retained and invalid numbered cells report their source row and column', async () => {
  const columns = [...headers.filter((name) => name !== '产品图'), '产品图2']
  const overrides = Object.fromEntries(columns.map((name) => [name, '']))
  const rows = await parseProductionOrderGridBuffer('images-only.xlsx', await workbook({ headers: columns, overrides }))
  assert.equal(rows[0].attachments!.filter(({ slot }) => slot === 'productImages').length, 1)
  await assert.rejects(parseProductionOrderGridBuffer('bad.xlsx', await workbook({ headers: columns, images: false, overrides: { 产品图2: 'C:\\photo.png' } })), /Excel 第 2 行.*产品图2.*嵌入实际图片/)
  await assert.rejects(parseProductionOrderGridBuffer('duplicate.xlsx', await workbook({ headers: [...columns, '产品图2'] })), /重复列名/)
  await assert.rejects(parseProductionOrderGridBuffer('bad-header.xlsx', await workbook({ headers: [...headers, '产品图0'] })), /产品图0.*列名/)
})

test('imports an embedded product image above 16MB without changing its bytes', async () => {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('生产单')
  sheet.addRow([...headers])
  sheet.addRow(headers.map((name) => values[name] ?? ''))
  const image = Buffer.concat([makePng(40, 40), Buffer.alloc(17 * 1024 * 1024)])
  const id = book.addImage({ base64: `data:image/png;base64,${image.toString('base64')}`, extension: 'png' })
  sheet.addImage(id, { tl: { col: headers.indexOf('产品图'), row: 1 }, ext: { width: 40, height: 40 } })
  const [row] = await parseProductionOrderGridBuffer('large-image.xlsx', Uint8Array.from(new Uint8Array(await book.xlsx.writeBuffer())).buffer)
  assert.equal(row.attachments!.length, 1)
  assert.deepEqual(Buffer.from(await row.attachments![0].file.arrayBuffer()), image)
})

test('an otherwise empty row containing a numbered image path is rejected with its actual row and column', async () => {
  const columns = [...headers.filter((name) => name !== '产品图'), '产品图1']
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await workbook({ headers: columns }))
  book.worksheets[0]!.addRow(columns.map((name) => name === '产品图1' ? 'C:\\photo.png' : ''))
  await assert.rejects(parseProductionOrderGridBuffer('paths.xlsx', Uint8Array.from(new Uint8Array(await book.xlsx.writeBuffer())).buffer), /Excel 第 3 行.*产品图1.*嵌入实际图片/)
})

test('production workbooks are not rejected by the former 128MB file cap', async () => {
  const zip = await JSZip.loadAsync(await workbook())
  zip.file('unused-padding.bin', new Uint8Array(MAX_EXCEL_IMPORT_BYTES))
  const buffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' })
  assert.ok(buffer.byteLength > MAX_EXCEL_IMPORT_BYTES)
  const [row] = await parseProductionOrderGridBuffer('large-workbook.xlsx', buffer)
  assert.equal(row.sku, '000123')
  assert.deepEqual(row.attachments!.map(({ slot }) => slot), ['productImages', 'customerLogos'])
})

test('historical boolean Excel headers stay compatible and mixed duplicate aliases are rejected', async () => {
  for (const cad of ['需要确认CAD图', '是否需要确认CAD', '是否需要确认 CAD']) {
    const columns = headers.map((header) => header === '需确认CAD图' ? cad : header === '需确认版种' ? '是否需要确认版种' : header)
    const [row] = await parseProductionOrderGridBuffer('legacy.xlsx', await workbook({ headers: columns, overrides: { [cad]: '是', 是否需要确认版种: '否' } }))
    assert.equal(row.needsCadConfirmation, true)
    assert.equal(row.needsMold, false)
  }
  await assert.rejects(parseProductionOrderGridBuffer('duplicate.xlsx', await workbook({ headers: [...headers, '是否需要确认CAD'] })), /重复列名/)
})

test('new and legacy business requirement headers map to the same field', async () => {
  for (const label of ['生产要求', '业务生产要求']) {
    const columns = headers.map((header) => header === '生产要求' ? label : header)
    const [row] = await parseProductionOrderGridBuffer('requirements.xlsx', await workbook({ headers: columns, overrides: { [label]: '第一行\n第二行' } }))
    assert.equal(row!.productionRequirements, '第一行\n第二行')
  }
  await assert.rejects(parseProductionOrderGridBuffer('requirements.xlsx', await workbook({ headers: [...headers, '业务生产要求'] })), /重复列名/)
})

test('keeps the former customer logo header compatible with the unchanged attachment key', async () => {
  const oldHeaders = headers.map((label) => label === 'LOGO图' ? '客户 Logo' : label)
  const [row] = await parseProductionOrderGridBuffer('legacy-orders.xlsx', await workbook({ headers: oldHeaders }))
  assert.deepEqual(row!.attachments!.map(({ slot }) => slot), ['productImages', 'customerLogos'])
  assert.ok(row!.attachments!.every(({ file }) => file.size && file.type === 'image/png'))
})

test('new and old business remark headers retain the same remark field without duplicate aliases', async () => {
  for (const label of ['业务备注', '备注', '生产单业务备注']) {
    const columns = headers.map((header) => ['业务备注', '生产单业务备注'].includes(header) ? label : header)
    const [row] = await parseProductionOrderGridBuffer('remarks.xlsx', await workbook({ headers: columns }))
    assert.equal(row!.remark, '客户备注')
  }
  for (const label of ['备注', '业务备注', '生产单业务备注']) {
    await assert.rejects(parseProductionOrderGridBuffer('remarks.xlsx', await workbook({ headers: [...headers, label] })), /重复列名/)
  }
})

test('imports a handler by exact name or union ID and keeps older templates compatible', async () => {
  const handlers = [{ unionId: 'on_follower_1', name: '测试跟单员' }]
  const imported = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ overrides: { 跟单员: '测试跟单员' } }), 'sales', handlers)
  assert.equal(imported[0]!.handlerId, 'on_follower_1')
  const byId = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ overrides: { 跟单员: 'on_follower_1' } }), 'sales', handlers)
  assert.equal(byId[0]!.handlerId, 'on_follower_1')
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ overrides: { 跟单员: '陌生人员' } }), 'sales', handlers), /跟单员须从名单中选择/)
  const oldHeaders = headers.filter((label) => label !== '跟单员')
  const oldTemplate = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ headers: oldHeaders }))
  assert.equal(oldTemplate[0]!.handlerId, '')
})

test('keeps missing required data editable, defaults currency, and ignores DXF filenames', async () => {
  const [row] = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({
    headers: [...headers, 'DXF'], images: false, overrides: { 业务SKU: '', 售价币种: '', 订单类型: '样品', 需确认版种: '', DXF: 'logo.dxf' },
  }))
  assert.equal(row!.sku, '')
  assert.equal(row!.saleCurrency, 'USD')
  assert.equal(row!.needsMold, null)
  assert.deepEqual(row!.attachments, [])
})

test('skips empty rows without shifting embedded image mappings', async () => {
  const rows = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ gap: true }))
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.attachments!.length, 2)
})

test('retains an image-only last row for completion in the grid', async () => {
  const overrides = Object.fromEntries(headers.map((name) => [name, '']))
  const rows = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ overrides }))
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.sku, '')
  assert.equal(rows[0]!.attachments!.length, 2)
})

test('a damaged file gives a readable error and does not expose parser internals', async () => {
  await assert.rejects(parseProductionOrderGridBuffer('broken.xlsx', new TextEncoder().encode('broken').buffer), /Excel 文件无法读取/)
})

test('rejects missing and duplicate headers with readable errors', async () => {
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ headers: headers.slice(1) })), /模板缺少列：业务SKU/)
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ headers: [...headers, '业务SKU'] })), /重复列名/)
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ headers: [...headers, '客户 Logo'] })), /重复列名/)
})

test('reports invalid options and picture paths with the original Excel row', async () => {
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ overrides: { 材质: '未知' } })), /Excel 第 2 行.*材质/)
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ images: false, overrides: { 产品图: 'C:\\product.png' } })), /Excel 第 2 行.*嵌入实际图片/)
})

test('caps imports at 100 rows and rejects unsupported file formats', async () => {
  const rows = await parseProductionOrderGridBuffer('orders.xlsx', await workbook({ count: GRID_MAX_ROWS, images: false }))
  assert.equal(rows.length, GRID_MAX_ROWS)
  await assert.rejects(parseProductionOrderGridBuffer('orders.xlsx', await workbook({ count: GRID_MAX_ROWS + 1, images: false })), /最多导入 100 行/)
  await assert.rejects(parseProductionOrderGridBuffer('orders.xls', new ArrayBuffer(0)), /另存为 .xlsx/)
})

test('replaces only the initial empty row and preserves drafts, files and submitted rows', () => {
  const imported = [newGridRow()]
  assert.deepEqual(appendImportedProductionRows([newGridRow()], imported), imported)
  const draft = { ...newGridRow(), sku: 'KEEP', ok: true }
  const result = appendImportedProductionRows([draft], imported)
  assert.equal(result[0], draft)
  assert.equal(result.length, 2)
  const withFile = { ...newGridRow(), attachments: [{ slot: 'dxfFiles' as const, file: new File(['dxf'], 'logo.dxf') }] }
  assert.equal(appendImportedProductionRows([withFile], imported)[0], withFile)
  assert.throws(() => appendImportedProductionRows(Array.from({ length: 100 }, newGridRow), imported), /导入后超过 100 行/)
})

test('download template uses the current grid headers and contains no sample orders or DXF column', async () => {
  const bytes = await readFile(new URL(`../public/${PRODUCTION_GRID_TEMPLATE}`, import.meta.url))
  const cells = await readSheet(Uint8Array.from(bytes).buffer)
  assert.deepEqual(cells, [[...headers.filter((label) => !['跟单员', '需产品影像'].includes(label)).flatMap((label) => label === '产品图' ? ['产品图1', '产品图2', '产品图3'] : [label]), '跟单员', '需产品影像']])
  assert.ok(!headers.includes('DXF'))
  await assert.rejects(parseProductionOrderGridBuffer(PRODUCTION_GRID_TEMPLATE, Uint8Array.from(bytes).buffer), /没有可导入的生产单/)
})

test('old Excel templates import an unanswered choice for the salesperson to fill', async () => {
  const [row] = await parseProductionOrderGridBuffer('old.xlsx', await workbook({ headers: headers.filter(label => label !== '需产品影像') }))
  assert.equal(row.needsProductImages, null)
})

test('legacy mabang header remains accepted', async () => {
  const columns = headers.map((label) => label === '马帮单号' ? '马帮订单' : label)
  const [row] = await parseProductionOrderGridBuffer('legacy.xlsx', await workbook({ headers: columns }))
  assert.equal(row.mabangOrder, 'MB-001')
})
