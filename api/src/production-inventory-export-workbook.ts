import ExcelJS from 'exceljs'
import path from 'node:path'
import { resolveRepoRoot } from '../../shared/config.js'
import { PRODUCTION_INVENTORY_SKU_STATUS, PRODUCTION_INVENTORY_WAREHOUSE } from '../../shared/production-inventory-export.js'

export type ProductionInventoryExportRow = {
  sku: string
  requirements: string
  supplier: string
  salesperson: string
  purchaser: string
}

export async function createProductionInventoryWorkbook(rows: ProductionInventoryExportRow[], exportedAt = new Date()) {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(path.join(resolveRepoRoot(), 'api', 'assets', '库存sku上传模板.xlsx'))
  const source = template.worksheets[0]
  if (!source || source.getCell('A1').value !== '*库存sku编号' || source.getCell('BY1').value !== '销售负责人') {
    throw new Error('production_inventory_export_template_invalid')
  }
  // Copy the import schema only: row 2 is a mapping example, with sample drawings.
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(source.name)
  sheet.getRow(1).height = source.getRow(1).height
  for (let column = 1; column <= 77; column += 1) {
    const target = sheet.getCell(1, column)
    target.value = source.getCell(1, column).value
    target.style = structuredClone(source.getCell(1, column).style)
    sheet.getColumn(column).width = source.getColumn(column).width
  }
  for (const [index, item] of rows.entries()) {
    const row = sheet.getRow(index + 2)
    for (let column = 1; column <= 77; column += 1) {
      row.getCell(column).style = structuredClone(source.getCell(2, column).style)
    }
    row.getCell('A').value = item.sku || null
    row.getCell('A').numFmt = '@'
    row.getCell('B').value = item.requirements || null
    row.getCell('C').value = PRODUCTION_INVENTORY_SKU_STATUS
    row.getCell('Q').value = PRODUCTION_INVENTORY_WAREHOUSE
    row.getCell('W').value = item.supplier || null
    row.getCell('AB').value = item.salesperson || null
    row.getCell('AC').value = item.purchaser || null
    row.getCell('BY').value = item.salesperson || null
    // AV (库存图片地址) and all unmapped columns stay empty per the template.
  }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(exportedAt).replaceAll('-', '')
  return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `库存SKU_${day}.xlsx` }
}
