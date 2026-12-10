import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import {
  addContractExportImages,
  CONTRACT_EXPORT_CAD_SHARE,
  CONTRACT_EXPORT_LOGO_SHARE,
  CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE,
  contractExportImageAnchors,
  contractExportImageGrid,
} from './contract-export-images.js'
import { createSupplierContractWorkbook, resolveContractTemplatePath } from './contract-export-workbook.js'

const onePixelWebp = Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA', 'base64')

const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('image grid tiles by count instead of stacking in one column', () => {
  assert.deepEqual(contractExportImageGrid(1), { columns: 1, rows: 1 })
  assert.deepEqual(contractExportImageGrid(2, 241, 277), { columns: 2, rows: 1 })
  assert.deepEqual(contractExportImageGrid(3, 241, 277), { columns: 2, rows: 2 })
  assert.deepEqual(contractExportImageGrid(4, 241, 277), { columns: 2, rows: 2 })
  assert.deepEqual(contractExportImageGrid(5, 241, 277), { columns: 2, rows: 3 })
  assert.deepEqual(contractExportImageGrid(6, 241, 277), { columns: 2, rows: 3 })
  assert.deepEqual(contractExportImageGrid(3, 87, 277), { columns: 1, rows: 3 })
  assert.deepEqual(contractExportImageGrid(3, 30, 277), { columns: 1, rows: 3 })
})

test('logo and cad share the cell 30/70 when both exist', () => {
  const cellWidthPx = 241
  const cellHeightPx = 277
  const anchors = contractExportImageAnchors({
    count: 2,
    kinds: ['logo', 'cad'],
    column: 4,
    rowNumber: 4,
    cellWidthPx,
    cellHeightPx,
  })
  assert.equal(anchors.length, 2)
  const columnEmu = cellWidthPx * 9525
  const logo = anchors[0]
  const cad = anchors[1]
  assert.ok(logo)
  assert.ok(cad)
  const cadWidth = (cad.br.nativeColOff ?? 0) - (cad.tl.nativeColOff ?? 0)
  const logoWidth = (logo.br.nativeColOff ?? 0) - (logo.tl.nativeColOff ?? 0)
  assert.ok((cad.br.nativeColOff ?? 0) < columnEmu * CONTRACT_EXPORT_CAD_SHARE)
  assert.ok((logo.tl.nativeColOff ?? 0) > columnEmu * CONTRACT_EXPORT_CAD_SHARE * 0.95)
  assert.ok(cadWidth > logoWidth)
  assert.ok(Math.abs(cadWidth / columnEmu - CONTRACT_EXPORT_CAD_SHARE) < 0.08)
  assert.ok(Math.abs(logoWidth / columnEmu - CONTRACT_EXPORT_LOGO_SHARE) < 0.08)
  assert.ok((cad.tl.nativeColOff ?? 0) < columnEmu * 0.1)
  assert.ok((logo.br.nativeColOff ?? 0) > columnEmu * 0.9)
})

test('product and packaging share the cell 50/50 when both exist', () => {
  const cellWidthPx = 241
  const cellHeightPx = 277
  const anchors = contractExportImageAnchors({
    count: 2,
    kinds: ['product', 'packaging'],
    column: 4,
    rowNumber: 4,
    cellWidthPx,
    cellHeightPx,
  })
  assert.equal(anchors.length, 2)
  const columnEmu = cellWidthPx * 9525
  const product = anchors[0]
  const packaging = anchors[1]
  assert.ok(product)
  assert.ok(packaging)
  const productWidth = (product.br.nativeColOff ?? 0) - (product.tl.nativeColOff ?? 0)
  const packagingWidth = (packaging.br.nativeColOff ?? 0) - (packaging.tl.nativeColOff ?? 0)
  assert.ok((product.br.nativeColOff ?? 0) < columnEmu * CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE)
  assert.ok((packaging.tl.nativeColOff ?? 0) > columnEmu * CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE * 0.95)
  assert.ok(Math.abs(productWidth / columnEmu - CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE) < 0.08)
  assert.ok(Math.abs(packagingWidth / columnEmu - CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE) < 0.08)
  assert.ok((product.tl.nativeColOff ?? 0) < columnEmu * 0.1)
  assert.ok((packaging.br.nativeColOff ?? 0) > columnEmu * 0.9)
})

test('a single product or packaging still fills the cell', () => {
  const productOnly = contractExportImageAnchors({
    count: 1,
    kinds: ['product'],
    column: 4,
    rowNumber: 4,
    cellWidthPx: 241,
    cellHeightPx: 277,
  })
  const packagingOnly = contractExportImageAnchors({
    count: 1,
    kinds: ['packaging'],
    column: 4,
    rowNumber: 4,
    cellWidthPx: 241,
    cellHeightPx: 277,
  })
  const columnEmu = 241 * 9525
  assert.equal(productOnly.length, 1)
  assert.equal(packagingOnly.length, 1)
  assert.ok((productOnly[0]?.br.nativeColOff ?? 0) > columnEmu * 0.9)
  assert.ok((packagingOnly[0]?.br.nativeColOff ?? 0) > columnEmu * 0.9)
})

test('a single logo or cad still fills the cell', () => {
  const logoOnly = contractExportImageAnchors({
    count: 1,
    kinds: ['logo'],
    column: 4,
    rowNumber: 4,
    cellWidthPx: 241,
    cellHeightPx: 277,
  })
  const cadOnly = contractExportImageAnchors({
    count: 1,
    kinds: ['cad'],
    column: 4,
    rowNumber: 4,
    cellWidthPx: 241,
    cellHeightPx: 277,
  })
  const columnEmu = 241 * 9525
  assert.equal(logoOnly.length, 1)
  assert.equal(cadOnly.length, 1)
  assert.ok((logoOnly[0]?.br.nativeColOff ?? 0) > columnEmu * 0.9)
  assert.ok((cadOnly[0]?.br.nativeColOff ?? 0) > columnEmu * 0.9)
})

test('image anchors spread across the cell in EMUs, not a left-side strip', () => {
  const anchors = contractExportImageAnchors({
    count: 3,
    column: 7,
    rowNumber: 4,
    cellWidthPx: 241,
    cellHeightPx: 277,
  })
  assert.equal(anchors.length, 3)
  const columnEmu = 241 * 9525
  const half = columnEmu / 2
  assert.equal(anchors[0]?.tl.nativeCol, 6)
  assert.equal(anchors[1]?.tl.nativeCol, 6)
  assert.ok((anchors[0]?.tl.nativeColOff ?? 0) < half * 0.2)
  assert.ok((anchors[1]?.tl.nativeColOff ?? 0) > half * 0.8)
  assert.ok((anchors[2]?.tl.nativeColOff ?? 0) < half * 0.2)
  assert.ok((anchors[1]?.br.nativeColOff ?? 0) > columnEmu * 0.9)
  assert.ok((anchors[0]?.br.nativeRowOff ?? 0) < 277 * 9525 * 0.6)
  assert.ok((anchors[2]?.tl.nativeRowOff ?? 0) > 277 * 9525 * 0.4)
  assert.equal(anchors[0]?.editAs, 'twoCell')
})

test('workbook tiles three 图片 across the template cell', async () => {
  const result = await createSupplierContractWorkbook(
    [{
      material: 'S925',
      supplier: '银供应商',
      sku: 'SKU-IMG',
      productionRequirements: '抛光',
      quantity: 1,
      laborFee: 1,
      versionFee: 0,
      orderType: '大货',
      handler: '跟单',
      quoteNotes: '',
      cadImages: [{ fileToken: 'a' }, { fileToken: 'b' }, { fileToken: 'c' }],
      supplierRemarkImages: [],
      silverPrice: '',
      stoneWeight: '',
      singleSilverWeight: '',
      totalSilverWeight: '',
    }],
    {
      templatePath: resolveContractTemplatePath(),
      loadImage: async () => ({ buffer: PIXEL_PNG, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  assert.ok(sheet)
  const media = (sheet as ExcelJS.Worksheet & {
    _media?: Array<{ range?: { tl?: { nativeColOff?: number }; br?: { nativeColOff?: number }; ext?: unknown } }>
  })._media ?? []
  assert.equal(media.length, 3)
  const offsets = media.map((item) => item.range?.tl?.nativeColOff ?? 0)
  assert.ok(Math.max(...offsets) - Math.min(...offsets) > 800_000)
  assert.equal(media[0]?.range?.ext, undefined)
})

test('workbook converts webp CAD images to png before embedding', async () => {
  const result = await createSupplierContractWorkbook(
    [{
      material: 'S925',
      supplier: '银供应商',
      sku: 'SKU-WEBP',
      productionRequirements: '抛光',
      quantity: 1,
      laborFee: 1,
      versionFee: 0,
      orderType: '大货',
      handler: '跟单',
      quoteNotes: '',
      cadImages: [{ fileToken: 'webp-cad', name: 'cad.webp' }],
      supplierRemarkImages: [],
      silverPrice: '',
      stoneWeight: '',
      singleSilverWeight: '',
      totalSilverWeight: '',
    }],
    {
      templatePath: resolveContractTemplatePath(),
      loadImage: async () => ({ buffer: onePixelWebp, contentType: 'image/webp' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  const media = (sheet as ExcelJS.Worksheet & { _media?: unknown[] })._media ?? []
  assert.equal(media.length, 1)
})

test('workbook puts CAD on 70% and LOGO on 30% of 图片', async () => {
  const result = await createSupplierContractWorkbook(
    [{
      material: 'S925',
      supplier: '银供应商',
      sku: 'SKU-SPLIT',
      productionRequirements: '抛光',
      quantity: 1,
      laborFee: 1,
      versionFee: 0,
      orderType: '大货',
      handler: '跟单',
      quoteNotes: '',
      cadImages: [
        { fileToken: 'logo', kind: 'logo' },
        { fileToken: 'cad', kind: 'cad' },
      ],
      supplierRemarkImages: [],
      silverPrice: '',
      stoneWeight: '',
      singleSilverWeight: '',
      totalSilverWeight: '',
    }],
    {
      templatePath: resolveContractTemplatePath(),
      loadImage: async () => ({ buffer: PIXEL_PNG, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  assert.ok(sheet)
  const media = (sheet as ExcelJS.Worksheet & {
    _media?: Array<{ range?: { tl?: { nativeColOff?: number }; br?: { nativeColOff?: number } } }>
  })._media ?? []
  assert.equal(media.length, 2)
  const widths = media.map((item) => (item.range?.br?.nativeColOff ?? 0) - (item.range?.tl?.nativeColOff ?? 0))
  const left = Math.min(...media.map((item) => item.range?.tl?.nativeColOff ?? 0))
  const right = Math.max(...media.map((item) => item.range?.br?.nativeColOff ?? 0))
  assert.ok(Math.max(...widths) > Math.min(...widths) * 1.8)
  assert.ok(left < 200_000)
  assert.ok(right - left > 1_000_000)
})

test('workbook puts product on 50% and packaging on 50% of 图片', async () => {
  const result = await createSupplierContractWorkbook(
    [{
      material: '不锈钢',
      supplier: '骏娅不锈钢',
      sku: 'SKU-PACK',
      productionRequirements: '抛光',
      quantity: 1,
      laborFee: 1,
      versionFee: 0,
      orderType: '大货',
      handler: '跟单',
      quoteNotes: '',
      cadImages: [
        { fileToken: 'prod', kind: 'product' },
        { fileToken: 'pack', kind: 'packaging' },
      ],
      supplierRemarkImages: [],
      silverPrice: '',
      stoneWeight: '',
      singleSilverWeight: '',
      totalSilverWeight: '',
    }],
    {
      templatePath: resolveContractTemplatePath(),
      loadImage: async () => ({ buffer: PIXEL_PNG, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('骏娅不锈钢-非银')
  assert.ok(sheet)
  const media = (sheet as ExcelJS.Worksheet & {
    _media?: Array<{ range?: { tl?: { nativeColOff?: number }; br?: { nativeColOff?: number } } }>
  })._media ?? []
  assert.equal(media.length, 2)
  const widths = media.map((item) => (item.range?.br?.nativeColOff ?? 0) - (item.range?.tl?.nativeColOff ?? 0))
  const left = Math.min(...media.map((item) => item.range?.tl?.nativeColOff ?? 0))
  const right = Math.max(...media.map((item) => item.range?.br?.nativeColOff ?? 0))
  assert.ok(Math.abs(widths[0]! - widths[1]!) / Math.max(...widths) < 0.2)
  assert.ok(left < 200_000)
  assert.ok(right - left > 1_000_000)
})

test('workbook places 样品费 before 版费 and does not embed supplier remark images', async () => {
  const result = await createSupplierContractWorkbook(
    [{
      material: 'S925',
      supplier: '银供应商',
      sku: 'SKU-SHOT',
      productionRequirements: '抛光',
      quantity: 1,
      laborFee: 1,
      versionFee: 0,
      sampleFee: 35.5,
      orderType: '大货',
      handler: '跟单',
      quoteNotes: '熙宗福电镀40元/条',
      cadImages: [],
      supplierRemarkImages: [{ fileToken: 'shot-1' }, { fileToken: 'shot-2' }],
      silverPrice: '',
      stoneWeight: '',
      singleSilverWeight: '',
      totalSilverWeight: '',
    }],
    {
      templatePath: resolveContractTemplatePath(),
      loadImage: async () => ({ buffer: PIXEL_PNG, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  assert.ok(sheet)
  assert.equal(sheet.getCell('L3').value, '样品费')
  assert.equal(sheet.getCell('M3').value, '版费')
  assert.equal(sheet.getCell('N3').value, '合计')
  assert.equal(sheet.getCell('Q3').value, '供应商备注汇总')
  assert.equal(sheet.getCell('L4').value, 35.5)
  const media = (sheet as ExcelJS.Worksheet & {
    _media?: Array<{ range?: { tl?: { nativeCol?: number } } }>
  })._media ?? []
  assert.equal(media.length, 0)
})

test('addContractExportImages no-ops without a column', () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('t')
  addContractExportImages(workbook, sheet, [{ buffer: PIXEL_PNG, extension: 'png' }], undefined, 4)
  assert.equal((sheet as ExcelJS.Worksheet & { _media?: unknown[] })._media?.length ?? 0, 0)
})
