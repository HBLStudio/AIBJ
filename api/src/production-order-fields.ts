import { normalizeProductionStatus, productionHasShipment } from '../../shared/production-workspace-views.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { exclusiveOrderType, inferProductionCreateMethod } from '../../shared/production-order-workflow.js'
import { personUnionId } from './quote-store-records.js'

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function productionPayloadObject(value: unknown) {
  return asRecord(value)
}

export function textField(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) return value.map(textField).filter(Boolean).join('')
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return textField(item.text) || textField(item.name) || textField(item.value)
  }
  return ''
}

function numberField(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const match = textField(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  const parsed = match ? Number(match[0]) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

function timeField(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const text = textField(value)
  if (!text) return null
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

export const PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD = '采购下单完成的时间'

export function productionFeishuFields(payload: unknown) {
  const record = asRecord(payload)
  const fields = asRecord(record.fields)
  return Object.keys(fields).length ? fields : record
}

export function productionProcurementOrderedAtFields(at: Date | number | null) {
  return {
    [PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD]: at == null ? null : at instanceof Date ? at.getTime() : at,
  }
}

function clockFieldEmpty(value: unknown) {
  if (value == null) return true
  if (typeof value === 'string' && !value.trim()) return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

export function preservePendingProductionClockFields(
  previousPayload: unknown,
  nextPayload: Record<string, unknown>,
  pending: boolean,
) {
  if (!pending) return nextPayload
  const previous = asRecord(asRecord(previousPayload).fields)[PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD]
  if (clockFieldEmpty(previous)) return nextPayload
  const nextFields = asRecord(nextPayload.fields)
  if (!clockFieldEmpty(nextFields[PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD])) return nextPayload
  return { ...nextPayload, fields: { ...nextFields, [PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD]: previous } }
}

export function mapFeishuProductionFields(fields: Record<string, unknown>) {
  const sku = textField(fields['SKU(业务提供)']) || textField(fields.SKU)
  const handlerUnionId = personUnionId(fields.跟单员)
  const salespersonUnionId = personUnionId(fields.业务员)
  const orderType = exclusiveOrderType(fields.订单类型)
  const quantity = numberField(fields['下单\n数量'] ?? fields.下单数量)
  const cadResult = textField(fields.业务确认CAD结果) || null
  const sampleResult = textField(fields.业务确认样品结果) || null
  const shipped = textField(fields['业务填写（是否发货）']) || null
  const voidStatus = textField(fields.生产单是否作废) || null
  const remakeResult = sampleResult === '确认退货' ? '确认退货' : null
  return {
    sku: sku || null,
    handlerUnionId,
    salespersonUnionId,
    orderType,
    orderQuantity: quantity,
    urgency: textField(fields.紧急程度) || null,
    cadResult: cadResult === '可生产' || cadResult === '重画' || cadResult === '作废' ? cadResult : null,
    cadConfirmedAt: timeField(fields.业务确认CAD图时间),
    sampleResult: sampleResult === '入库发货' || sampleResult === '确认做大货' || sampleResult === '重新做' ? sampleResult : null,
    sampleConfirmedAt: timeField(fields.样品确认时间),
    sampleReturnedAt: timeField(fields.样品寄回时间),
    remakeResult,
    shipped: shipped === '已发货' || shipped === '未发货' ? shipped : null,
    voidStatus: voidStatus === '作废' ? '作废' : null,
    quoteIdText: textField(fields.报价ID) || null,
    productionRequirements: textField(fields['生产要求(业务填写)']),
    followerSku: textField(fields['SKU(跟单提供)']) || null,
    followerRequirements: textField(fields['生产要求（跟单填写）']),
    supplier: textField(fields.供应商) || null,
    mabangOrder: textField(fields.马帮订单),
    remark: textField(fields.备注),
    salePrice: numberField(fields['售价（RMB）']),
    customerVersionFee: numberField(fields['收取客户的版费（RMB）']),
    quoteDetails: textField(fields.报价格明细),
    origin: inferProductionCreateMethod({ quoteId: textField(fields.报价ID) || null }),
  }
}

export function localProductionPayloadFromFeishu(fields: Record<string, unknown>, previous: unknown) {
  const mapped = mapFeishuProductionFields(fields)
  const prev = asRecord(previous)
  const hasSaleSnapshot = typeof prev.saleCurrency === 'string' && prev.saleCurrency !== 'CNY' && typeof prev.saleExchangeRate === 'number' && typeof prev.salePriceRmb === 'number'
  const legacySalePrice = hasSaleSnapshot ? prev.salePrice : mapped.salePrice ?? prev.salePrice ?? null
  return {
    ...prev,
    handlerId: mapped.handlerUnionId || prev.handlerId || '',
    mabangOrder: mapped.mabangOrder || prev.mabangOrder || '',
    sku: mapped.sku || prev.sku || '',
    productionRequirements: mapped.productionRequirements || prev.productionRequirements || '',
    followerSku: mapped.followerSku || prev.followerSku || '',
    followerRequirements: mapped.followerRequirements || prev.followerRequirements || '',
    orderType: mapped.orderType ? [mapped.orderType] : prev.orderType ?? [],
    urgency: mapped.urgency || prev.urgency || '',
    orderQuantity: mapped.orderQuantity ?? prev.orderQuantity ?? null,
    salePrice: legacySalePrice,
    saleCurrency: hasSaleSnapshot ? prev.saleCurrency : 'CNY',
    saleExchangeRate: hasSaleSnapshot ? prev.saleExchangeRate : 1,
    saleExchangeRateMonth: hasSaleSnapshot ? prev.saleExchangeRateMonth ?? null : null,
    salePriceRmb: hasSaleSnapshot ? prev.salePriceRmb : mapped.salePrice ?? prev.salePriceRmb ?? prev.salePrice ?? null,
    customerVersionFee: mapped.customerVersionFee ?? prev.customerVersionFee ?? null,
    quoteDetails: mapped.quoteDetails || prev.quoteDetails || '',
    remark: mapped.remark || prev.remark || '',
    supplier: mapped.supplier || prev.supplier || '',
    fields,
  }
}

export function productionListSku(input: {
  sku?: string | null
  payloadSku?: string | null
  quoteSku?: string | null
  followerSku?: string | null
}) {
  return input.followerSku?.trim() || input.sku?.trim() || input.payloadSku?.trim() || input.quoteSku?.trim() || ''
}

export function productionHasAttachment(payload: unknown, localKey: string, feishuKey: string) {
  const record = productionPayloadObject(payload)
  if (Array.isArray(record[localKey]) && record[localKey].length > 0) return true
  const fields = asRecord(record.fields)
  return Array.isArray(fields[feishuKey]) && fields[feishuKey].length > 0
}

export function productionListStatus(input: {
  salespersonUnionId?: string | null
  createMethod?: string | null
  workflowStatus?: string | null
  handlerUnionId?: string | null
  remakeResult?: string | null
  voided: boolean
  complete: boolean
  cadResult: string | null
  orderType: string | null
  sampleResult: string | null
  needsCadConfirmation?: boolean | null
  closeStatus?: string | null
  pauseStatus?: string | null
}) {
  // Keep the workflow status canonical. Terminal business outcomes are
  // exposed separately so action and timeline consumers keep seeing the
  // state-machine values they already understand.
  if (input.workflowStatus === '已结单') return '已结单'
  if (input.closeStatus === '待审核') return '结单待审核'
  if (input.complete && !input.voided) return '已完成'
  if (input.voided) return '已作废'
  if (input.workflowStatus === '待确认作废') return '待确认作废'
  if (input.pauseStatus === '待确认暂停' || input.pauseStatus === '已暂停' || input.pauseStatus === '待确认启用') return input.pauseStatus
  if (productionSameOwnerSupplierStep(input.workflowStatus, input.salespersonUnionId, input.handlerUnionId)) return '待确认供应商'
  if (!input.voided && !input.complete && input.needsCadConfirmation === false && input.workflowStatus?.trim() && ['待提交CAD', '待确认CAD'].includes(input.workflowStatus.trim())) return '待确认供应商'
  if (!input.voided && !input.complete && input.createMethod !== 'sample_to_bulk' && input.needsCadConfirmation !== false && input.workflowStatus?.trim() === '待确认供应商' && !input.cadResult?.trim()) return '待提交CAD'
  if (input.workflowStatus?.trim()) return normalizeProductionStatus(input.workflowStatus)
  if (!input.handlerUnionId?.trim()) return '待指派跟单员'
  if (input.needsCadConfirmation === false) return '待确认供应商'
  if (input.cadResult === '重画') return '待提交CAD'
  if (!input.cadResult) return '待提交CAD'
  if (input.orderType === '样品' && !input.sampleResult) return '待确认样品'
  return '工费确认中'
}

export function productionListOutcome(input: Pick<Parameters<typeof productionListStatus>[0], 'remakeResult' | 'voided' | 'complete' | 'workflowStatus' | 'orderType' | 'sampleResult'> & { shipped: string | null }) {
  if (input.workflowStatus === '已结单') return '已结单'
  if (input.remakeResult === '确认退货') return '退货'
  if (input.voided) return '作废'
  if (input.workflowStatus === '待确认作废') return null
  if (productionHasShipment(input)) return '入库发货'
  if (input.complete) return input.orderType === '样品' && input.sampleResult === '确认做大货' ? '已转大货' : '流程完成'
  return null
}

export function firstProductionImage(
  orderId: string,
  images: unknown,
  imageBase = '/api/production-workspace',
) {
  const items = Array.isArray(images) ? images : []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const assetId = textField(record.asset_id)
    const fileToken = textField(record.file_token ?? record.attachmentToken ?? record.id)
    const key = assetId || fileToken
    if (!key) continue
    return {
      url: `${imageBase}/${encodeURIComponent(orderId)}/images/${encodeURIComponent(key)}`,
      name: textField(record.name) || '产品图',
      fileToken: key,
    }
  }
  return null
}

export function listProductionImages(
  orderId: string,
  images: unknown,
  fallbackName: string,
  imageBase = '/api/production-workspace',
) {
  const items = Array.isArray(images) ? images : []
  const listed: Array<{ url: string; name: string; fileToken: string; contentType?: string }> = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const assetId = textField(record.asset_id)
    const fileToken = textField(record.file_token ?? record.attachmentToken ?? record.id)
    const key = assetId || fileToken
    if (!key) continue
    listed.push({
      url: `${imageBase}/${encodeURIComponent(orderId)}/images/${encodeURIComponent(key)}`,
      name: textField(record.name) || fallbackName,
      fileToken: key,
      contentType: textField(record.content_type ?? record.contentType ?? record.mime_type) || undefined,
    })
  }
  return listed
}

export function productionFinalConfirmationImageSource(payload: Record<string, unknown>): unknown[] {
  if (Array.isArray(payload.finalConfirmationImages)) return payload.finalConfirmationImages
  const fields = asRecord(payload.fields)
  if (Array.isArray(fields.finalConfirmationImages)) return fields.finalConfirmationImages
  return Array.isArray(fields.最终确认图片) ? fields.最终确认图片 : []
}

export function productionAttachmentImages(
  orderId: string,
  payload: unknown,
  localKey: string,
  feishuKey: string,
  fallbackName: string,
) {
  const record = productionPayloadObject(payload)
  const local = listProductionImages(orderId, record[localKey], fallbackName)
  if (localKey === 'finalConfirmationImages') return listProductionImages(orderId, productionFinalConfirmationImageSource(record), fallbackName)
  if ((record.designSourceSync === true || record.finalConfirmationFromCad === true) && ['cadImages', 'finalConfirmationImages'].includes(localKey) && Object.hasOwn(record, localKey)) return local
  if (local.length) return local
  return listProductionImages(orderId, asRecord(record.fields)[feishuKey], fallbackName)
}

export function productionImageKeys(payload: unknown) {
  const record = productionPayloadObject(payload)
  const fields = asRecord(record.fields)
  const buckets = [record.productImages, record.customerLogos, record.cadImages, record.dxfFiles, record.packagingImages, record.sampleImages, record.moldImages, record.finalConfirmationImages, record.supplierConfirmImages, fields.产品图片, fields.CAD图, fields.客户logo, fields.镭射DXF文件, fields.样品实物图, fields.模具影像]
  const keys = new Set<string>()
  for (const bucket of buckets) {
    if (!Array.isArray(bucket)) continue
    for (const item of bucket) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const assetId = textField(row.asset_id)
      const fileToken = textField(row.file_token ?? row.attachmentToken ?? row.id)
      if (assetId) keys.add(assetId)
      if (fileToken) keys.add(fileToken)
    }
  }
  return keys
}

export function productionUpdateFields(input: {
  cadResult?: string | null
  cadConfirmedAt?: Date | null
  sampleResult?: string | null
  sampleReturnedAt?: Date | null
  shipped?: string | null
  voidStatus?: string | null
  orderType?: string | null
  handlerUnionId?: string | null
  orderQuantity?: number | null
  urgency?: string | null
  bossUnionId?: string | null
  supplier?: string | null
  quoterUnionId?: string | null
  sku?: string | null
  productionRequirements?: string | null
  followerSku?: string | null
  followerRequirements?: string | null
}) {
  const fields: Record<string, unknown> = {}
  if (input.cadResult !== undefined) fields.业务确认CAD结果 = input.cadResult
  if (input.cadConfirmedAt) fields.业务确认CAD图时间 = input.cadConfirmedAt.getTime()
  if (input.sampleResult !== undefined) fields.业务确认样品结果 = input.sampleResult
  if (input.sampleReturnedAt) fields.样品寄回时间 = input.sampleReturnedAt.getTime()
  if (input.shipped !== undefined) fields['业务填写（是否发货）'] = input.shipped
  if (input.voidStatus !== undefined) fields.生产单是否作废 = input.voidStatus
  if (input.orderType) fields.订单类型 = [input.orderType]
  if (input.handlerUnionId) fields.跟单员 = [{ id: input.handlerUnionId }]
  if (input.orderQuantity !== undefined && input.orderQuantity !== null) fields['下单\n数量'] = input.orderQuantity
  if (input.urgency) fields.紧急程度 = input.urgency
  if (input.bossUnionId) fields.老板 = [{ id: input.bossUnionId }]
  if (input.supplier) fields.供应商 = input.supplier
  if (input.quoterUnionId) fields.报价员 = [{ id: input.quoterUnionId }]
  if (input.sku !== undefined) fields['SKU(业务提供)'] = input.sku
  if (input.productionRequirements !== undefined) fields['生产要求(业务填写)'] = input.productionRequirements
  if (input.followerSku !== undefined) fields['SKU(跟单提供)'] = input.followerSku
  if (input.followerRequirements !== undefined) fields['生产要求（跟单填写）'] = input.followerRequirements
  return fields
}
