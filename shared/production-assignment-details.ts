import { z } from 'zod'
import { SALE_CURRENCIES } from './currencies.js'

function optionalNumber(code: string) {
  return z.union([z.string().trim().max(40), z.number(), z.null()]).refine((value) => value === null || value === '' || (Number.isFinite(Number(value)) && Number(value) >= 0), `production_order_${code}_invalid`).optional()
}

export const assignmentDetailsSchema = z.object({
  mabangOrder: z.string().trim().max(200).optional(),
  expectedQuantity: optionalNumber('expected_quantity'),
  salePrice: optionalNumber('sale_price'),
  saleCurrency: z.enum(SALE_CURRENCIES).optional(),
  customerVersionFee: optionalNumber('customer_fee'),
  remark: z.string().trim().max(8_000).optional(),
  quoteDetails: z.string().trim().max(8_000).optional(),
})

export type AssignmentDetailsInput = z.infer<typeof assignmentDetailsSchema>
export const assignmentDetailsKeys = Object.keys(assignmentDetailsSchema.shape) as Array<keyof AssignmentDetailsInput>
export function hasAssignmentDetails(input: AssignmentDetailsInput) {
  return assignmentDetailsKeys.some((key) => input[key] !== undefined)
}
