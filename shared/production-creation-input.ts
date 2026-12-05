import { z } from 'zod'
import { manualProductionOrderSchema } from './manual-production-order-input.js'
import { productionCreationExtraFields } from './production-creation-role.js'

const optionalText = (max: number) => z.string().trim().max(max).optional().default('')
const optionalNumber = () => optionalText(40).refine((value) => !value || Number.isFinite(Number(value)) && Number(value) >= 0, { message: 'production_order_labor_number_invalid' })
const extras = z.object({
  creationRole: z.enum(['sales', 'design_dev', 'quoter']),
  supplier: optionalText(200),
  supplierUnitPrice: optionalNumber(),
  confirmedLaborFee: optionalNumber(),
  supplierNote: optionalText(8_000),
  gramWeight: optionalNumber(),
  castingWeight: optionalNumber(),
  importedTotal: optionalText(200),
})

export const productionCreationInputSchema = z.preprocess((value) => {
  if (!value || typeof value !== 'object') return value
  const input = value as Record<string, unknown>
  return input.creationRole === 'design_dev' || input.creationRole === 'quoter'
    ? { ...input, needsCadConfirmation: false, needsProductImages: input.needsProductImages ?? true }
    : value
}, manualProductionOrderSchema.and(extras).superRefine((input, context) => {
  const allowed: readonly string[] = productionCreationExtraFields[input.creationRole]
  const keys = new Set(Object.values(productionCreationExtraFields).flat())
  for (const key of keys) {
    if (key !== 'saleCurrency' && !allowed.includes(key) && input[key]) {
      context.addIssue({ code: 'custom', path: [key], message: 'production_order_identity_field_invalid' })
    }
  }
}))
