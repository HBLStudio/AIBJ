import type ExcelJS from 'exceljs'
import type { PurchaseExportRecord } from './purchase-export-workbook.js'

const GOLD_PRICING_FIELDS = [
  ['goldWeight', '金重（g）'],
  ['goldPrice', '金价'],
  ['laborFee', '工费'],
  ['chainLossToGold', '连耗折足'],
  ['supplementFee', '补口费'],
  ['singleTotalPrice', '单款总价'],
] as const

function hasNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Keep supplied numbers, including zero, and explain missing inputs outside the template's item cells. */
export function appendGoldPricingNotes(
  worksheet: ExcelJS.Worksheet,
  records: PurchaseExportRecord[],
  totalRow: number,
  columns: Map<string, number>,
) {
  const issues = records.flatMap((record, index) => {
    const missing = GOLD_PRICING_FIELDS.filter(([field]) => !hasNumber(record[field])).map(([, label]) => label)
    return missing.length ? [{ index, record, missing }] : []
  })
  const missingPrices = records.filter((record) => !hasNumber(record.singleTotalPrice)).length
  for (const [field, header] of [['totalGoldWeight', '总金重（g）'], ['singleTotalPrice', '单款总价']] as const) {
    const column = columns.get(header)
    if (column && records.some((record) => !hasNumber(record[field]))) {
      worksheet.getCell(totalRow, column).value = '待确认'
    }
  }
  if (!issues.length) return totalRow
  const lastColumn = Math.max(...columns.values())
  // Keep the existing wide template, but fit explanations into its left side.
  let noteLastColumn = 1
  let totalWidth = worksheet.getColumn(1).width ?? 8
  for (let column = 2; column <= lastColumn; column++) {
    const width = worksheet.getColumn(column).width ?? 8
    if (totalWidth + width > 100) break
    totalWidth += width
    noteLastColumn = column
  }
  const noteLines = [
    `计价资料待确认：${issues.length}款；单款总价未填写${missingPrices}款。${missingPrices ? '金额合计待确认。' : '金额合计按已填写单款总价汇总。'}下列缺项不代表零价，请核对后补齐。`,
    ...issues.map(({ index, record, missing }) =>
      `第${index + 1}款，SKU：${record.followerSku || '未填写'}；缺少：${missing.join('、')}。`),
  ]
  let rowNumber = totalRow
  for (const text of noteLines) {
    const lines = Math.max(1, ...text.split(/\r?\n/).map((line) => Math.ceil(line.length * 2 / Math.max(20, totalWidth - 4))))
    const height = Math.max(30, lines * 18 + 8)
    const physicalRows = Math.max(1, Math.ceil(height / 409.5))
    const start = rowNumber + 1
    rowNumber += physicalRows
    worksheet.mergeCells(start, 1, rowNumber, noteLastColumn)
    const cell = worksheet.getCell(start, 1)
    cell.value = text
    cell.font = { name: '微软雅黑', size: 11, color: { argb: 'FF8A4000' } }
    cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }
    for (let row = start; row <= rowNumber; row += 1) worksheet.getRow(row).height = height / physicalRows
  }
  return rowNumber
}
