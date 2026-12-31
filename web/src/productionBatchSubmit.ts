import { assignmentWorkflowValues } from './productionAssignmentValues'
import { assertProductionListAction, productionFollowerValue, validateProductionListAction, type ProductionListActionInput } from './productionListAction'
import { findProductionRowTask, productionRowActions } from './productionRowAction'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export type ProductionBatchSubmitMode = 'submit' | 'resubmit'

export function productionBatchSubmitLabel(mode: ProductionBatchSubmitMode, singleRecord: boolean) {
  if (mode === 'resubmit') return singleRecord ? '重新提交本单（生成新单）' : '重新提交已作废生产单（生成新单）'
  return singleRecord ? '按当前环节提交本单' : '按当前环节提交生产单'
}

export function productionBatchSubmitPlan(detail: ProductionDetail, mode: ProductionBatchSubmitMode = 'submit') {
  const task = mode === 'resubmit' ? findProductionRowTask(detail, 'resubmit') : productionRowActions(detail).submit
  if (!task) throw new Error(mode === 'resubmit' ? '当前没有可执行的再次提交操作，或你没有本单办理权限。' : '当前环节没有可执行的提交操作，或你没有本单办理权限。')
  const payload = detail.payload && typeof detail.payload === 'object' ? detail.payload as Record<string, unknown> : {}
  const needsProductImages = detail.needsProductImages !== false && productionPayloadBoolean(payload, 'needsProductImages') !== false
  if (task.action === 'submit_mold_photos' || (task.action === 'submit_sample_photos' && needsProductImages)) {
    throw new Error('产品影像和版种影像须使用手机逐单提交。')
  }
  const input: ProductionListActionInput = { action: task.action }
  if (task.action === 'confirm_order') {
    const quantity = productionPayloadText(payload, 'orderQuantity') || detail.orderQuantity
    Object.assign(input, { orderType: detail.orderType, handlerId: detail.handler?.unionId,
      orderQuantity: quantity === null || quantity === undefined || String(quantity).trim() === '' ? undefined : Number(quantity),
      ...(detail.urgency ? { urgency: detail.urgency } : {}), ...assignmentWorkflowValues(payload) })
  }
  if (task.action === 'confirm_supplier') Object.assign(input, {
    supplier: detail.supplier || productionPayloadText(payload, 'supplier'),
    quoterUnionId: detail.quoter?.unionId || productionPayloadText(payload, 'quoterUnionId'),
    needLaborConfirmation: productionNeedsLaborConfirmation(payload),
  })
  const options = task.action === 'confirm_cad' ? ['可生产', '重画']
    : task.action === 'confirm_sample' ? detail.orderType === '大货' ? needsProductImages ? ['入库发货', '退回重交影像'] : ['入库发货'] : ['入库发货', '确认做大货', '重新做']
    : task.action === 'confirm_remake' ? ['可以重新提供样品', '确认退货'] : []
  const follower = { followerSku: productionFollowerValue(detail, 'followerSku'), followerRequirements: productionFollowerValue(detail, 'followerRequirements') }
  return { detail, mode, task, input, options, follower }
}

export type ProductionBatchSubmitPlan = ReturnType<typeof productionBatchSubmitPlan>
export type ProductionBatchSubmitItem = { id: string; resubmissionKey: string; resubmissionPending?: boolean; businessId?: string | null; sku?: string | null; plan?: ProductionBatchSubmitPlan; error?: string; result: string; reason: string; quantity: string; needsMold?: boolean | null; needsProductImages?: boolean | null; state: 'pending' | 'success' | 'failed' }

export function productionBatchSubmitInput(plan: ProductionBatchSubmitPlan, result = '', reason = '', quantity = '', needsMold: boolean | null = null, needsProductImages: boolean | null = null) {
  const input = { ...plan.input }
  if (plan.options.length) {
    const key = plan.task.action === 'confirm_cad' ? 'cadResult' : plan.task.action === 'confirm_remake' ? 'remakeResult' : 'sampleResult'
    input[key] = result
    if (result === '重画' || result === '确认退货' || result === '退回重交影像') input.reason = reason.trim()
    if (result === '确认做大货') {
      input.orderQuantity = quantity.trim() ? Number(quantity) : undefined
      input.needsMold = needsMold
      input.needsProductImages = needsProductImages
    }
  }
  return input
}

export function validateProductionBatchSubmit(plan: ProductionBatchSubmitPlan, input: ProductionListActionInput) {
  return validateProductionListAction(plan.detail, input, plan.follower, [], false)
}

export function assertProductionBatchSubmitLatest(plan: ProductionBatchSubmitPlan, latest: ProductionDetail) {
  assertProductionListAction(latest, plan.task.action, plan.detail.status)
  const next = productionBatchSubmitPlan(latest, plan.mode)
  const fingerprint = (value: ProductionBatchSubmitPlan) => JSON.stringify([value.input, value.follower,
    value.detail.cadImages, value.detail.finalConfirmationImages, value.detail.sampleImages, value.detail.moldImages,
    value.detail.handler, value.detail.salesperson, value.detail.designSourceSync,
    ...(value.task.action === 'resubmit' ? [value.detail.payload, value.detail.sku, value.detail.orderType,
      value.detail.orderQuantity, value.detail.designSalesperson, value.detail.updatedAt,
      value.detail.productImages, value.detail.customerLogos, value.detail.dxfFiles, value.detail.packagingImages] : [])])
  if (fingerprint(plan) !== fingerprint(next)) throw new Error('生产资料已变化，本次未提交。请关闭并重新打开批量提交，核对最新资料。')
}
