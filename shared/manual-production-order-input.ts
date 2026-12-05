import { z } from 'zod'
import { manualProductionTextFields as textFields, manualProductionNumberFields as numberFields } from './manual-production-order-errors.js'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from './quote-product-options.js'
import { DEFAULT_SALE_CURRENCY, SALE_CURRENCIES } from './currencies.js'

function textField(field: keyof typeof textFields, required = false) {
  const { code, max } = textFields[field]
  const value = z.string({ error: (issue) => `production_order_${code}_${required && issue.input === undefined ? 'required' : 'invalid'}` }).trim().max(max, { error: `production_order_${code}_too_long` })
  return required
    ? value.min(1, { error: `production_order_${code}_required` })
    : value.optional().default('')
}

function numberField(field: keyof typeof numberFields, required = false) {
  const { code } = numberFields[field]
  const value = z.string({ error: (issue) => `production_order_${code}_${required && issue.input === undefined ? 'required' : 'invalid'}` }).trim().max(40, { error: `production_order_${code}_too_long` })
    .refine((input) => !input || (Number.isFinite(Number(input)) && Number(input) >= 0), { error: `production_order_${code}_invalid` })
  return required
    ? value.min(1, { error: `production_order_${code}_required` })
    : value.optional().default('')
}

export const manualProductionOrderSchema = z.object({
  handlerId: textField('handlerId'),
  sku: textField('sku'),
  material: z.enum(MATERIAL_OPTIONS, {
    error: (issue) => issue.input === undefined || issue.input === '' ? 'production_order_material_required' : 'production_order_material_invalid',
  }),
  style: z.enum(STYLE_OPTIONS, {
    error: (issue) => issue.input === undefined || issue.input === '' ? 'production_order_style_required' : 'production_order_style_invalid',
  }),
  productionRequirements: textField('productionRequirements', true),
  orderType: z.enum(['样品', '大货', '串珠款'], { error: 'production_order_type_required' }),
  needsCadConfirmation: z.boolean({ error: 'production_order_needs_cad_confirmation_invalid' }).optional(),
  needsProductImages: z.boolean({ error: 'production_order_needs_product_images_invalid' }).optional(),
  needsMold: z.boolean({ error: 'production_order_needs_mold_invalid' }).optional(),
  urgency: z.enum(['紧急', '正常交期'], { error: 'production_order_urgency_required' }),
  orderQuantity: numberField('orderQuantity', true),
  expectedQuantity: numberField('expectedQuantity'),
  mabangOrder: textField('mabangOrder'),
  salePrice: numberField('salePrice'),
  saleCurrency: z.enum(SALE_CURRENCIES).optional().default(DEFAULT_SALE_CURRENCY),
  customerVersionFee: numberField('customerVersionFee'),
  quoteDetails: textField('quoteDetails'),
  remark: textField('remark'),
}).refine(({ needsCadConfirmation }) => needsCadConfirmation !== undefined, {
  path: ['needsCadConfirmation'], message: 'production_order_needs_cad_confirmation_required',
  when: ({ value }) => workflowChoiceMissing(value, 'needsCadConfirmation'),
}).refine(({ needsProductImages }) => needsProductImages !== undefined, {
  path: ['needsProductImages'], message: 'production_order_needs_product_images_required',
  when: ({ value }) => workflowChoiceMissing(value, 'needsProductImages'),
}).refine(({ needsMold }) => needsMold !== undefined, {
  path: ['needsMold'], message: 'production_order_needs_mold_required',
  when: ({ value }) => workflowChoiceMissing(value, 'needsMold'),
}).transform((input) => ({
  ...input,
  needsCadConfirmation: input.orderType === '串珠款' ? false : input.needsCadConfirmation!,
  needsProductImages: input.orderType === '串珠款' ? false : input.needsProductImages!,
  needsMold: input.orderType === '大货' ? input.needsMold! : false,
}))

function workflowChoiceMissing(value: unknown, field: 'needsCadConfirmation' | 'needsProductImages' | 'needsMold') {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return row[field] === undefined && (row.orderType === '大货' || (row.orderType === '样品' && field !== 'needsMold'))
}
