import type { ExcelProductionOrderOrigin, ImportedDesignDevOrder } from './designDevImport'
import { draftImageToUploadFile } from './quoteSubmissionImages'
import { allGridColumns, creationGridAttachmentColumns, gridColumnId, newGridRow, type GridDisplayColumn, type GridField, type GridRow } from './productionOrderGridModel'

export const laborEntryRequiredFields = new Set<GridField>(['sku', 'orderType'])

export function laborEntryColumns(origin: ExcelProductionOrderOrigin, order: readonly string[] = []): GridDisplayColumn[] {
  const keys = origin === 'design_dev'
    ? ['sku', 'orderType', 'style', 'productionRequirements', 'supplier', 'orderQuantity', 'supplierUnitPrice', 'gramWeight', 'supplierNote']
    : ['sku', 'style', 'productionRequirements', 'supplier', 'orderQuantity', 'confirmedLaborFee', 'castingWeight', 'remark']
  const defaults: GridDisplayColumn[] = keys.map((key) => {
    const column = allGridColumns.find((column) => column.key === key)!
    return { ...column, label: key === 'sku' ? 'SKU' : key === 'orderQuantity' ? '数量' : key === 'remark' ? '备注' : column.label }
  })
  defaults.push(...creationGridAttachmentColumns(origin))
  const remaining = new Map(defaults.map((column) => [gridColumnId(column) as string, column]))
  const columns: GridDisplayColumn[] = []
  for (const id of order) {
    const column = remaining.get(id)
    if (column) { columns.push(column); remaining.delete(id) }
  }
  return [...columns, ...remaining.values()]
}

export function readLaborEntryColumnOrder(origin: ExcelProductionOrderOrigin): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(`aibj.labor-create.columns.v1.${origin}`) ?? 'null')
    return laborEntryColumns(origin, Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []).map(gridColumnId)
  } catch { return laborEntryColumns(origin).map(gridColumnId) }
}

export function saveLaborEntryColumnOrder(origin: ExcelProductionOrderOrigin, order: string[]) {
  try { localStorage.setItem(`aibj.labor-create.columns.v1.${origin}`, JSON.stringify(order)); return true }
  catch { return false }
}

export async function importedLaborRows(orders: ImportedDesignDevOrder[]): Promise<GridRow[]> {
  return Promise.all(orders.map(async (order) => {
    const attachments = (await Promise.all(([
      ['productImages', order.images], ['packagingImages', order.packagingImages], ['cadImages', order.cadImages],
    ] as const).map(([slot, images]) => Promise.all(images.map(async (image, index) => ({
      slot, file: image.file ?? await draftImageToUploadFile(image, `${slot}-${index}.png`),
    })))))).flat()
    return {
      ...newGridRow(), sku: order.sku, style: order.style, productionRequirements: order.productionRequirements,
      orderType: order.orderType === '样品' || order.orderType === '大货' ? [order.orderType] : [],
      supplier: order.supplier, orderQuantity: order.orderQuantity,
      supplierUnitPrice: order.origin === 'design_dev' ? order.unitPrice : '',
      confirmedLaborFee: order.origin === 'quoter' ? order.unitPrice : '',
      gramWeight: order.gramWeight, castingWeight: order.castingWeight,
      supplierNote: order.origin === 'design_dev' ? order.remark : '', remark: order.origin === 'quoter' ? order.remark : '',
      attachments,
    }
  }))
}

export function laborOrdersFromRows(rows: GridRow[], origin: ExcelProductionOrderOrigin): ImportedDesignDevOrder[] {
  return rows.map((row) => {
    const images = (slot: 'productImages' | 'packagingImages' | 'cadImages') => (row.attachments ?? [])
      .filter((item) => item.slot === slot).map(({ file }, index) => ({ id: `${row.rowId}-${slot}-${index}`, name: file.name, url: '', file }))
    return {
      id: row.rowId, origin, sku: row.sku, style: row.style ?? '', productionRequirements: row.productionRequirements,
      ...(origin === 'design_dev' ? { orderType: row.orderType[0] ?? '' } : {}),
      supplier: row.supplier, orderQuantity: row.orderQuantity,
      unitPrice: origin === 'design_dev' ? row.supplierUnitPrice : row.confirmedLaborFee,
      remark: origin === 'design_dev' ? row.supplierNote : row.remark, gramWeight: row.gramWeight, castingWeight: row.castingWeight,
      images: images('productImages'), packagingImages: images('packagingImages'), cadImages: images('cadImages'), sourceLabel: '工费单表格',
    }
  })
}
