import { z } from 'zod'
import { calculateSemiFinishedWeight, isGoldMaterial, isSilverMaterial, parseStoredCalculation } from '../../shared/quote-calculation.js'
import { hasCastingWeight } from '../../shared/casting-rules.js'
import { isKGoldPlainChainCatalogQuote } from '../../shared/k-gold-plain-chain.js'
import { formatEstimatedWeight, formatVersionFee, resolveVersionFeeAmount } from './quote-export-row.js'
import { quotePayloadFields } from './quote-payload.js'
import { normalizeQuoteImageMetadata, quoteImageIdentity } from './quote-store-formatters.js'
import { DEFAULT_SALE_CURRENCY, SALE_CURRENCIES } from '../../shared/currencies.js'

export const MAX_ORDER_IMAGE_COUNT = 10


export const quoteOrderFieldsSchema = z.object({
  handlerId: z.string().trim().max(200).optional().default(''),
  mabangOrder: z.string().trim().max(200).optional().default(''),
  sku: z.string().trim().max(200).optional().default(''),
  productionRequirements: z.string().trim().max(8_000).optional().default(''),
  orderType: z.array(z.enum(['样品', '大货', '串珠款'])).max(1).optional().default([]),
  needsCadConfirmation: z.boolean().optional(),
  needsProductImages: z.boolean().optional(),
  needsMold: z.boolean().optional(),
  urgency: z.enum(['紧急', '正常交期']).or(z.literal('')).optional().default(''),
  orderQuantity: z.string().trim().max(40).optional().default(''),
  expectedQuantity: z.string().trim().max(40).optional().default(''),
  salePrice: z.string().trim().max(40).optional().default(''),
  saleCurrency: z.enum(SALE_CURRENCIES).optional().default(DEFAULT_SALE_CURRENCY),
  customerVersionFee: z.string().trim().max(40).optional().default(''),
  quoteDetails: z.string().trim().max(20_000).optional().default(''),
  remark: z.string().trim().max(8_000).optional().default(''),
  productImageKeepIds: z.array(z.string().trim().min(1).max(200)).max(MAX_ORDER_IMAGE_COUNT).optional(),
  cadImageKeepIds: z.array(z.string().trim().min(1).max(200)).max(MAX_ORDER_IMAGE_COUNT).optional(),
  productImages: z.array(z.record(z.string(), z.unknown())).max(MAX_ORDER_IMAGE_COUNT).optional().default([]),
  customerLogos: z.array(z.record(z.string(), z.unknown())).max(10).optional().default([]),
  dxfFiles: z.array(z.record(z.string(), z.unknown())).max(10).optional().default([]),
})

export const orderSchema = quoteOrderFieldsSchema.superRefine((input, context) => {
  if (!input.orderType.length) {
    context.addIssue({ code: 'custom', path: ['orderType'], message: 'production_order_type_required' })
  }
  if (input.orderType[0] && input.orderType[0] !== '串珠款' && input.needsCadConfirmation === undefined) {
    context.addIssue({ code: 'custom', path: ['needsCadConfirmation'], message: 'production_order_needs_cad_confirmation_required' })
  }
  if (input.orderType[0] && input.orderType[0] !== '串珠款' && input.needsProductImages === undefined) {
    context.addIssue({ code: 'custom', path: ['needsProductImages'], message: 'production_order_needs_product_images_required' })
  }
  if (input.orderType[0] === '大货' && input.needsMold === undefined) {
    context.addIssue({ code: 'custom', path: ['needsMold'], message: 'production_order_needs_mold_required' })
  }
}).transform((input) => ({
  ...input,
  needsCadConfirmation: input.orderType[0] === '串珠款' ? false : input.needsCadConfirmation ?? true,
  needsProductImages: input.orderType[0] === '串珠款' ? false : input.needsProductImages ?? true,
  needsMold: input.orderType[0] === '样品' ? false : input.needsMold ?? false,
}))


export type OrderInput = z.infer<typeof quoteOrderFieldsSchema>


export type QuoteOrderMetrics = { calculationInputs: unknown; calculationResult: string | null; approvedAt: Date | string | null; quoterName: string | null; quoterNote?: string | null }


export function textValue(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join(', ')
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return textValue(item.text) || textValue(item.name) || textValue(item.value)
  }
  return ''
}


export function firstMeaningful(...values: unknown[]) {
  return values.map(textValue).find((value) => value && !/^[-—]+$/.test(value)) ?? ''
}


export function numberFrom(value: unknown) {
  const match = firstMeaningful(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  const parsed = match ? Number(match[0]) : NaN
  return Number.isFinite(parsed) ? parsed : null
}


export function formatChinaDate(value: Date | string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${byType.year}/${byType.month}/${byType.day}`
}


export function parseRecognitionFields(value: unknown) {
  const raw = textValue(value)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch { return {} }
}


export function buildProductionOrderQuoteDetails(quote: { payload: unknown }, metrics: QuoteOrderMetrics = { calculationInputs: null, calculationResult: null, approvedAt: null, quoterName: null, quoterNote: null }) {
  const fields = quotePayloadFields(quote.payload)
  const images = Array.isArray(fields.产品图片) ? fields.产品图片.slice(0, 10) : []
  const calculation = parseStoredCalculation(metrics.calculationInputs)
  const calculationFields = calculation?.inputs.fields ?? {}
  const sourceFields = { ...fields, ...calculationFields }
  const recognitionFields = parseRecognitionFields(sourceFields.识别结果)
  const material = firstMeaningful(sourceFields.材质)
  const catalogQuote = isKGoldPlainChainCatalogQuote(sourceFields) || isKGoldPlainChainCatalogQuote(fields)
  const semiFinishedWeight = catalogQuote ? null : numberFrom(sourceFields.半成品重量) ?? (calculation ? calculateSemiFinishedWeight(material, calculation.inputs.rows, sourceFields) : null)
  const drawingWeight = hasCastingWeight(material, firstMeaningful(sourceFields.款式)) ? numberFrom(sourceFields.倒模重量) ?? numberFrom(recognitionFields.倒模重量) : null
  const weight = formatEstimatedWeight(drawingWeight, semiFinishedWeight) || '-'
  const lines: string[] = []
  if (isSilverMaterial(material)) lines.push(`银价：${firstMeaningful(sourceFields.银价) || '-'}`, `预估银重：${weight}`)
  else if (isGoldMaterial(material)) lines.push(`金价：${firstMeaningful(sourceFields.足金金价, sourceFields.金价) || '-'}`, `预估金重：${weight}`)
  const purchaseCost = firstMeaningful(metrics.calculationResult, calculation?.result)
  const versionFee = resolveVersionFeeAmount({
    fieldValue: firstMeaningful(fields.版费, calculationFields.版费),
    breakdown: calculation?.breakdown.版费,
    rows: calculation?.inputs.rows,
  })
  lines.push(`采购成本：${purchaseCost || '-'}`, `版费：${formatVersionFee(versionFee)}`, `报价人：${firstMeaningful(metrics.quoterName, fields.报价员) || '-'}`, `报价日期：${formatChinaDate(metrics.approvedAt)}`, `报价员备注：${firstMeaningful(metrics.quoterNote, sourceFields.报价员备注) || '-'}`)
  return {
    sku: firstMeaningful(fields.SKU).slice(0, 200),
    style: firstMeaningful(fields.款式),
    material: firstMeaningful(fields.材质),
    quoteDetails: lines.join('\n'),
    productionRequirements: firstMeaningful(fields.产品描述),
    productImages: images,
    cadImages: productionOrderQuoteCadImages(quote.payload),
  }
}

export function productionOrderQuoteCadImages(payload: unknown) {
  return normalizeQuoteImageMetadata(quotePayloadFields(payload).CAD图).filter((image) => quoteImageIdentity(image)).slice(0, MAX_ORDER_IMAGE_COUNT)
}

export function resolveProductionOrderTextFields(
  input: Pick<OrderInput, 'productionRequirements' | 'quoteDetails' | 'sku'>,
  defaults: Pick<ReturnType<typeof buildProductionOrderQuoteDetails>, 'productionRequirements' | 'quoteDetails' | 'sku'>,
) {
  return {
    sku: input.sku || defaults.sku,
    productionRequirements: input.productionRequirements || defaults.productionRequirements,
    quoteDetails: input.quoteDetails || defaults.quoteDetails,
  }
}
