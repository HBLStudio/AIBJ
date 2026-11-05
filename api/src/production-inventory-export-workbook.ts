import ExcelJS from 'exceljs'
import path from 'node:path'
import { resolveRepoRoot } from '../../shared/config.js'
import { PRODUCTION_INVENTORY_SKU_STATUS, PRODUCTION_INVENTORY_WAREHOUSE } from '../../shared/production-inventory-export.js'
import type { ProductionInventoryCombinedImage, ProductionInventoryImageRef } from './production-inventory-export-images.js'

export type ProductionInventoryExportRow = {
  sku: string
  businessRequirements?: string
  requirements: string
  supplier: string
  salesperson: string
  purchaser: string
  productImages?: ProductionInventoryImageRef[]
  logoImages?: ProductionInventoryImageRef[]
  cadImages?: ProductionInventoryImageRef[]
  combinedImage?: ProductionInventoryCombinedImage | null
}

const TEMPLATE_COLUMN_COUNT = 77
const PRODUCT_IMAGE_COLUMN = 1
const BUSINESS_REQUIREMENTS_COLUMN = 2
const CAD_IMAGE_COLUMN = 3
const LOGO_IMAGE_COLUMN = 4
const TEMPLATE_COLUMN_OFFSET = 4

function copyCellStyle(source: ExcelJS.Cell, target: ExcelJS.Cell) {
  target.style = structuredClone(source.style)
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
  for (let column = 1; column <= TEMPLATE_COLUMN_COUNT; column += 1) {
    const targetColumn = column + TEMPLATE_COLUMN_OFFSET
    const target = sheet.getCell(1, targetColumn)
    target.value = source.getCell(1, column).value
    copyCellStyle(source.getCell(1, column), target)
    sheet.getColumn(targetColumn).width = source.getColumn(column).width
  }
  for (const [column, label] of [[PRODUCT_IMAGE_COLUMN, '产品图'], [BUSINESS_REQUIREMENTS_COLUMN, '业务生产要求'], [CAD_IMAGE_COLUMN, 'CAD图'], [LOGO_IMAGE_COLUMN, 'LOGO图']] as const) {
    const target = sheet.getCell(1, column)
    target.value = label
    copyCellStyle(source.getCell(1, TEMPLATE_COLUMN_COUNT), target)
    sheet.getColumn(column).width = 32
  }
  for (const [index, item] of rows.entries()) {
    const row = sheet.getRow(index + 2)
    row.height = item.combinedImage?.buffer?.length ? 90 : source.getRow(2).height
    for (let column = 1; column <= TEMPLATE_COLUMN_COUNT; column += 1) {
      copyCellStyle(source.getCell(2, column), row.getCell(column + TEMPLATE_COLUMN_OFFSET))
    }
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(BUSINESS_REQUIREMENTS_COLUMN))
    row.getCell(BUSINESS_REQUIREMENTS_COLUMN).alignment = { ...row.getCell(BUSINESS_REQUIREMENTS_COLUMN).alignment, wrapText: true }
    row.getCell(BUSINESS_REQUIREMENTS_COLUMN).value = item.businessRequirements || null
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(PRODUCT_IMAGE_COLUMN))
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(CAD_IMAGE_COLUMN))
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(LOGO_IMAGE_COLUMN))
    row.getCell('E').value = item.sku || null
    row.getCell('E').numFmt = '@'
    row.getCell('F').value = item.requirements || null
    row.getCell('G').value = PRODUCTION_INVENTORY_SKU_STATUS
    row.getCell('U').value = PRODUCTION_INVENTORY_WAREHOUSE
    row.getCell('AA').value = item.supplier || null
    row.getCell('AF').value = item.salesperson || null
    row.getCell('AG').value = item.purchaser || null
    row.getCell('CC').value = item.salesperson || null
    row.getCell(PRODUCT_IMAGE_COLUMN).value = null
    row.getCell(CAD_IMAGE_COLUMN).value = null
    row.getCell(LOGO_IMAGE_COLUMN).value = null
    if (item.combinedImage?.buffer?.length) {
      const imageId = workbook.addImage({ buffer: item.combinedImage.buffer as unknown as NonNullable<ExcelJS.Image['buffer']>, extension: item.combinedImage.extension })
      sheet.addImage(imageId, { tl: { col: PRODUCT_IMAGE_COLUMN - 1, row: index + 1 }, ext: { width: 240, height: 120 }, editAs: 'oneCell' })
    }
    // The original AV (库存图片地址), now AZ, and other unmapped columns stay empty.
  }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(exportedAt).replaceAll('-', '')
  return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `库存SKU_${day}.xlsx` }
}
