import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { makeJpegSof, makePng, ONE_BY_ONE_PNG } from '../../shared/test-image-bytes'
import { parseExcelProductsBuffer } from './quoteImportCore'

const PNG = makePng(32, 32)

const HEADERS = ['补充描述', '材质', '款式', '客户名称', '图片1'] as const
const HEADERS_WITH_SKU = ['补充描述', '材质', '款式', '客户名称', 'SKU', '图片1'] as const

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
  for (const [name, content] of Object.entries(files)) {
    zip.file(name, content)
  }
  return zip.generateAsync({ type: 'arraybuffer' })
}

function contentTypes(extraOverrides = '') {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${extraOverrides}</Types>`
}

test('imports optional supplier notes with line breaks, zero and old-template blanks', async () => {
  const headers = [...HEADERS, '供应商备注']
  const strings = [...headers, '描述', 'S925', '戒指', '客户', 'https://example.com/a.png', '第一行\n第二行', '0']
  const header = sheetRow(1, headers.map((_, i) => sharedCell(`${String.fromCharCode(65 + i)}1`, i)).join(''))
  const body = [2, 3].map((r) => sheetRow(r, [6, 7, 8, 9, 10, r === 2 ? 11 : 12].map((i, c) => sharedCell(`${String.fromCharCode(65 + c)}${r}`, i)).join(''))).join('')
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes(), '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK, 'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${header}${body}</sheetData></worksheet>`,
  })
  const result = await parseExcelProductsBuffer('notes.xlsx', buffer)
  assert.deepEqual(result.products.map((product) => product.supplierNote), ['第一行\n第二行', '0'])
})

const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
const WORKBOOK = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'
const WORKBOOK_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'

function headerRow() {
  return sheetRow(1, HEADERS.map((header, index) => sharedCell(`${String.fromCharCode(65 + index)}1`, index)).join(''))
}

test('rejects excel files larger than the import cap before parsing', async () => {
  const buffer = new ArrayBuffer(MAX_EXCEL_IMPORT_BYTES + 1)
  await assert.rejects(
    () => parseExcelProductsBuffer('products.xlsx', buffer),
    (error: unknown) => error instanceof Error && error.message === excelImportFileTooLargeMessage(),
  )
})

test('reads WPS cell pictures referenced by DISPIMG formulas', async () => {
  const strings = [...HEADERS, '戒指描述', 'S925银', '戒指', '清夏向阳']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>`)}</sheetData></worksheet>`
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
  const buffer = await packWorkbook({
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

  const result = await parseExcelProductsBuffer('业务导入模板.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.products[0]?.customer, '清夏向阳')
  assert.equal(result.products[0]?.sku, '')
  assert.equal(result.products[0]?.material, 'S925')
  assert.equal(result.products[0]?.style, '戒指')
  assert.equal(result.products[0]?.images.length, 1)
  assert.match(result.products[0]?.images[0]?.url ?? '', /^data:image\/png;base64,/)
  assert.equal(result.products[0]?.images[0]?.name, 'image1.png')
})

test('keeps a placeholder when DISPIMG has no matching cell image binary', async () => {
  const strings = [...HEADERS, '描述', 'S925', '戒指', '客户']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2" t="str"><f>_xlfn.DISPIMG("ID_MISSING",1)</f><v>=DISPIMG("ID_MISSING",1)</v></c>`)}</sheetData></worksheet>`
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes(),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
  })

  const result = await parseExcelProductsBuffer('missing-image.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.products[0]?.images.length, 0)
  assert.deepEqual(result.warnings, ['第2行图片1不是可预览的图片文件或 URL，已保留为待补图片位。'])
})

test('imports optional CAD columns separately from product images', async () => {
  const headers = [...HEADERS, 'CAD 图1']
  const strings = [...headers, '描述', 'S925', '戒指', '客户', 'https://example.com/product.png', 'https://example.com/cad.png']
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRow(1, headers.map((_, index) => sharedCell(`${String.fromCharCode(65 + index)}1`, index)).join(''))}${sheetRow(2, Array.from({ length: 6 }, (_, index) => sharedCell(`${String.fromCharCode(65 + index)}2`, index + 6)).join(''))}</sheetData></worksheet>`
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes(), '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK, 'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings), 'xl/worksheets/sheet1.xml': sheet,
  })
  const result = await parseExcelProductsBuffer('cad.xlsx', buffer)
  assert.deepEqual(result.warnings, [])
  assert.equal(result.products[0]?.images.length, 1)
  assert.equal(result.products[0]?.images[0]?.url, 'https://example.com/product.png')
  assert.equal(result.products[0]?.cadImages?.length, 1)
  assert.equal(result.products[0]?.cadImages?.[0]?.url, 'https://example.com/cad.png')
})

test('still reads floating drawing pictures by cell anchor', async () => {
  const strings = [...HEADERS, '描述', 'S925', '戒指', '客户']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2"/>`)}</sheetData><drawing r:id="rId1"/></worksheet>`
  const drawing = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:pic><xdr:blipFill><a:blip r:embed="rId1"/><a:srcRect l="10000"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:row>40</xdr:row></xdr:from><xdr:pic><xdr:blip r:embed="rId2"/><a:srcRect l="90000" r="20000"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>'
  const drawingRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>'
  const sheetRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': sheetRels,
    'xl/drawings/drawing1.xml': drawing,
    'xl/drawings/_rels/drawing1.xml.rels': drawingRels,
    'xl/media/image1.png': PNG,
  })

  const result = await parseExcelProductsBuffer('drawing.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.products[0]?.images.length, 1)
  assert.match(result.products[0]?.images[0]?.url ?? '', /^data:image\/png;base64,/)
})

test('reads optional SKU after 客户名称 and keeps image columns', async () => {
  const strings = [...HEADERS_WITH_SKU, '戒指描述', 'S925银', '戒指', '清夏向阳', 'GZR-1']
  const headerRowWithSku = sheetRow(1, HEADERS_WITH_SKU.map((header, index) => sharedCell(`${String.fromCharCode(65 + index)}1`, index)).join(''))
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${headerRowWithSku}${sheetRow(2, `${sharedCell('A2', 6)}${sharedCell('B2', 7)}${sharedCell('C2', 8)}${sharedCell('D2', 9)}${sharedCell('E2', 10)}<c r="F2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>`)}</sheetData></worksheet>`
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
  const buffer = await packWorkbook({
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

  const result = await parseExcelProductsBuffer('业务导入模板.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.products[0]?.customer, '清夏向阳')
  assert.equal(result.products[0]?.sku, 'GZR-1')
  assert.equal(result.products[0]?.images.length, 1)
})

test('prefers a DISPIMG cell picture over a same-cell floating drawing', async () => {
  const strings = [...HEADERS, '描述', 'S925', '戒指', '客户']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>`)}</sheetData><drawing r:id="rId1"/></worksheet>`
  const drawing = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="32" name="Picture 1" descr="New Velvet pouch"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>'
  const drawingRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/></Relationships>'
  const sheetRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns="http://www.wps.cn/officeDocument/2017/etCustomData" xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/cellimages.xml" ContentType="application/vnd.wps-officedocument.cellimage+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': sheetRels,
    'xl/drawings/drawing1.xml': drawing,
    'xl/drawings/_rels/drawing1.xml.rels': drawingRels,
    'xl/cellimages.xml': cellImages,
    'xl/_rels/cellimages.xml.rels': cellImageRels,
    'xl/media/image2.png': makePng(48, 48),
    'xl/media/image1.png': PNG,
  })

  const result = await parseExcelProductsBuffer('cell-over-drawing.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.products[0]?.images.length, 1)
  assert.equal(result.products[0]?.images[0]?.name, 'image1.png')
})

test('ignores a hidden floating drawing so the DISPIMG cell picture is used', async () => {
  const strings = [...HEADERS, '描述', 'S925', '戒指', '客户']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>`)}</sheetData><drawing r:id="rId1"/></worksheet>`
  const drawing = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="32" name="Picture 1" descr="New Velvet pouch" hidden="1"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>'
  const drawingRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/></Relationships>'
  const sheetRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/cellimages.xml" ContentType="application/vnd.wps-officedocument.cellimage+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': sheetRels,
    'xl/drawings/drawing1.xml': drawing,
    'xl/drawings/_rels/drawing1.xml.rels': drawingRels,
    'xl/cellimages.xml': cellImages,
    'xl/_rels/cellimages.xml.rels': cellImageRels,
    'xl/media/image2.png': makePng(48, 48),
    'xl/media/image1.png': PNG,
  })

  const result = await parseExcelProductsBuffer('hidden-pouch.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.products[0]?.images.length, 1)
  assert.equal(result.products[0]?.images[0]?.name, 'image1.png')
})

test('skips 1x1 Excel media so a real DISPIMG cell picture can win', async () => {
  const strings = [...HEADERS, '描述', 'S925', '戒指', '客户']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2" t="str"><f>_xlfn.DISPIMG("ID_CELL_1",1)</f><v>=DISPIMG("ID_CELL_1",1)</v></c>`)}</sheetData><drawing r:id="rId1"/></worksheet>`
  const drawing = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:pic><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>'
  const drawingRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image3.jpeg"/></Relationships>'
  const sheetRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  const cellImages = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"><etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="ID_CELL_1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage></etc:cellImages>`
  const cellImageRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/cellimages.xml" ContentType="application/vnd.wps-officedocument.cellimage+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': sheetRels,
    'xl/drawings/drawing1.xml': drawing,
    'xl/drawings/_rels/drawing1.xml.rels': drawingRels,
    'xl/cellimages.xml': cellImages,
    'xl/_rels/cellimages.xml.rels': cellImageRels,
    'xl/media/image3.jpeg': makeJpegSof(1, 1),
    'xl/media/image1.png': PNG,
  })

  const result = await parseExcelProductsBuffer('placeholder.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.products[0]?.images.length, 1)
  assert.equal(result.products[0]?.images[0]?.name, 'image1.png')
})

test('drops a lone 1x1 Excel drawing so the product is left without a placeholder image', async () => {
  const strings = [...HEADERS, '描述', 'S925', '戒指', '客户']
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${headerRow()}${sheetRow(2, `${sharedCell('A2', 5)}${sharedCell('B2', 6)}${sharedCell('C2', 7)}${sharedCell('D2', 8)}<c r="E2"/>`)}</sheetData><drawing r:id="rId1"/></worksheet>`
  const drawing = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:pic><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>'
  const drawingRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image3.jpeg"/></Relationships>'
  const sheetRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  const buffer = await packWorkbook({
    '[Content_Types].xml': contentTypes('<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'),
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/sharedStrings.xml': sharedStringsXml(strings),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': sheetRels,
    'xl/drawings/drawing1.xml': drawing,
    'xl/drawings/_rels/drawing1.xml.rels': drawingRels,
    'xl/media/image3.jpeg': ONE_BY_ONE_PNG,
  })

  const result = await parseExcelProductsBuffer('tiny-drawing.xlsx', buffer)
  assert.equal(result.products.length, 1)
  assert.equal(result.products[0]?.images.length, 0)
})

test('current business template has SKU after 客户名称', async () => {
  const file = await readFile(fileURLToPath(new URL('../public/业务导入模板20260818.xlsx', import.meta.url)))
  const result = await parseExcelProductsBuffer(
    '业务导入模板20260818.xlsx',
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
  )
  assert.equal(result.products[0]?.customer, '客户名称')
  assert.equal(result.products[0]?.sku, '')
  assert.equal(result.products[0]?.supplierNote, '')
  const zip = await JSZip.loadAsync(file)
  assert.match(await zip.file('xl/worksheets/sheet1.xml')!.async('string'), /供应商备注/)
})

test('current business template lists PT900 as a material option', async () => {
  const file = await readFile(fileURLToPath(new URL('../public/业务导入模板20260818.xlsx', import.meta.url)))
  const zip = await JSZip.loadAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))
  const shared = await zip.file('xl/sharedStrings.xml')?.async('string')
  const sheet2 = await zip.file('xl/worksheets/sheet2.xml')?.async('string')
  assert.match(shared ?? '', />PT900</)
  assert.match(sheet2 ?? '', /t="s"><x:v>26<\/x:v>/)
})
