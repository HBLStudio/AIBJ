import ExcelJS from 'exceljs'
import type { ProgressRow } from './production-progress-query.js'
import { productionPayloadObject, textField, PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD } from './production-order-fields.js'
import { progressDate, validateProgressDate } from './production-progress-rules.js'

function orderedDate(payload: Record<string, unknown>) {
  const value = productionPayloadObject(payload.fields)[PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD]
  if (value == null || value === '') return ''
  const at = new Date(typeof value === 'number' ? value : textField(value))
  return Number.isFinite(at.getTime()) ? progressDate(at) : ''
}
function quantity(payload: Record<string, unknown>) {
  if (Object.hasOwn(payload, 'orderQuantity')) return textField(payload.orderQuantity)
  const fields = productionPayloadObject(payload.fields)
  for (const name of ['下单数量', '下单\n数量']) if (Object.hasOwn(fields, name)) return textField(fields[name])
  return ''
}

export async function buildProgressWorkbook(date: string, rows: ProgressRow[]) {
  validateProgressDate(date)
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('生产进度提醒', { views: [{ state: 'frozen', ySplit: 4 }] })
  sheet.columns = [16, 24, 12, 12, 14, 16, 16, 28].map(width => ({ width }))
  sheet.mergeCells('A1:H1')
  sheet.getCell('A1').value = `生产进度提醒 ${date}｜共${rows.length}条｜${new Set(rows.map(row => row.handler)).size}名跟单`
  sheet.getCell('A1').font = { name: '微软雅黑', size: 15, bold: true }
  sheet.getRow(1).height = 30
  // Notes stay on the left of the sheet, readable at normal scale.
  sheet.mergeCells('A2:D2')
  sheet.getCell('A2').value = '计时起点：进入「跟单提交产品影像・已下发供应商」的实际日期；当天为第0天，按北京时间自然日累计。'
  sheet.mergeCells('A3:D3')
  sheet.getCell('A3').value = '下述单据已达到提醒天数且尚未完成入库发货，请重点跟进生产进度；如有延期风险，请及时与供应商沟通。'
  sheet.mergeCells('E2:H2')
  sheet.getCell('E2').value = '下单日期展示生产单保存的「采购下单完成的时间」，不作为计时起点；缺失时留空。'
  sheet.mergeCells('E3:H3')
  sheet.getCell('E3').value = '数量读取生产单「下单数量」；已清空时留空，零值保留。资料以发送前的当前状态为准。'
  for (const index of [2, 3]) {
    sheet.getRow(index).height = 48
    for (const column of [1, 5]) sheet.getCell(index, column).alignment = { vertical: 'middle', wrapText: true }
  }
  sheet.getRow(4).values = ['下单日期', '跟单SKU', '订单类型', '数量', '计时天数', '跟单员', '业务员', '供应商']
  sheet.getRow(4).height = 28
  for (const row of rows) {
    const output = sheet.addRow([orderedDate(row.payload), row.sku, row.type, quantity(row.payload), row.days, row.follower, row.sales, row.supplier])
    output.height = Math.max(26, Math.ceil(Math.max(row.sku.length / 18, row.supplier.length / 18, 1)) * 18)
    output.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEB3B' } }
  }
  sheet.eachRow(row => row.eachCell(cell => {
    if (Number(cell.row) !== 1) cell.font = { name: '微软雅黑', size: 11, bold: Number(cell.row) === 4 }
    cell.alignment = { ...cell.alignment, vertical: 'middle', wrapText: true }
  }))
  sheet.autoFilter = { from: 'A4', to: `H${Math.max(4, sheet.rowCount)}` }
  return Buffer.from(await book.xlsx.writeBuffer())
}
