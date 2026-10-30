import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { QUOTE_EXPORT_COLUMNS } from '../../../api/src/quote-export-workbook'
import { exportGuides, filterExportGuides } from './exportGuides'
import { orderedFields } from './types'

const root = path.resolve(import.meta.dirname, '../../..')
const normalize = (value: string) => value.replace(/\s+/g, '')
const guide = (id: string) => {
  const result = exportGuides.find((item) => item.id === id)
  assert.ok(result, 'Guide must exist: ' + id)
  return result
}

async function headers(file: string, sheetName: string, row: number) {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(path.join(root, 'api/assets', file))
  const sheet = book.getWorksheet(sheetName)
  assert.ok(sheet)
  const count = (sheet.getRow(row).values as ExcelJS.CellValue[]).length - 1
  return Array.from({ length: count }, (_, index) => sheet.getCell(row, index + 1).text || '（空表头）')
}

test('all export scenarios have useful eligibility, flow, source and field descriptions', () => {
  assert.equal(exportGuides.length, 9)
  assert.equal(new Set(exportGuides.map((item) => item.id)).size, 9)
  for (const item of exportGuides) {
    assert.ok(item.match.length >= 2 && item.flow.length === 4 && item.sections.length >= 2)
    assert.ok(item.permission.length > 20 && item.sources.length > 0)
    assert.equal(new Set(item.fields.map((field) => field.column)).size, item.fields.length)
    for (const field of item.fields) assert.ok(field.name && field.description.length >= 4, item.id + ':' + field.column)
  }
})

test('quotation field order stays aligned with the actual workbook columns', () => {
  assert.deepEqual(guide('quote-excel').fields.map((field) => field.name), QUOTE_EXPORT_COLUMNS.map((field) => field.header))
})

test('inventory guide includes every original template column after three image columns', async () => {
  const original = await headers('库存sku上传模板.xlsx', '库存sku上传模板', 1)
  const fields = guide('production-inventory').fields
  assert.deepEqual(fields.map((field) => field.name), ['产品图', 'CAD图', 'LOGO图', ...original])
  assert.equal(fields.length, 80)
  assert.equal(fields.at(-1)?.column, 'CB')
  assert.match(fields.find((field) => field.column === 'B')!.description, /固定留空/)
  assert.match(fields.find((field) => field.column === 'C')!.description, /固定留空/)
  assert.match(fields.find((field) => field.column === 'AY')!.description, /不写数据/)
})

test('confirmed labor guide preserves the two plate fees and the blank AD column', async () => {
  assert.deepEqual(guide('labor-confirmed').fields.map((field) => normalize(field.name)), (await headers('确认工费.xlsx', '确认工费', 1)).map(normalize))
  const fields = guide('labor-confirmed').fields
  assert.equal(fields[8]?.column, 'I')
  assert.equal(fields[27]?.column, 'AB')
  assert.equal(fields[29]?.name, '（空表头）')
  assert.match(fields[4]!.description, /不加载也不嵌入/)
})

test('both supplier contract guides match the actual seventeen-column template', async () => {
  const expected = await headers('发单模板.xlsx', '模板', 3)
  for (const id of ['contract-silver', 'contract-other']) assert.deepEqual(guide(id).fields.map((field) => field.name), expected)
})

test('both purchase branches match their respective template sheet and header order', async () => {
  assert.deepEqual(guide('purchase-accessories').fields.map((field) => field.name), await headers('采购导出模板.xlsx', '易发配件', 3))
  assert.deepEqual(guide('purchase-gold').fields.map((field) => field.name), await headers('采购导出模板.xlsx', '金货', 2))
})

test('labor detail guide matches the current workbook builder header order', async () => {
  const source = await fs.readFile(path.join(root, 'api/src/labor-detail-export.ts'), 'utf8')
  const definition = source.match(/const headers = (\[[^\n]+\])/)
  assert.ok(definition, 'The workbook headers must be identifiable for drift detection')
  const names = [...definition[1]!.matchAll(/'([^']*)'/g)].map((match) => match[1])
  assert.deepEqual(guide('labor-detail').fields.map((field) => field.name), names)
})

test('field positions continue correctly across Z, AA and CA', () => {
  const fields = orderedFields(Array.from({ length: 79 }, () => ['字段', '说明'] as [string, string]))
  assert.equal(fields[25]?.column, 'Z')
  assert.equal(fields[26]?.column, 'AA')
  assert.equal(fields[78]?.column, 'CA')
})

test('search matches fields and rules case-insensitively and combines category with multiple terms', () => {
  assert.deepEqual(filterExportGuides(' sku  默认仓库 ').map((item) => item.id), ['production-inventory'])
  assert.deepEqual(filterExportGuides('CAD', '工费审核').map((item) => item.id), ['labor-detail'])
  assert.deepEqual(filterExportGuides('不存在的导出字段'), [])
  assert.equal(filterExportGuides('', '合同与采购').length, 4)
})
