import ExcelJS from 'exceljs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { resolveRepoRoot } from '../../shared/config.js'
import { PRODUCTION_INVENTORY_SKU_STATUS, PRODUCTION_INVENTORY_WAREHOUSE } from '../../shared/production-inventory-export.js'
import { prepareProductionInventoryImages, type ProductionInventoryImageLoader, type ProductionInventoryImageRef } from './production-inventory-export-images.js'

export type ProductionInventoryExportRow = {
  sku: string
  businessRequirements?: string
  businessNote?: string
  orderQuantity?: number | null
  requirements: string
  supplier: string
  salesperson: string
  purchaser: string
  productImages?: ProductionInventoryImageRef[]
  logoImages?: ProductionInventoryImageRef[]
  cadImages?: ProductionInventoryImageRef[]
}

type ImageFailure = { row: number; column: string; name: string }
type ImageOptions = { loadAttachment?: ProductionInventoryImageLoader; onImageFailure?: (failure: ImageFailure) => void }
type ImagePlacement = { row: number; column: number; left: number; top: number; width: number; height: number; buffer: Buffer }

const TEMPLATE_COLUMN_COUNT = 77
const PRODUCT_IMAGE_COLUMN = 1
const BUSINESS_REQUIREMENTS_COLUMN = 2
const BUSINESS_NOTE_COLUMN = 3
const ORDER_QUANTITY_COLUMN = 4
const CAD_IMAGE_COLUMN = 5
const LOGO_IMAGE_COLUMN = 6
const TEMPLATE_COLUMN_OFFSET = LOGO_IMAGE_COLUMN

function copyCellStyle(source: ExcelJS.Cell, target: ExcelJS.Cell) {
  target.style = structuredClone(source.style)
}

function grid(count: number) {
  const columns = count === 1 ? 1 : count <= 4 ? 2 : 3
  return { columns, rows: Math.ceil(count / columns) }
}

function noteHeight(text: string) {
  if (!text) return 0
  return text.split('\n').reduce((lines, line) => {
    const width = [...line].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 2 : 1), 0)
    return lines + Math.max(1, Math.ceil(width / 30))
  }, 0) * 20
}

export async function createProductionInventoryWorkbook(rows: ProductionInventoryExportRow[], exportedAt = new Date(), options: ImageOptions = {}) {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(path.join(resolveRepoRoot(), 'api', 'assets', '库存sku上传模板.xlsx'))
  const source = template.worksheets[0]
  if (!source || source.getCell('A1').value !== '*库存sku编号' || source.getCell('BY1').value !== '销售负责人') {
    throw new Error('production_inventory_export_template_invalid')
  }
  // Copy the import schema only: row 2 is a mapping example, with sample drawings.
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(source.name)
  const placementsByImage = new Map<string, ImagePlacement[]>()
  sheet.getRow(1).height = source.getRow(1).height
  for (let column = 1; column <= TEMPLATE_COLUMN_COUNT; column += 1) {
    const targetColumn = column + TEMPLATE_COLUMN_OFFSET
    const target = sheet.getCell(1, targetColumn)
    target.value = source.getCell(1, column).value
    copyCellStyle(source.getCell(1, column), target)
    sheet.getColumn(targetColumn).width = source.getColumn(column).width
  }
  for (const [column, label] of [
    [PRODUCT_IMAGE_COLUMN, '产品图'], [BUSINESS_REQUIREMENTS_COLUMN, '业务生产要求'],
    [BUSINESS_NOTE_COLUMN, '业务备注'], [ORDER_QUANTITY_COLUMN, '下单数量'],
    [CAD_IMAGE_COLUMN, 'CAD图'], [LOGO_IMAGE_COLUMN, 'LOGO图'],
  ] as const) {
    const target = sheet.getCell(1, column)
    target.value = label
    copyCellStyle(source.getCell(1, TEMPLATE_COLUMN_COUNT), target)
    sheet.getColumn(column).width = column === ORDER_QUANTITY_COLUMN ? 14 : 32
  }
  for (const [index, item] of rows.entries()) {
    const row = sheet.getRow(index + 2)
    row.height = source.getRow(2).height
    for (let column = 1; column <= TEMPLATE_COLUMN_COUNT; column += 1) {
      copyCellStyle(source.getCell(2, column), row.getCell(column + TEMPLATE_COLUMN_OFFSET))
    }
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(BUSINESS_REQUIREMENTS_COLUMN))
    row.getCell(BUSINESS_REQUIREMENTS_COLUMN).alignment = { ...row.getCell(BUSINESS_REQUIREMENTS_COLUMN).alignment, wrapText: true }
    row.getCell(BUSINESS_REQUIREMENTS_COLUMN).value = item.businessRequirements || null
    const businessNoteCell = row.getCell(BUSINESS_NOTE_COLUMN)
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), businessNoteCell)
    businessNoteCell.alignment = { ...businessNoteCell.alignment, wrapText: true }
    businessNoteCell.value = item.businessNote || null
    if (item.businessNote) row.height = Math.min(409, Math.max(row.height ?? 15, noteHeight(item.businessNote) * 0.75))
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(ORDER_QUANTITY_COLUMN))
    row.getCell(ORDER_QUANTITY_COLUMN).value = item.orderQuantity ?? null
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(PRODUCT_IMAGE_COLUMN))
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(CAD_IMAGE_COLUMN))
    copyCellStyle(source.getCell(2, TEMPLATE_COLUMN_COUNT), row.getCell(LOGO_IMAGE_COLUMN))
    row.getCell(1 + TEMPLATE_COLUMN_OFFSET).value = item.sku || null
    row.getCell(1 + TEMPLATE_COLUMN_OFFSET).numFmt = '@'
    row.getCell(2 + TEMPLATE_COLUMN_OFFSET).value = item.requirements || null
    row.getCell(3 + TEMPLATE_COLUMN_OFFSET).value = PRODUCTION_INVENTORY_SKU_STATUS
    row.getCell(17 + TEMPLATE_COLUMN_OFFSET).value = PRODUCTION_INVENTORY_WAREHOUSE
    row.getCell(23 + TEMPLATE_COLUMN_OFFSET).value = item.supplier || null
    row.getCell(28 + TEMPLATE_COLUMN_OFFSET).value = item.salesperson || null
    row.getCell(29 + TEMPLATE_COLUMN_OFFSET).value = item.purchaser || null
    row.getCell(77 + TEMPLATE_COLUMN_OFFSET).value = item.salesperson || null
    row.getCell(PRODUCT_IMAGE_COLUMN).value = null
    row.getCell(CAD_IMAGE_COLUMN).value = null
    row.getCell(LOGO_IMAGE_COLUMN).value = null
    const groups = []
    for (const [column, label, refs] of [
      [PRODUCT_IMAGE_COLUMN, '产品图', item.productImages],
      [CAD_IMAGE_COLUMN, 'CAD图', item.cadImages],
      [LOGO_IMAGE_COLUMN, 'LOGO图', item.logoImages],
    ] as const) {
      const prepared = await prepareProductionInventoryImages(refs ?? [], options.loadAttachment ?? (async () => null),
        (name) => options.onImageFailure?.({ row: row.number, column: label, name }))
      let text = prepared.text
      if (noteHeight(text) > 120) {
        row.getCell(column).note = text
        text = `${(refs?.length ?? 0) - prepared.images.length} 张图片未导出，请重试或在系统查看原图。\n完整失败名单见此单元格批注。`
      }
      const textHeight = noteHeight(text)
      if (prepared.text) {
        row.getCell(column).value = text
        row.getCell(column).alignment = { vertical: 'top', wrapText: true }
      }
      const imageHeight = prepared.images.length ? grid(prepared.images.length).rows * 120 + 12 : 0
      row.height = Math.min(409, Math.max(row.height ?? 15, (textHeight + imageHeight) * 0.75))
      groups.push({ column, ...prepared, textHeight })
    }
    for (const group of groups) {
      if (!group.images.length) continue
      const layout = grid(group.images.length)
      const cellWidth = (sheet.getColumn(group.column).width ?? 32) * 7 + 5
      const cellHeight = (row.height ?? 15) * 4 / 3
      const imageTop = Math.min(group.textHeight, cellHeight - 24) + 6
      const tileWidth = (cellWidth - 12) / layout.columns
      const tileHeight = (cellHeight - imageTop - 6) / layout.rows
      for (const [imageIndex, image] of group.images.entries()) {
        const scale = Math.min(tileWidth / image.width, tileHeight / image.height) * 0.9
        const width = image.width * scale
        const height = image.height * scale
        const left = 6 + imageIndex % layout.columns * tileWidth + (tileWidth - width) / 2
        const top = imageTop + Math.floor(imageIndex / layout.columns) * tileHeight + (tileHeight - height) / 2
        const key = createHash('sha256').update(image.buffer).digest('hex')
        const placements = placementsByImage.get(key) ?? []
        placements.push({ row: index + 1, column: group.column, left, top, width, height, buffer: image.buffer })
        placementsByImage.set(key, placements)
      }
    }
    // The original AV (库存图片地址) and other unmapped columns stay empty.
  }
  for (const placements of placementsByImage.values()) {
    const imageId = workbook.addImage({ buffer: placements[0]!.buffer as unknown as NonNullable<ExcelJS.Image['buffer']>, extension: 'png' })
    for (const placement of placements) {
      sheet.addImage(imageId, {
        tl: { nativeCol: placement.column - 1, nativeColOff: Math.round(placement.left * 9525), nativeRow: placement.row, nativeRowOff: Math.round(placement.top * 9525) },
        ext: { width: placement.width, height: placement.height }, editAs: 'oneCell',
      } as unknown as Parameters<ExcelJS.Worksheet['addImage']>[1])
    }
  }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(exportedAt).replaceAll('-', '')
  return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `库存SKU_${day}.xlsx` }
}
