import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { makePng } from '../../shared/test-image-bytes'

const PNG = makePng(40, 40)
const ns = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const relationships = (values: [string, string, string?][]) => `<Relationships>${values.map(([id, target, mode]) => `<Relationship Id="${id}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
const marker = (tag: string, row: number, column: number, offsets = 0) => `<xdr:${tag}><xdr:col>${column}</xdr:col><xdr:colOff>${offsets}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${offsets}</xdr:rowOff></xdr:${tag}>`
const picture = (rid: string) => `<xdr:pic><xdr:cNvPr id="1" name="图片"/><a:blip r:embed="${rid}"/></xdr:pic>`
function anchor(row: number, column: number, rid = 'img', toRow = row, toColumn = column, offsets = 100) {
  return `<xdr:twoCellAnchor>${marker('from', row, column)}${marker('to', toRow, toColumn, offsets)}${picture(rid)}</xdr:twoCellAnchor>`
}

export async function imageExcelFixture(options: {
  drawing?: string; cells?: string; extraSheet?: boolean; sheetOptions?: string
  merges?: string; media?: Record<string, Uint8Array>; drawingRels?: string
  extra?: Record<string, string>
} = {}) {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', `<workbook ${ns}><sheets><sheet name="错误的首表" r:id="wrong"/>${options.extraSheet === false ? '' : '<sheet name="图片 &amp; 区域" r:id="right"/>'}</sheets></workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', relationships([['wrong', 'worksheets/sheet1.xml'], ['right', '/xl/worksheets/sheet7.xml']]))
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row><c r="B2" t="inlineStr"><is><t>不可读取首表</t></is></c></row></sheetData></worksheet>')
  zip.file('xl/worksheets/sheet7.xml', `<worksheet ${ns}>${options.sheetOptions ?? ''}<sheetData><row r="2">${options.cells ?? ''}</row></sheetData>${options.merges ?? ''}<drawing r:id="draw"/></worksheet>`)
  zip.file('xl/worksheets/_rels/sheet7.xml.rels', relationships([['draw', '../drawings/drawing9.xml']]))
  zip.file('xl/drawings/drawing9.xml', `<xdr:wsDr xmlns:xdr="xdr" xmlns:a="a" ${ns}>${options.drawing ?? anchor(1, 1)}</xdr:wsDr>`)
  zip.file('xl/drawings/_rels/drawing9.xml.rels', options.drawingRels ?? relationships([['img', '../media/a.png'], ['img2', '../media/b.png']]))
  for (const [name, bytes] of Object.entries(options.media ?? { 'a.png': PNG, 'b.png': PNG })) zip.file(`xl/media/${name}`, bytes)
  for (const [name, value] of Object.entries(options.extra ?? {})) zip.file(name, value)
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' })
}

async function open(buffer: ArrayBuffer, name = '原始.xlsx') {
  // A missing implementation must produce an assertion failure during the red run.
  const implementation = await import('./productionImageExcel').catch(() => null)
  assert.ok(implementation?.openProductionImageExcel, '缺少独立的原Excel图片区域读取器')
  return implementation.openProductionImageExcel(name, buffer)
}

test('requires exact sheet and rectangle; preserves blank rows and columns and relative image coordinates', async () => {
  const book = await open(await imageExcelFixture({ drawing: anchor(1, 1) + anchor(3, 2) }))
  assert.deepEqual(book.sheets, ['错误的首表', '图片 & 区域'])
  await assert.rejects(() => book.readRegion('', 'B2:D5'), /工作表/)
  await assert.rejects(() => book.readRegion('不存在', 'B2:D5'), /工作表/)
  const data = await book.readRegion('图片 & 区域', 'B2:D5')
  assert.deepEqual(data.cells, Array.from({ length: 4 }, () => ['', '', '']))
  assert.deepEqual(data.images?.map(({ row, column, files }) => [row, column, files.length]), [[0, 0, 1], [2, 1, 1]])
  assert.equal(data.imageMode, 'replace')
  assert.equal(data.images?.[0]?.files[0]?.type, 'image/png')
  assert.deepEqual(new Uint8Array(await data.images![0]!.files[0]!.arrayBuffer()), new Uint8Array(PNG))
})

test('groups all actual images in one cell without a flattened extra image', async () => {
  const book = await open(await imageExcelFixture({ drawing: anchor(1, 1) + anchor(1, 1, 'img2') }))
  const data = await book.readRegion('图片 & 区域', 'B2')
  assert.equal(data.images?.length, 1)
  assert.equal(data.images?.[0]?.files.length, 2)
})

test('reads WPS DISPIMG including escaped XML names and formulas from selected sheet only', async () => {
  const book = await open(await imageExcelFixture({
    drawing: '',
    cells: '<c r="B2" t="str"><f>_xlfn.DISPIMG(&quot;ID_A&amp;B&quot;,1)</f><v>#VALUE!</v></c>',
    extra: {
      'xl/cellimages.xml': '<etc:cellImages><etc:cellImage><xdr:pic><xdr:cNvPr name="ID_A&amp;B"/><a:blip r:embed="r1"/></xdr:pic></etc:cellImage></etc:cellImages>',
      'xl/_rels/cellimages.xml.rels': relationships([['r1', 'media/a.png']]),
    },
  }))
  const data = await book.readRegion('图片 & 区域', 'B2:C3')
  assert.deepEqual(data.cells, [['', ''], ['', '']])
  assert.equal(data.images?.[0]?.files.length, 1)
  assert.deepEqual(data.unsupported, [])
})

test('keeps text, zero and shared strings exactly, never expands the selected range', async () => {
  const book = await open(await imageExcelFixture({
    drawing: '', cells: '<c r="B2" t="s"><v>0</v></c><c r="C2"><v>0</v></c><c r="D2" t="inlineStr"><is><t>甲&#10;</t><r><t>乙&amp;丙</t></r></is></c>',
    extra: { 'xl/sharedStrings.xml': '<sst><si><t> 001 </t></si></sst>' },
  }))
  assert.deepEqual((await book.readRegion('图片 & 区域', 'B2:D3')).cells, [[' 001 ', '0', '甲\n乙&丙'], ['', '', '']])
})

test('rejects every selected cell touched by a multi-row or multi-column picture, including start outside range', async () => {
  for (const drawing of [anchor(0, 1, 'img', 2, 1), anchor(1, 0, 'img', 1, 2)]) {
    const book = await open(await imageExcelFixture({ drawing }))
    const data = await book.readRegion('图片 & 区域', 'B2:C3')
    assert.deepEqual(data.images, [])
    assert.ok(data.unsupported?.length)
    assert.ok(data.unsupported?.every(({ reason }) => /跨.*行|跨.*列/.test(reason)))
  }
})

test('a two-cell picture ending exactly at the following cell boundary still belongs to one cell', async () => {
  const book = await open(await imageExcelFixture({ drawing: anchor(1, 1, 'img', 2, 2, 0) }))
  const data = await book.readRegion('图片 & 区域', 'B2:C3')
  assert.equal(data.images?.length, 1)
  assert.deepEqual(data.unsupported, [])
})

test('single-cell anchors use actual row heights and column widths to reject crossing images', async () => {
  const single = (cx: number, cy: number) => `<xdr:oneCellAnchor>${marker('from', 1, 1)}<xdr:ext cx="${cx}" cy="${cy}"/>${picture('img')}</xdr:oneCellAnchor>`
  const book = await open(await imageExcelFixture({ drawing: single(10 * 9525, 10 * 9525) }))
  assert.equal((await book.readRegion('图片 & 区域', 'B2')).images?.length, 1)
  const crosses = await open(await imageExcelFixture({ drawing: single(100 * 9525, 10 * 9525) }))
  const data = await crosses.readRegion('图片 & 区域', 'B2:C2')
  assert.equal(data.images?.length, 0)
  assert.equal(data.unsupported?.length, 2)
})

test('merged image cells spanning rows or columns are ambiguous even when cropped selection is only one cell', async () => {
  for (const ref of ['B2:B3', 'B2:C2']) {
    const book = await open(await imageExcelFixture({ merges: `<mergeCells><mergeCell ref="${ref}"/></mergeCells>` }))
    const data = await book.readRegion('图片 & 区域', 'B2')
    assert.deepEqual(data.images, [])
    assert.match(data.unsupported?.[0]?.reason ?? '', /合并/)
  }
})

test('one invalid image blocks the whole same-cell replacement and retains aligned other cells', async () => {
  const book = await open(await imageExcelFixture({ drawing: anchor(1, 1) + anchor(1, 1, 'missing') + anchor(1, 2) }))
  const data = await book.readRegion('图片 & 区域', 'B2:C2')
  assert.deepEqual(data.images?.map(({ column }) => column), [1])
  assert.equal(data.unsupported?.[0]?.column, 0)
  assert.match(data.unsupported?.[0]?.reason ?? '', /保留原图/)
})

test('unresolved DISPIMG and external images are issues and never downloaded or treated as blanks', async () => {
  const book = await open(await imageExcelFixture({
    cells: '<c r="C2"><f>DISPIMG("missing",1)</f></c>',
    drawingRels: relationships([['img', 'https://invalid.example/image.png', 'External']]),
  }))
  const data = await book.readRegion('图片 & 区域', 'B2:C2')
  assert.deepEqual(data.images, [])
  assert.equal(data.unsupported?.length, 2)
})

test('regions enforce 200 rows / 10000 cells, absolute references and Excel bounds', async () => {
  const book = await open(await imageExcelFixture({ drawing: '' }))
  assert.equal((await book.readRegion('图片 & 区域', '$B$2:$B$201')).cells.length, 200)
  assert.equal((await book.readRegion('图片 & 区域', 'A1:AX200')).cells.flat().length, 10000)
  for (const range of ['', 'A1:A201', 'A1:AY200', 'B4:A1', 'A0', 'XFE1', 'A1048577', 'Sheet1!A1', 'A1,B2']) {
    await assert.rejects(() => book.readRegion('图片 & 区域', range), /区域|200|10000/)
  }
})

test('rejects unsupported workbooks and compressed input larger than 128MB before ZIP parsing', async () => {
  await assert.rejects(() => open(new ArrayBuffer(1), '原始.xls'), /xlsx/)
  await assert.rejects(() => open(new ArrayBuffer(128 * 1024 * 1024 + 1)), /128MB/)
  await assert.rejects(() => open(new ArrayBuffer(1)), /Excel|文件/)
})

test('16MB limit applies to the entire cell group with no partial replacement', async () => {
  const large = new Uint8Array(8 * 1024 * 1024 + 1)
  large.set(PNG.subarray(0, Math.min(PNG.length, large.length)))
  const book = await open(await imageExcelFixture({
    drawing: anchor(1, 1) + anchor(1, 1, 'img2'), media: { 'a.png': large, 'b.png': large },
  }))
  const data = await book.readRegion('图片 & 区域', 'B2')
  assert.deepEqual(data.images, [])
  assert.match(data.unsupported?.[0]?.reason ?? '', /16MB/)
})

test('hidden pictures are excluded; absolute/group drawings are never guessed', async () => {
  const hidden = anchor(1, 1).replace('name="图片"', 'name="图片" hidden="1"')
  const book = await open(await imageExcelFixture({ drawing: hidden }))
  assert.deepEqual((await book.readRegion('图片 & 区域', 'B2')).images, [])
  const absolute = await open(await imageExcelFixture({ drawing: `<xdr:absoluteAnchor>${picture('img')}</xdr:absoluteAnchor>` }))
  const data = await absolute.readRegion('图片 & 区域', 'B2')
  assert.deepEqual(data.images, [])
  assert.match(data.unsupported?.[0]?.reason ?? '', /位置|定位/)
})

test('a selection cutting into a merged image cell rejects the overlap even when the origin is outside selection', async () => {
  for (const drawing of [anchor(1, 1), '']) {
    const book = await open(await imageExcelFixture({
      drawing,
      cells: drawing ? '' : '<c r="B2"><f>DISPIMG("outside",1)</f></c>',
      merges: '<mergeCells><mergeCell ref="B2:B3"/></mergeCells>',
    }))
    const data = await book.readRegion('图片 & 区域', 'B3')
    assert.deepEqual(data.images, [])
    assert.match(data.unsupported?.[0]?.reason ?? '', /合并/)
  }
})

test('uses custom column width and row height for one-cell anchors', async () => {
  const drawing = `<xdr:oneCellAnchor>${marker('from', 1, 1)}<xdr:ext cx="${100 * 9525}" cy="${30 * 9525}"/>${picture('img')}</xdr:oneCellAnchor>`
  const book = await open(await imageExcelFixture({
    drawing, sheetOptions: '<cols><col min="2" max="2" width="20"/></cols>',
    extra: {
      'xl/worksheets/sheet7.xml': `<worksheet><cols><col min="2" max="2" width="20"/></cols><sheetData><row r="2" ht="30"/></sheetData><drawing r:id="draw"/></worksheet>`,
    },
  }))
  const data = await book.readRegion('图片 & 区域', 'B2')
  assert.equal(data.images?.length, 1)
  assert.deepEqual(data.unsupported, [])
})

test('follows every drawing relationship on the selected sheet, independent of ZIP entry order', async () => {
  const book = await open(await imageExcelFixture({
    extra: {
      'xl/worksheets/sheet7.xml': '<worksheet><sheetData/><drawing r:id="draw"/><drawing r:id="second"/></worksheet>',
      'xl/worksheets/_rels/sheet7.xml.rels': relationships([['draw', '../drawings/drawing9.xml'], ['second', '../drawings/drawing2.xml']]),
      'xl/drawings/drawing2.xml': `<wsDr>${anchor(2, 2)}</wsDr>`,
      'xl/drawings/_rels/drawing2.xml.rels': relationships([['img', '../media/b.png']]),
    },
  }))
  assert.deepEqual((await book.readRegion('图片 & 区域', 'B2:C3')).images?.map(({ row, column }) => [row, column]), [[0, 0], [1, 1]])
})

test('unreadable cropping cannot silently return the uncropped original', async () => {
  const book = await open(await imageExcelFixture({ drawing: anchor(1, 1).replace('</xdr:pic>', '<a:srcRect l="50000"/></xdr:pic>') }))
  const data = await book.readRegion('图片 & 区域', 'B2')
  assert.deepEqual(data.images, [])
  assert.match(data.unsupported?.[0]?.reason ?? '', /裁剪/)
})
