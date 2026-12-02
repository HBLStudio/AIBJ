import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { readSheet } from 'read-excel-file/browser'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { makePng } from '../../shared/test-image-bytes'
import { detectExcelProductionOrderOrigin, parseDesignDevOrdersBuffer } from './designDevImportCore'

const PNG = makePng(32, 32)
const HEADERS = ['序号', 'SKU', '图片', '款式', '生产要求', '供应商', '数量', '单价', '合计', '供应商备注', '包装', '克重', '订单类型'] as const
const LEGACY_DESIGN_DEV_HEADERS = ['序号', 'SKU', '图片', '生产要求', '供应商', '数量', '单价', '合计', '备注', '包装', '克重'] as const
const QUOTER_HEADERS = ['序号', 'SKU', '生产要求', 'CAD图', '确认工费', '下单数量', '备注', '倒模重量', '供应商'] as const
const LEGACY_QUOTER_HEADERS = ['序号', 'SKU', '生产要求', 'CAD图纸', '确认工费', '下单数量', '备注'] as const

function sharedStringsXml(values: string[]) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${values.length}" uniqueCount="${values.length}">${values.map((value) => `<si><t>${value}</t></si>`).join('')}</sst>`
}

function sheetRow(row: number, cells: string) {
  return `<row r="${row}">${cells}</row>`
}

function sharedCell(ref: string, index: number) {
  return `<c r="${ref}" t="s"><v>${index}</v></c>`
}

async function packWorkbook(files: Record<string, string | Buffer>) {
  const zip = new JSZip()
  for (const [name, content] of Object.entries(files)) zip.file(name, content)
  return zip.generateAsync({ type: 'arraybuffer' })
}

function contentTypes(extraOverrides = '') {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${extraOverrides}</Types>`
}

const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
const WORKBOOK = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'
const WORKBOOK_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'

function headerRow(headers: readonly string[] = HEADERS) {
  return sheetRow(1, headers.map((header, index) => sharedCell(`${String.fromCharCode(65 + index)}1`, index)).join(''))
}

async function workbookWithDispimg(options?: {
  skipSku?: boolean
  skipImage?: boolean
  skipPackaging?: boolean
  extraRow?: boolean
  headers?: readonly string[]
  orderType?: string
}) {
  const headers = options?.headers ?? HEADERS
  const rowValues: Record<string, string> = {
    序号: '1', SKU: options?.skipSku ? '' : 'SKU-1', 款式: '戒指', 生产要求: '抛光', 供应商: '供应商甲',
    数量: '12', 单价: '3.5', 合计: '加急', 供应商备注: '加急', 备注: '加急', 克重: '1.68',
    订单类型: options?.orderType ?? '样品',
  }
  const strings = [...headers, ...headers.map((header) => rowValues[header]).filter((value): value is string => value !== undefined)]
  let stringIndex = headers.length
  const cells = headers.map((header, index) => {
    const ref = `${String.fromCharCode(65 + index)}2`
    if (header === '图片') {
      return options?.skipImage ? '' : '<c r="C2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>'
    }
    if (header === '包装') {
      return options?.skipPackaging ? '' : `<c r="${ref}" t="str"><f>_xlfn.DISPIMG("ID_CELL_2",1)</f><v>=DISPIMG("ID_CELL_2",1)</v></c>`
    }
    const value = rowValues[header]
    if (value === undefined) return ''
    const valueIndex = stringIndex++
    return sharedCell(ref, valueIndex)
  }).join('')
  const dataRow = sheetRow(2, cells)
  const extra = options?.extraRow ? sheetRow(3, `${sharedCell('A2', 11)}`) : ''
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${headerRow(headers)}${dataRow}${extra}</sheetData></worksheet>`
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="4" name="ID_CELL_2"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/></Relationships>'
  return packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/cellimages.xml" ContentType="application/vnd.wps-officedocument.cellimage+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/cellimages.xml': cellImages,
    'xl/_rels/cellimages.xml.rels': cellImageRels,
    'xl/media/image1.png': PNG,
    'xl/media/image2.png': PNG,
  })
}

test('rejects excel files larger than the import cap before parsing', async () => {
  const buffer = new ArrayBuffer(MAX_EXCEL_IMPORT_BYTES + 1)
  await assert.rejects(
    () => parseDesignDevOrdersBuffer('orders.xlsx', buffer),
    (error: unknown) => error instanceof Error && error.message === excelImportFileTooLargeMessage(),
  )
})

test('reads design-dev columns including unit price prefix, packaging image and gram weight', async () => {
  const result = await parseDesignDevOrdersBuffer('设计开发生产单模板.xlsx', await workbookWithDispimg())
  assert.equal(result.orders.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.orders[0]?.origin, 'design_dev')
  assert.equal(result.orders[0]?.orderType, '样品')
  assert.equal(result.orders[0]?.sku, 'SKU-1')
  assert.equal(result.orders[0]?.style, '戒指')
  assert.equal(result.orders[0]?.productionRequirements, '抛光')
  assert.equal(result.orders[0]?.supplier, '供应商甲')
  assert.equal(result.orders[0]?.orderQuantity, '12')
  assert.equal(result.orders[0]?.unitPrice, '3.5')
  assert.equal(result.orders[0]?.remark, '加急')
  assert.equal(result.orders[0]?.gramWeight, '1.68')
  assert.equal(result.orders[0]?.castingWeight, '')
  assert.equal(result.orders[0]?.images.length, 1)
  assert.equal(result.orders[0]?.packagingImages.length, 1)
  assert.equal(result.orders[0]?.cadImages.length, 0)
})

test('keeps legacy design-dev templates without a style column compatible', async () => {
  const result = await parseDesignDevOrdersBuffer('旧设计开发生产单模板.xlsx', await workbookWithDispimg({ headers: LEGACY_DESIGN_DEV_HEADERS }))
  assert.equal(result.orders[0]?.sku, 'SKU-1')
  assert.equal(result.orders[0]?.style, '')
  assert.equal(result.orders[0]?.productionRequirements, '抛光')
  assert.equal(result.orders[0]?.supplier, '供应商甲')
  assert.equal(result.orders[0]?.packagingImages.length, 1)
  assert.equal(result.orders[0]?.orderType, '')
  assert.ok(result.warnings.some((warning) => warning.includes('第2行') && warning.includes('订单类型')))
})

test('reads bulk explicitly and retains rows with missing or invalid types for correction', async () => {
  const bulk = await parseDesignDevOrdersBuffer('工费.xlsx', await workbookWithDispimg({ orderType: '大货' }))
  assert.equal(bulk.orders[0].orderType, '大货')
  for (const orderType of ['', '0', '小样', '样品,大货']) {
    const parsed = await parseDesignDevOrdersBuffer('工费.xlsx', await workbookWithDispimg({ orderType }))
    assert.equal(parsed.orders.length, 1)
    assert.equal(parsed.orders[0].sku, 'SKU-1')
    assert.equal(parsed.orders[0].orderType, '')
    assert.ok(parsed.warnings.some((warning) => warning.includes('第2行') && warning.includes('订单类型')))
  }
})

test('keeps a design-dev row that only has a packaging image', async () => {
  const result = await parseDesignDevOrdersBuffer(
    '设计开发生产单模板.xlsx',
    await workbookWithDispimg({ skipImage: true }),
  )
  assert.equal(result.orders.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.orders[0]?.images.length, 0)
  assert.equal(result.orders[0]?.packagingImages.length, 1)
})

test('still reads the previous design-dev template whose remark column is 备注', async () => {
  const result = await parseDesignDevOrdersBuffer(
    '设计开发生产单模板.xlsx',
    await workbookWithDispimg({ headers: LEGACY_DESIGN_DEV_HEADERS }),
  )
  assert.equal(result.orders[0]?.origin, 'design_dev')
  assert.equal(result.orders[0]?.remark, '加急')
})

test('skips rows without sku or images and requires sku plus image headers', async () => {
  const noSku = await workbookWithDispimg({ skipSku: true })
  const noImage = await workbookWithDispimg({ skipImage: true, skipPackaging: true })
  await assert.rejects(() => parseDesignDevOrdersBuffer('orders.xlsx', noSku), /没有可导入的生产单/)
  await assert.rejects(() => parseDesignDevOrdersBuffer('orders.xlsx', noImage), /没有可导入的生产单/)
  const missingHeaders = await packWorkbook({
    '[Content_Types].xml': contentTypes(),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(['序号', '供应商']),
    'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRow(1, `${sharedCell('A1', 0)}${sharedCell('B1', 1)}`)}</sheetData></worksheet>`,
  })
  await assert.rejects(() => parseDesignDevOrdersBuffer('orders.xlsx', missingHeaders), /未找到模板所需列/)
})

async function workbookWithQuoterDispimg(options?: {
  skipSku?: boolean
  skipCad?: boolean
  requirements?: string
  headers?: readonly string[]
  castingWeight?: string
  supplier?: string
}) {
  const headers = options?.headers ?? QUOTER_HEADERS
  const requirements = options?.requirements ?? '耳钉\n材质：925纯银'
  const valuesByHeader: Record<string, string> = {
    序号: '1',
    SKU: options?.skipSku ? '' : 'GSE2690-P-7X11',
    生产要求: requirements,
    确认工费: '6.5',
    下单数量: '40',
    备注: '加急',
    倒模重量: options?.castingWeight ?? '',
    供应商: options?.supplier ?? '',
  }
  const extra: string[] = []
  const extraIndex: Record<string, number> = {}
  for (const header of headers) {
    if (header === 'CAD图' || header === 'CAD图纸') continue
    extraIndex[header] = headers.length + extra.length
    extra.push(valuesByHeader[header] ?? '')
  }
  const strings = [...headers, ...extra]
  const colLetter = (index: number) => String.fromCharCode(65 + index)
  const cadCell = options?.skipCad
    ? ''
    : '<c r="D2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>'
  const dataCells = headers.map((header, index) => {
    if (header === 'CAD图' || header === 'CAD图纸') return cadCell
    if (header === 'SKU' && options?.skipSku) return ''
    return sharedCell(`${colLetter(index)}2`, extraIndex[header] ?? 0)
  }).join('')
  const dataRow = sheetRow(2, dataCells)
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${headerRow(headers)}${dataRow}</sheetData></worksheet>`
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
  return packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/cellimages.xml" ContentType="application/vnd.wps-officedocument.cellimage+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/cellimages.xml': cellImages,
    'xl/_rels/cellimages.xml.rels': cellImageRels,
    'xl/media/image1.png': PNG,
  })
}

test('detects design-dev and quoter templates from headers', () => {
  assert.equal(detectExcelProductionOrderOrigin([...HEADERS]), 'design_dev')
  assert.equal(detectExcelProductionOrderOrigin([...QUOTER_HEADERS]), 'quoter')
  assert.equal(detectExcelProductionOrderOrigin([...LEGACY_QUOTER_HEADERS]), 'quoter')
  assert.equal(detectExcelProductionOrderOrigin(['序号', 'SKU', '供应商']), null)
})

test('reads quoter columns including CAD, confirmed labor fee and order quantity', async () => {
  const result = await parseDesignDevOrdersBuffer('报价员生产单模板.xlsx', await workbookWithQuoterDispimg())
  assert.equal(result.orders.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.orders[0]?.origin, 'quoter')
  assert.equal(result.orders[0]?.sku, 'GSE2690-P-7X11')
  assert.equal(result.orders[0]?.productionRequirements, '耳钉\n材质：925纯银')
  assert.equal(result.orders[0]?.orderQuantity, '40')
  assert.equal(result.orders[0]?.unitPrice, '6.5')
  assert.equal(result.orders[0]?.remark, '加急')
  assert.equal(result.orders[0]?.supplier, '')
  assert.equal(result.orders[0]?.gramWeight, '')
  assert.equal(result.orders[0]?.castingWeight, '')
  assert.equal(result.orders[0]?.images.length, 0)
  assert.equal(result.orders[0]?.cadImages.length, 1)
})

test('reads quoter casting weight as a number and supplier name', async () => {
  const result = await parseDesignDevOrdersBuffer(
    '报价员生产单模板.xlsx',
    await workbookWithQuoterDispimg({ castingWeight: '9.2g', supplier: '骏娅不锈钢饰品' }),
  )
  assert.equal(result.warnings.length, 0)
  assert.equal(result.orders[0]?.castingWeight, '9.2')
  assert.equal(result.orders[0]?.supplier, '骏娅不锈钢饰品')
})

test('ignores non-numeric quoter casting weight with a warning', async () => {
  const result = await parseDesignDevOrdersBuffer(
    '报价员生产单模板.xlsx',
    await workbookWithQuoterDispimg({ castingWeight: '约九克' }),
  )
  assert.equal(result.orders[0]?.castingWeight, '')
  assert.equal(result.warnings[0], '第2行倒模重量不是有效数值，已忽略。')
})

test('still reads the previous quoter template without casting weight or supplier columns', async () => {
  const result = await parseDesignDevOrdersBuffer(
    '报价员生产单模板.xlsx',
    await workbookWithQuoterDispimg({ headers: LEGACY_QUOTER_HEADERS }),
  )
  assert.equal(result.orders[0]?.origin, 'quoter')
  assert.equal(result.orders[0]?.castingWeight, '')
  assert.equal(result.orders[0]?.supplier, '')
})

test('keeps quoter rows that have a SKU even when CAD is empty', async () => {
  const result = await parseDesignDevOrdersBuffer('报价员生产单模板.xlsx', await workbookWithQuoterDispimg({ skipCad: true }))
  assert.equal(result.orders.length, 1)
  assert.equal(result.orders[0]?.cadImages.length, 0)
  assert.equal(result.orders[0]?.images.length, 0)
})

test('public templates ship required headers without sample rows', async () => {
  const buffer = await readFile(fileURLToPath(new URL('../public/设计开发生产单模板.xlsx', import.meta.url)))
  const zip = await JSZip.loadAsync(buffer)
  const sharedStrings = await zip.file('xl/sharedStrings.xml')?.async('string')
  assert.ok(sharedStrings)
  const rows = await readSheet(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
  assert.deepEqual(rows[0], [...HEADERS])
  assert.ok(sharedStrings.includes('戒指'))
  const workbookXml = await zip.file('xl/workbook.xml')?.async('string')
  const sheetXml = await zip.file('xl/worksheets/sheet1.xml')?.async('string')
  assert.ok(workbookXml?.includes('<definedName name="款式选项">_选项!$A$1:$A$14</definedName>'))
  assert.ok(sheetXml?.includes('<formula1>款式选项</formula1>'))
  assert.equal([...((sheetXml ?? '').matchAll(/<dataValidation\b/g))].length, 2)
  assert.match(sheetXml ?? '', /sqref="M2:M101"/)
  assert.match(sheetXml ?? '', /<formula1>"样品,大货"<\/formula1>/)
  await assert.rejects(
    () => parseDesignDevOrdersBuffer('设计开发生产单模板.xlsx', buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)),
    /没有可导入的生产单/,
  )
  const quoterBuffer = await readFile(fileURLToPath(new URL('../public/报价员生产单模板.xlsx', import.meta.url)))
  const quoterZip = await JSZip.loadAsync(quoterBuffer)
  const quoterStrings = await quoterZip.file('xl/sharedStrings.xml')?.async('string')
  assert.ok(quoterStrings)
  const quoterHeaders = [...quoterStrings.matchAll(/<t>([^<]*)<\/t>/g)].map((match) => match[1])
  assert.deepEqual(quoterHeaders, [...QUOTER_HEADERS])
  await assert.rejects(
    () => parseDesignDevOrdersBuffer('报价员生产单模板.xlsx', quoterBuffer.buffer.slice(quoterBuffer.byteOffset, quoterBuffer.byteOffset + quoterBuffer.byteLength)),
    /没有可导入的生产单/,
  )
})
