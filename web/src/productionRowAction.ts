import { productionCurrentTask } from '../../shared/production-current-task'
import { isProductionWorkflowStatus } from '../../shared/production-order-workflow'
import { normalizeProductionStatus } from '../../shared/production-workspace-views'
import { productionPayloadBoolean } from '../../shared/production-payload-values'
import type { ProductionListRecord } from './productionWorkspaceTypes'

type ProductionActionRecord = Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions' | 'designSalesperson' | 'canResubmit' | 'closeStatus' | 'pauseStatus' | 'underlyingWorkflowStatus' | 'contractPreviouslyIssued'> & { needsProductImages?: boolean | null; payload?: unknown; contractExportedAt?: string | null }
export type ProductionRowTask = { action: string; label: string }

export const productionReturnLabels = {
  recalculateLabor: '退回给报价员重新核算',
  reviseDetails: '退回给跟单员修改资料',
  reassignFollower: '退回给业务员重新指派跟单',
  reconfirmSupplier: '退回给跟单员重新确认供应商',
}
export const productionWithdrawSupplierMessage = '生产流程将回到「跟单确认供应商」，由本单跟单员重新核对供应商和报价员。关联工费退回跟单，原工费审核记录保留，继续使用原合同。仅适用于本地生产单，且只有一张关联工费单、工费仍由报价员处理、合同从未下发。'

const PRE_SUPPLIER_DIRECT_VOID_STATUSES = new Set(['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU'])

export function isProductionPreSupplierDirectVoid(record: Pick<ProductionActionRecord, 'status' | 'underlyingWorkflowStatus' | 'contractPreviouslyIssued' | 'contractExportedAt'>) {
  if (record.contractPreviouslyIssued === true || Boolean(record.contractExportedAt)) return false
  const effectiveStatus = normalizeProductionStatus(record.underlyingWorkflowStatus || record.status)
  return PRE_SUPPLIER_DIRECT_VOID_STATUSES.has(effectiveStatus)
}

function recordNeedsProductImages(record: { needsProductImages?: boolean | null; payload?: unknown }) {
  return record.needsProductImages !== false && productionPayloadBoolean(record.payload, 'needsProductImages') !== false
}

export function productionRowAction(record: Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions'> & { needsProductImages?: boolean | null; payload?: unknown }) {
  const status = normalizeProductionStatus(record.status)
  if (record.complete || record.voided) return null
  if (!['待确认暂停', '已暂停', '待确认启用'].includes(status) && !isProductionWorkflowStatus(status)) return null
  const task = productionCurrentTask({ status: record.status, orderType: record.orderType, needsProductImages: recordNeedsProductImages(record), canSales: true, canFollow: true })
  return task.primaryAction && record.actions?.includes(task.primaryAction) && task.primaryLabel ? { action: task.primaryAction, label: task.primaryLabel } : null
}

export function productionRowActionLabel(task: ProductionRowTask) {
  switch (task.action) {
    case 'resubmit': return '重新提交已作废生产单（生成新单）'
    case 'confirm_order': return '指派跟单'
    case 'return_to_step': return productionReturnLabels.reassignFollower
    case 'submit_cad': return '提交CAD图'
    case 'confirm_cad': return '确认CAD图'
    case 'confirm_supplier': return '确认供应商'
    case 'submit_mold_photos': return '提交版种影像'
    case 'confirm_mold': return '确认版种影像'
    case 'submit_sample_photos': return task.label === '跟单直接入库' ? '直接入库发货（免产品影像）' : '提交产品影像'
    case 'confirm_sample': return task.label === '业务确认大货' ? '办理大货确认' : '办理样品确认'
    case 'confirm_remake': return '确认返工或退货'
    case 'confirm_pause': return '确认暂停生产'
    case 'confirm_resume': return '确认启用生产'
    case 'request_resume': return '申请启用生产'
    case 'confirm_void': return '确认作废生产单'
    case 'void': return task.label === '直接作废' ? '直接作废生产单' : '作废生产单'
    case 'request_pause': return '申请暂停生产'
    default: return task.label.replace(/^(业务|跟单)/, '')
  }
}

export function productionRowActions(record: ProductionActionRecord): { submit: ProductionRowTask | null; return: ProductionRowTask | null; withdraw: ProductionRowTask | null; pause: ProductionRowTask | null; void: ProductionRowTask | null; close: ProductionRowTask | null } {
  const close = record.actions?.includes('request_close') ? { action: 'request_close', label: '申请结单' } : null
  const empty = { submit: null, return: null, withdraw: null, pause: null, void: null, close }
  const status = normalizeProductionStatus(record.status)
  if (record.canResubmit && record.voided) return { submit: null, return: null, withdraw: null, pause: null, void: { action: 'resubmit', label: '再次提交' }, close: null }
  if (record.closeStatus === '待审核') return { ...empty, submit: null }
  if (record.voided) return { ...empty, close: null }
  if (record.complete) return empty
  if (status === '待确认暂停') {
    return { submit: record.actions?.includes('confirm_pause') ? { action: 'confirm_pause', label: '确认暂停生产' } : null, return: null, withdraw: null, pause: null, void: null, close: null }
  }
  if (status === '待确认启用') {
    return { submit: record.actions?.includes('confirm_resume') ? { action: 'confirm_resume', label: '确认启用生产' } : null, return: null, withdraw: null, pause: null, void: null, close: null }
  }
  if (status === '已暂停') {
    const directVoid = isProductionPreSupplierDirectVoid(record)
    return {
      submit: null,
      return: null,
      withdraw: null,
      pause: record.actions?.includes('request_resume') ? { action: 'request_resume', label: '启用生产' } : null,
      void: record.actions?.includes('void') ? { action: 'void', label: directVoid ? '直接作废' : '作废生产单' } : null,
      close: null,
    }
  }
  if (!isProductionWorkflowStatus(status) || ['已完成', '已作废', '已结单'].includes(status)) return empty
  if (status === '待确认作废') return { submit: null, return: null, withdraw: null, pause: null, void: record.actions?.includes('confirm_void') ? { action: 'confirm_void', label: '确认作废' } : null, close }
  const current = productionRowAction(record)
  const withdrawal = status === '工费确认中' && record.actions?.includes('withdraw_submission')
  const directVoid = isProductionPreSupplierDirectVoid(record)
  return {
    submit: current,
    return: status === '待提交CAD' && record.actions?.includes('return_to_step') ? { action: 'return_to_step', label: productionReturnLabels.reassignFollower } : null,
    withdraw: withdrawal ? { action: 'withdraw_submission', label: productionReturnLabels.reconfirmSupplier } : null,
    pause: record.actions?.includes('request_pause') ? { action: 'request_pause', label: '暂停生产' } : null,
    void: record.actions?.includes('void') ? { action: 'void', label: directVoid ? '直接作废' : '作废生产单' } : null,
    close,
  }
}

export function productionListActionAllowed(record: ProductionActionRecord, action: string) {
  return Boolean(findProductionRowTask(record, action))
}

export function findProductionRowTask(record: ProductionActionRecord, action: string) {
  const task = Object.values(productionRowActions(record)).find(task => task?.action === action) ?? null
  return task ? { ...task, label: productionRowActionLabel(task) } : null
}
