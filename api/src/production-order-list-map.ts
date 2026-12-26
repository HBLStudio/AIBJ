import { productionRowHeight } from '../../shared/production-row-height.js'
import { productionCanResubmit } from './production-order-resubmit.js'
import { productionCreateMethodLabel, productionIsComplete, productionIsVoid } from '../../shared/production-order-workflow.js'
import { listProductionImages, productionListSku, productionListOutcome, productionListStatus } from './production-order-fields.js'
import { productionListExtraValues } from './production-order-list-extra-fields.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { productionSupplierDetailsMissingFields } from '../../shared/production-supplier-details.js'
import { productionListActions } from './production-list-actions.js'
import { productionRecordAccess, type ProductionSameOwnerPolicy } from './production-same-owner-access.js'
import { productionDesignSyncActive } from './production-design-sync.js'
import { productionPayloadObject } from './production-order-fields.js'
import { productionPayloadBoolean } from '../../shared/production-payload-values.js'
import { productionTimelinessColumnValues, type ProductionTimelinessEvent } from '../../shared/production-timeliness.js'

export type ProductionListRow = {
  design_salesperson?: boolean
  id: string
  business_id?: string | null
  row_height?: number | null
  feishu_record_id: string | null
  mabang_order: string | null
  sku: string | null
  payload_sku: string | null
  quote_sku: string | null
  business_sku: string | null
  follower_sku: string | null
  follower_sku_present?: boolean
  business_requirements: string | null
  follower_requirements: string | null
  requirements?: string | null
  quote_description?: string | null
  product_images: unknown
  payload_order_type: unknown
  payload_needs_cad_confirmation: string | null
  create_method: string
  order_type: string | null
  cad_result: string | null
  sample_result: string | null
  shipped: string | null
  void_status: string | null
  void_confirmed_at?: Date | string | null
  remake_result: string | null
  workflow_status: string | null
  close_status: string | null
  close_requested_by_union_id: string | null
  close_requested_by_name: string | null
  close_requested_at: string | null
  close_request_note: string | null
  close_reviewed_by_union_id: string | null
  close_reviewed_by_name: string | null
  close_reviewed_at: string | null
  close_review_note: string | null
  pause_status?: string | null
  pause_requested_by_union_id?: string | null
  pause_requested_by_name?: string | null
  pause_requested_at?: string | null
  pause_request_note?: string | null
  pause_confirmed_by_union_id?: string | null
  pause_confirmed_by_name?: string | null
  pause_confirmed_at?: string | null
  pause_confirm_note?: string | null
  handler_union_id: string | null
  handler_name: string | null
  salesperson_union_id: string | null
  salesperson_name: string | null
  quoter_union_id: string | null
  quoter_name: string | null
  purchaser_union_id: string | null
  purchaser_name: string | null
  supplier: string | null
  created_at: string
  updated_at: string | null
  pushed_at?: string | Date | null
  timeliness_events?: ProductionTimelinessEvent[]
  contract_status: string | null
  labor_status: string | null
  labor_review_submitted: boolean
  contract_previously_issued: boolean
  has_linked_quote?: boolean
  supplier_draft_link_conflict?: boolean
  related_quote_ambiguous: boolean
  sync_status: string | null
  sku_source: string
  sale_price: string | null
  sale_currency: string | null
  sale_exchange_rate: string | null
  sale_exchange_rate_month: string | null
  sale_price_rmb: string | null
  list_payload: unknown
}

export function mapProductionListRow(row: ProductionListRow, input: { roles: Set<string>; actionKeys: Set<string>; unionId: string; canSeeSupplier: boolean; canSeeConfirmedLaborFee: boolean; sameOwnerPolicy?: ProductionSameOwnerPolicy }) {
  const { unionId, canSeeConfirmedLaborFee } = input
  const pushedAt = row.pushed_at instanceof Date ? row.pushed_at.toISOString() : row.pushed_at ?? null
  const access = productionRecordAccess(input.roles, input.actionKeys, unionId, row.salesperson_union_id, row.handler_union_id, input.sameOwnerPolicy ?? null)
  const { roles, actionKeys } = access
  const canSeeSupplier = input.canSeeSupplier || Boolean(access.sameOwnerAccess)
  const canSeeFollowerSku = canSeeSupplier || row.contract_status === '已下发' || row.contract_status === '已变更'
  const visibleFollowerSku = canSeeFollowerSku ? row.follower_sku : null
  const orderType = row.order_type
    || (Array.isArray(row.payload_order_type) && row.payload_order_type.includes('大货') ? '大货' : null)
    || (Array.isArray(row.payload_order_type) && row.payload_order_type.includes('串珠款') ? '串珠款' : null)
    || (Array.isArray(row.payload_order_type) && row.payload_order_type.includes('样品') ? '样品' : null)
  const state = {
    createMethod: row.create_method,
    orderType,
    voidStatus: row.void_status,
    voidConfirmedAt: row.void_confirmed_at,
    cadResult: row.cad_result,
    sampleResult: row.sample_result,
    remakeResult: row.remake_result,
    shipped: row.shipped,
    contractExportedAt: row.contract_status === '已下发' || row.contract_status === '已变更' ? row.created_at : null,
    contractPreviouslyIssued: row.contract_previously_issued,
    isLocalProduction: row.feishu_record_id == null,
    hasFollowerSku: Boolean(row.follower_sku?.trim()),
    relatedQuoteAmbiguous: row.related_quote_ambiguous,
    handlerUnionId: row.handler_union_id,
    salespersonUnionId: row.salesperson_union_id,
    orderQuantity: null,
    workflowStatus: row.workflow_status,
    closeStatus: row.close_status,
    pauseStatus: row.pause_status ?? null,
    laborStatus: row.labor_status,
    laborReviewSubmitted: row.labor_review_submitted,
    needsCadConfirmation: row.payload_needs_cad_confirmation !== 'false',
    needsProductImages: productionPayloadBoolean(row.list_payload, 'needsProductImages') !== false,
  }
  const voided = productionIsVoid(state)
  const complete = productionIsComplete(state)
  const explicitSources = productionPayloadObject(row.list_payload).designSourceSync === true
  const sku = productionListSku({
    sku: row.business_sku || row.sku,
    followerSku: visibleFollowerSku,
    payloadSku: row.payload_sku,
    quoteSku: explicitSources ? null : row.quote_sku,
  })
  const productImages = listProductionImages(row.id, row.product_images, '产品图')
  const statusInput = { createMethod: row.create_method, workflowStatus: row.workflow_status, closeStatus: row.close_status, pauseStatus: row.pause_status ?? null, salespersonUnionId: row.salesperson_union_id, handlerUnionId: row.handler_union_id, remakeResult: row.remake_result, voided, complete, cadResult: row.cad_result, orderType, sampleResult: row.sample_result, needsCadConfirmation: row.payload_needs_cad_confirmation !== 'false', needsProductImages: productionPayloadBoolean(row.list_payload, 'needsProductImages') !== false }
  const listPayload = productionPayloadObject(row.list_payload)
  const supplierMissingDetails = productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, row.handler_union_id)
    ? productionSupplierDetailsMissingFields(row.order_type, listPayload) : []
  return {
    ...productionListExtraValues(row.id, listPayload, canSeeSupplier, canSeeConfirmedLaborFee),
    ...(supplierMissingDetails.length ? { supplierMissingDetails } : {}),
    designSourceSync: productionDesignSyncActive(productionPayloadObject(row.list_payload), row.salesperson_union_id, row.handler_union_id),
    finalConfirmationFromCad: productionPayloadObject(row.list_payload).finalConfirmationFromCad === true,
    ...(access.sameOwnerAccess ? { sameOwnerAccess: access.sameOwnerAccess } : {}),
    id: row.id,
    designSalesperson: row.design_salesperson === true,
    canResubmit: productionCanResubmit({ roles, actionKeys, unionId, salespersonUnionId: row.salesperson_union_id, voided, remakeResult: row.remake_result }),
    rowHeight: productionRowHeight(row.row_height),
    actions: productionListActions(state, { roles, actionKeys, unionId, salespersonUnionId: row.salesperson_union_id }),
    businessId: row.business_id ?? null,
    feishuRecordId: row.feishu_record_id,
    mabangOrder: row.mabang_order,
    sku,
    businessSku: row.business_sku || null,
    followerSku: visibleFollowerSku || null,
    followerSkuHidden: !canSeeFollowerSku && row.follower_sku_present === true,
    skuSource: row.sku_source,
    image: productImages[0]?.url ?? null,
    productImages,
    productionRequirements: explicitSources ? row.business_requirements ?? '' : row.business_requirements || row.requirements || row.quote_description || '',
    businessRequirements: explicitSources ? row.business_requirements ?? '' : row.business_requirements || row.requirements || row.quote_description || '',
    followerRequirements: row.follower_requirements || '',
    createMethod: row.create_method,
    createMethodLabel: productionCreateMethodLabel(row.create_method),
    orderType,
    status: productionListStatus(statusInput),
    outcome: productionListOutcome({ ...statusInput, shipped: row.shipped }),
    laborStatus: row.labor_status,
    cadResult: row.cad_result,
    sampleResult: row.sample_result,
    shipped: row.shipped,
    voided,
    complete,
    closeStatus: row.close_status,
    closeRequestedBy: row.close_requested_by_union_id ? { unionId: row.close_requested_by_union_id, name: row.close_requested_by_name } : null,
    closeRequestedAt: row.close_requested_at,
    closeRequestNote: row.close_request_note,
    closeReviewedBy: row.close_reviewed_by_union_id ? { unionId: row.close_reviewed_by_union_id, name: row.close_reviewed_by_name } : null,
    closeReviewedAt: row.close_reviewed_at,
    closeReviewNote: row.close_review_note,
    pauseStatus: row.pause_status ?? null,
    pauseRequestedBy: row.pause_requested_by_union_id ? { unionId: row.pause_requested_by_union_id, name: row.pause_requested_by_name ?? null } : null,
    pauseRequestedAt: row.pause_requested_at ?? null,
    pauseRequestNote: row.pause_request_note ?? null,
    pauseConfirmedBy: row.pause_confirmed_by_union_id ? { unionId: row.pause_confirmed_by_union_id, name: row.pause_confirmed_by_name ?? null } : null,
    pauseConfirmedAt: row.pause_confirmed_at ?? null,
    pauseConfirmNote: row.pause_confirm_note ?? null,
    underlyingWorkflowStatus: row.workflow_status ?? null,
    contractPreviouslyIssued: row.contract_previously_issued === true,
    contractReturnPending: productionPayloadObject(row.list_payload).contractReturnPending === true,
    handler: row.handler_union_id ? { unionId: row.handler_union_id, name: row.handler_name } : null,
    salesperson: row.salesperson_union_id ? { unionId: row.salesperson_union_id, name: row.salesperson_name } : null,
    quoter: row.quoter_union_id ? { unionId: row.quoter_union_id, name: row.quoter_name } : null,
    purchaser: row.purchaser_union_id ? { unionId: row.purchaser_union_id, name: row.purchaser_name } : null,
    ...(canSeeSupplier ? { supplier: row.supplier || null } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
    pushedAt,
    timeliness: productionTimelinessColumnValues(row.timeliness_events ?? [], pushedAt),
    orderStatus: row.contract_status?.trim() || null,
    hasLinkedQuote: row.has_linked_quote === true,
    supplierDraftLinkConflict: row.supplier_draft_link_conflict === true,
    relatedQuoteAmbiguous: row.related_quote_ambiguous,
    syncStatus: row.sync_status,
    saleCurrency: row.sale_currency || null,
    salePrice: row.sale_price == null ? null : {
      amount: Number(row.sale_price),
      currency: row.sale_currency || 'CNY',
      rmb: Number(row.sale_price_rmb),
      exchangeRate: Number(row.sale_exchange_rate || (row.sale_currency === 'CNY' ? 1 : 0)),
      exchangeRateMonth: row.sale_exchange_rate_month,
    },
  }
}
