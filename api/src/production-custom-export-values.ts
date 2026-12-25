import { productionListExtraValues } from './production-order-list-extra-fields.js'
import { listProductionImages, productionListOutcome, productionListSku, productionListStatus } from './production-order-fields.js'
import {
  productionCreateMethodLabel,
  productionIsComplete,
  productionIsVoid,
  productionOrderTypeFromValue,
  productionStatusDisplayLabel,
} from '../../shared/production-order-workflow.js'
import type { ProductionCustomExportFieldId } from '../../shared/production-custom-export.js'
import type { ProductionCustomExportAttachment } from './production-custom-export-images.js'
import { productionTimelinessColumnValues, type ProductionTimelinessEvent } from '../../shared/production-timeliness.js'

export type ProductionCustomExportCell = string | number | { attachments: ProductionCustomExportAttachment[] }

export type ProductionCustomExportSource = {
  id: string
  businessId: string | null
  feishuRecordId: string | null
  mabangOrder: string | null
  sku: string | null
  payloadSku: string | null
  quoteSku: string | null
  businessSku: string | null
  followerSku: string | null
  businessRequirements: string | null
  followerRequirements: string | null
  createMethod: string | null
  orderType: string | null
  payloadOrderType: unknown
  workflowStatus: string | null
  handlerUnionId: string | null
  handlerName: string | null
  salespersonName: string | null
  quoterName: string | null
  purchaserName: string | null
  supplier: string | null
  createdAt: string | null
  updatedAt: string | null
  pushedAt?: string | null
  timelinessEvents?: ProductionTimelinessEvent[]
  contractStatus: string | null
  laborStatus: string | null
  cadResult: string | null
  sampleResult: string | null
  remakeResult: string | null
  shipped: string | null
  voidStatus: string | null
  needsCadConfirmation: string | null
  salePrice: string | null
  saleCurrency: string | null
  saleExchangeRate: string | null
  salePriceRmb: string | null
  productImages: unknown
  listPayload: unknown
}

function text(value: unknown) {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return null
}

function jsonValue(value: unknown) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) as unknown } catch { return value }
}

export function productionCustomExportSource(row: Record<string, unknown>): ProductionCustomExportSource {
  return {
    id: text(row.id) ?? '',
    businessId: text(row.business_id),
    feishuRecordId: text(row.feishu_record_id),
    mabangOrder: text(row.mabang_order),
    sku: text(row.sku),
    payloadSku: text(row.payload_sku),
    quoteSku: text(row.quote_sku),
    businessSku: text(row.business_sku),
    followerSku: text(row.follower_sku),
    businessRequirements: text(row.business_requirements),
    followerRequirements: text(row.follower_requirements),
    createMethod: text(row.create_method),
    orderType: text(row.order_type),
    payloadOrderType: jsonValue(row.payload_order_type),
    workflowStatus: text(row.workflow_status),
    handlerUnionId: text(row.handler_union_id),
    handlerName: text(row.handler_name),
    salespersonName: text(row.salesperson_name),
    quoterName: text(row.quoter_name),
    purchaserName: text(row.purchaser_name),
    supplier: text(row.supplier),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    pushedAt: text(row.pushed_at),
    timelinessEvents: Array.isArray(row.timeliness_events) ? row.timeliness_events : undefined,
    contractStatus: text(row.contract_status),
    laborStatus: text(row.labor_status),
    cadResult: text(row.cad_result),
    sampleResult: text(row.sample_result),
    remakeResult: text(row.remake_result),
    shipped: text(row.shipped),
    voidStatus: text(row.void_status),
    needsCadConfirmation: text(row.payload_needs_cad_confirmation),
    salePrice: text(row.sale_price),
    saleCurrency: text(row.sale_currency),
    saleExchangeRate: text(row.sale_exchange_rate),
    salePriceRmb: text(row.sale_price_rmb),
    productImages: jsonValue(row.product_images),
    listPayload: jsonValue(row.list_payload),
  }
}

function formatExportDateTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

function attachmentCell(value: ReturnType<typeof listProductionImages>): ProductionCustomExportCell {
  return { attachments: value.map(({ fileToken, name, contentType }) => ({ fileToken, name, contentType })) }
}

function extraText(extra: Record<string, unknown>, field: string) {
  const value = extra[field]
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return attachmentCell(value as ReturnType<typeof listProductionImages>)
  if (value == null) return ''
  return String(value)
}

function followerSkuVisible(canSeeSupplier: boolean, contractStatus: string | null) {
  return canSeeSupplier || contractStatus === '已下发' || contractStatus === '已变更'
}

export function productionCustomExportCells(
  source: ProductionCustomExportSource,
  fields: readonly ProductionCustomExportFieldId[],
  access: { canSeeSupplier: boolean; canSeeConfirmedLaborFee: boolean },
) {
  const orderType = source.orderType || productionOrderTypeFromValue(source.payloadOrderType)
  const needsCad = source.needsCadConfirmation !== 'false'
  const issued = source.contractStatus === '已下发' || source.contractStatus === '已变更'
  const state = {
    createMethod: source.createMethod,
    orderType,
    voidStatus: source.voidStatus,
    cadResult: source.cadResult,
    sampleResult: source.sampleResult,
    remakeResult: source.remakeResult,
    shipped: source.shipped,
    contractExportedAt: issued ? source.createdAt : null,
    handlerUnionId: source.handlerUnionId,
    hasFollowerSku: Boolean(source.followerSku?.trim()),
    orderQuantity: null,
    workflowStatus: source.workflowStatus,
    laborStatus: source.laborStatus,
    needsCadConfirmation: needsCad,
  }
  const voided = productionIsVoid(state)
  const complete = productionIsComplete(state)
  const visibleFollowerSku = followerSkuVisible(access.canSeeSupplier, source.contractStatus) ? source.followerSku : null
  const extra = productionListExtraValues(source.id, source.listPayload, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
  const timeliness = productionTimelinessColumnValues(source.timelinessEvents ?? [], source.pushedAt ?? null)
  const hasPrice = source.salePrice != null && source.salePrice !== ''
  const currency = source.saleCurrency || (hasPrice ? 'CNY' : '')
  const values: Record<string, ProductionCustomExportCell> = {
    image: attachmentCell(listProductionImages(source.id, source.productImages, '产品图')),
    mabangOrder: source.mabangOrder ?? '',
    sku: productionListSku({ sku: source.businessSku || source.sku, followerSku: visibleFollowerSku, payloadSku: source.payloadSku, quoteSku: source.quoteSku }),
    businessSku: source.businessSku ?? '',
    followerSku: visibleFollowerSku ?? '',
    productionRequirements: source.businessRequirements ?? '',
    followerRequirements: source.followerRequirements ?? '',
    orderType: orderType ?? '',
    status: productionListOutcome({
      workflowStatus: source.workflowStatus, shipped: source.shipped,
      remakeResult: source.remakeResult,
      voided, complete, orderType, sampleResult: source.sampleResult,
    }) || productionStatusDisplayLabel(productionListStatus({
      createMethod: source.createMethod, workflowStatus: source.workflowStatus, handlerUnionId: source.handlerUnionId,
      remakeResult: source.remakeResult,
      voided, complete, cadResult: source.cadResult, orderType, sampleResult: source.sampleResult, needsCadConfirmation: needsCad,
    }), orderType, source.laborStatus),
    orderStatus: source.contractStatus ?? '',
    salePrice: hasPrice ? source.salePrice ?? '' : '',
    saleCurrency: currency,
    saleExchangeRate: hasPrice ? source.saleExchangeRate || (currency === 'CNY' ? '1' : '0') : '',
    salePriceRmb: hasPrice ? source.salePriceRmb || source.salePrice || '' : '',
    sampleResult: source.sampleResult ?? '',
    handler: source.handlerName ?? '',
    salesperson: source.salespersonName ?? '',
    quoter: source.quoterName ?? '',
    purchaser: source.purchaserName ?? '',
    supplier: access.canSeeSupplier ? source.supplier ?? '' : '',
    createMethod: productionCreateMethodLabel(source.createMethod),
    createdAt: formatExportDateTime(source.createdAt),
    updatedAt: formatExportDateTime(source.updatedAt),
    pushedAt: formatExportDateTime(source.pushedAt ?? null),
    supplierConfirmedAt: formatExportDateTime(timeliness.supplierConfirmedAt),
    cadConfirmedAt: formatExportDateTime(timeliness.cadConfirmedAt),
    procurementOrderedAt: formatExportDateTime(timeliness.procurementOrderedAt),
    samplePhotosSubmittedAt: formatExportDateTime(timeliness.samplePhotosSubmittedAt),
    supplierConfirmationDays: timeliness.supplierConfirmationDays ?? '',
    cadDrawingDays: timeliness.cadDrawingDays ?? '',
    laborConfirmationDays: timeliness.laborConfirmationDays ?? '',
    supplierProductionDays: timeliness.supplierProductionDays ?? '',
    fullProcessDays: timeliness.fullProcessDays ?? '',
    recordId: source.businessId || source.feishuRecordId || source.id,
  }
  return fields.map((field) => values[field] ?? extraText(extra, field))
}
