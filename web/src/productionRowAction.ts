import { productionCurrentTask } from '../../shared/production-current-task'
import { isProductionWorkflowStatus } from '../../shared/production-order-workflow'
import { normalizeProductionStatus } from '../../shared/production-workspace-views'
import { productionPayloadBoolean } from '../../shared/production-payload-values'
import type { ProductionListRecord } from './productionWorkspaceTypes'

type ProductionActionRecord = Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions' | 'designSalesperson' | 'canResubmit' | 'closeStatus' | 'pauseStatus' | 'underlyingWorkflowStatus' | 'contractPreviouslyIssued'> & { needsProductImages?: boolean | null; payload?: unknown; contractExportedAt?: string | null }
export type ProductionRowTask = { action: string; label: string }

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

export function productionRowActionLabel(record: Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions'> & { needsProductImages?: boolean | null; payload?: unknown }) {
  return productionRowAction(record)?.label ?? '查看详情'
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
    return: status === '待提交CAD' && record.actions?.includes('return_to_step') ? { action: 'return_to_step', label: '退回重新指派跟单' } : null,
    withdraw: withdrawal ? { action: 'withdraw_submission', label: '撤回提交' } : null,
    pause: record.actions?.includes('request_pause') ? { action: 'request_pause', label: '暂停生产' } : null,
    void: record.actions?.includes('void') ? { action: 'void', label: directVoid ? '直接作废' : '作废生产单' } : null,
    close,
  }
}

export function productionListActionAllowed(record: ProductionActionRecord, action: string) {
  const tasks = productionRowActions(record)
  return tasks.submit?.action === action || tasks.return?.action === action || tasks.withdraw?.action === action || tasks.pause?.action === action || tasks.void?.action === action
    || tasks.close?.action === action
}
