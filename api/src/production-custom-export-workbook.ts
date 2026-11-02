import ExcelJS from 'exceljs'

const textColumns = new Set(['mabangOrder', 'sku', 'businessSku', 'followerSku', 'recordId'])
const wideColumns = new Set(['sku', 'businessSku', 'followerSku', 'recordId', 'mabangOrder', 'productionRequirements', 'followerRequirements', 'quoteDetails', 'remark', 'supplierNote'])
const wrappedColumns = new Set(['productionRequirements', 'followerRequirements', 'quoteDetails', 'remark', 'supplierNote', 'image', 'customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages'])

export async function createProductionCustomExportWorkbook(input: { fields: string[]; headers: string[]; rows: string[][] }, exportedAt = new Date()) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('生产单')
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  const header = sheet.addRow(input.headers)
  header.font = { bold: true }
  header.alignment = { vertical: 'middle' }
  input.fields.forEach((field, index) => {
    const column = sheet.getColumn(index + 1)
    const label = input.headers[index] ?? ''
    column.width = wideColumns.has(field) ? 28 : Math.min(24, Math.max(14, label.length * 2 + 6))
    if (textColumns.has(field)) column.numFmt = '@'
    if (wrappedColumns.has(field)) column.alignment = { wrapText: true, vertical: 'top' }
  })
  for (const values of input.rows) {
    const row = sheet.addRow(values)
    row.alignment = { vertical: 'top' }
    const lines = values.reduce((max, value) => Math.max(max, value.split('\n').length), 1)
    if (lines > 1) row.height = Math.min(72, 16 * lines)
  }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(exportedAt).replaceAll('-', '')
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer())
  return { buffer, fileName: `生产单自定义导出_${day}.xlsx` }
}
