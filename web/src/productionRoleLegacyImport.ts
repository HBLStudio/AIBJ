import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { normalizeLegacyImportMaterial } from '../../shared/legacy-quote-product'
import { isAllowedQuoteMaterial } from '../../shared/quote-product-options'
import { parseDesignDevOrdersBuffer } from './designDevImportCore'
import { newGridRow, validateGridAttachments, type GridRow } from './productionOrderGridModel'

function fileFromImage(image: { url: string; name: string }) {
  const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(image.url)
  if (!match) throw new Error('旧模板图片无法读取，请重新嵌入实际图片。')
  return new File([Uint8Array.from(atob(match[2]!), (char) => char.charCodeAt(0))], image.name, { type: match[1] })
}

export async function parseLegacyProductionRoleRows(name: string, buffer: ArrayBuffer, role: ProductionCreationRole, cells: unknown[][]): Promise<GridRow[]> {
  if (role === 'sales') throw new Error('角色模板不能作为业务员模板导入，请切换建单身份。')
  const result = await parseDesignDevOrdersBuffer(name, buffer, { warnOrderType: false })
  if (result.warnings.length) throw new Error(result.warnings.join('\n') + '\n请修正旧模板后重新导入，原有草稿未改变。')
  return result.orders.map((order) => {
    if (order.origin !== role) throw new Error('模板与当前建单身份不一致，请切换建单身份。')
    const materialText = /材质[：:]\s*([^\n]+)/.exec(order.productionRequirements)?.[1] ?? ''
    const material = normalizeLegacyImportMaterial(materialText)
    const row: GridRow = {
      ...newGridRow(), sku: order.sku, style: order.style, material: isAllowedQuoteMaterial(material) ? material : '',
      productionRequirements: order.productionRequirements, supplier: order.supplier,
      orderQuantity: order.orderQuantity, gramWeight: order.gramWeight, castingWeight: order.castingWeight,
      supplierUnitPrice: role === 'design_dev' ? order.unitPrice : '',
      confirmedLaborFee: role === 'quoter' ? order.unitPrice : '',
      supplierNote: role === 'design_dev' ? order.remark : '', remark: role === 'quoter' ? order.remark : '',
      attachments: [
        ...order.images.map((image) => ({ slot: 'productImages' as const, file: fileFromImage(image) })),
        ...order.packagingImages.map((image) => ({ slot: 'packagingImages' as const, file: fileFromImage(image) })),
        ...order.cadImages.map((image) => ({ slot: 'cadImages' as const, file: fileFromImage(image) })),
      ],
    }
    const header = (cells[0] ?? []).findIndex((cell) => String(cell).trim() === '合计')
    const sourceRow = Number(/第\s*(\d+)\s*行/.exec(order.sourceLabel)?.[1]) - 1
    if (role === 'design_dev' && header >= 0) row.importedTotal = String(cells[sourceRow]?.[header] ?? '')
    validateGridAttachments(row.attachments ?? [])
    return row
  })
}
