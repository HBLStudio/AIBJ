import { MATERIAL_OPTIONS, STYLE_OPTIONS, type ImportedProduct } from './quoteImport'
import type { FieldErrors } from './NewQuoteProductCard'
import type { QuoteRow } from './quoteTypes'

export type QuoteCreationFailure = { productId: string; index: number; sku: string; sourceLabel?: string; message: string; requestId?: string | null }
export type QuoteCreationResult = { quotes: QuoteRow[]; savedProductIds: string[]; failures: QuoteCreationFailure[]; recordId: string | null }
export type QuoteCreationSubmit = (products: ImportedProduct[]) => Promise<QuoteCreationResult>

export function quoteProductFieldErrors(product: ImportedProduct): FieldErrors {
  const fields: FieldErrors = {}
  if (!product.images.length) fields.images = '请补充至少一张产品图片。'
  if (!product.productionRequirement.trim()) fields.productionRequirement = '请输入补充描述。'
  if (!MATERIAL_OPTIONS.includes(product.material as (typeof MATERIAL_OPTIONS)[number])) fields.material = '请选择材质。'
  if (!STYLE_OPTIONS.includes(product.style as (typeof STYLE_OPTIONS)[number])) fields.style = '请选择款式。'
  if (!product.customer.trim()) fields.customer = '请输入客户名称。'
  if ((product.supplierNote?.trim().length ?? 0) > 2000) fields.supplierNote = '供应商备注不能超过 2000 字。'
  return fields
}

export function quoteCreationSummary(result: QuoteCreationResult) {
  return `已保存 ${result.savedProductIds.length} 款，失败 ${result.failures.length} 款。`
}

export function quoteFailureLabel(failure: QuoteCreationFailure) {
  return `原第 ${failure.index} 行 · SKU：${failure.sku || '未填写'}${failure.sourceLabel ? ` · ${failure.sourceLabel}` : ''}`
}
