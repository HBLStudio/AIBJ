import { productionCreationInputSchema } from '../../shared/production-creation-input'
import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { validateGridAttachments, type GridRow } from './productionOrderGridModel'

export type ProductionGridIssue = { field?: string; message: string }

export function validateProductionGridRow(row: GridRow, role: ProductionCreationRole) {
  const parsed = productionCreationInputSchema.safeParse({
    ...row, creationRole: role, orderType: row.orderType[0], needsCadConfirmation: row.needsCadConfirmation ?? undefined,
    needsMold: row.needsMold ?? undefined, needsProductImages: row.needsProductImages ?? undefined,
  })
  const issues: ProductionGridIssue[] = parsed.success ? [] : parsed.error.issues.map((issue) => ({
    field: typeof issue.path[0] === 'string' ? issue.path[0] : undefined,
    message: manualProductionErrorMessages[issue.message] ?? '请检查本行字段。',
  }))
  const attachments = row.attachments ?? []
  if (!attachments.some(({ slot }) => slot === 'productImages')) issues.push({ field: 'productImages', message: manualProductionErrorMessages.production_order_product_image_required })
  try { validateGridAttachments(attachments, { unlimitedProductImages: role === 'sales' }) }
  catch (reason) { issues.push({ message: reason instanceof Error ? reason.message : '请检查本行附件。' }) }
  return { parsed, issues }
}
