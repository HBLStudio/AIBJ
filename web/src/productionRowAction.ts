import { productionCurrentTask } from '../../shared/production-current-task'
import { isProductionWorkflowStatus } from '../../shared/production-order-workflow'
import { normalizeProductionStatus } from '../../shared/production-workspace-views'
import type { ProductionListRecord } from './productionWorkspaceTypes'

type ProductionActionRecord = Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions' | 'designSalesperson' | 'canResubmit'>
export type ProductionRowTask = { action: string; label: string }

export function productionRowAction(record: Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions'>) {
  if (record.complete || record.voided || !isProductionWorkflowStatus(normalizeProductionStatus(record.status))) return null
  const task = productionCurrentTask({ status: record.status, orderType: record.orderType, canSales: true, canFollow: true })
  return task.primaryAction && record.actions?.includes(task.primaryAction) && task.primaryLabel ? { action: task.primaryAction, label: task.primaryLabel } : null
}

export function productionRowActionLabel(record: Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions'>) {
  return productionRowAction(record)?.label ?? '查看详情'
}

export function productionRowActions(record: ProductionActionRecord): { submit: ProductionRowTask | null; return: ProductionRowTask | null; withdraw: ProductionRowTask | null; void: ProductionRowTask | null; close: ProductionRowTask | null } {
  const closeAction = record.actions?.includes('approve_close') ? 'approve_close'
    : record.actions?.includes('reject_close') ? 'reject_close'
      : record.actions?.includes('request_close') ? 'request_close' : null
  const close = closeAction ? { action: closeAction, label: closeAction === 'request_close' ? '申请结单' : '结单审核' } : null
  const empty = { submit: null, return: null, withdraw: null, void: null, close }
  const status = normalizeProductionStatus(record.status)
  if (record.canResubmit && record.voided) return { submit: null, return: null, withdraw: null, void: { action: 'resubmit', label: '再次提交' }, close: null }
  if (record.actions?.includes('approve_close') || record.actions?.includes('reject_close')) return { ...empty, submit: null }
  if (record.voided) return { ...empty, close: null }
  if (record.complete) return empty
  if (!isProductionWorkflowStatus(status) || ['已完成', '已作废', '已结单'].includes(status)) return empty
  if (status === '待确认作废') return { submit: null, return: null, withdraw: null, void: record.actions?.includes('confirm_void') ? { action: 'confirm_void', label: '同意作废' } : null, close }
  const current = productionRowAction(record)
  const withdrawal = status === '工费确认中' && record.actions?.includes('withdraw_submission')
  return {
    submit: current,
    return: status === '待提交CAD' && record.actions?.includes('return_to_step') ? { action: 'return_to_step', label: '退回重新指派跟单' } : null,
    withdraw: withdrawal ? { action: 'withdraw_submission', label: '撤回提交' } : null,
    void: record.actions?.includes('void') ? { action: 'void', label: record.designSalesperson || status === '待指派跟单员' ? '直接作废' : '申请作废' } : null,
    close,
  }
}

export function productionListActionAllowed(record: ProductionActionRecord, action: string) {
  const tasks = productionRowActions(record)
  return tasks.submit?.action === action || tasks.return?.action === action || tasks.withdraw?.action === action || tasks.void?.action === action
    || tasks.close?.action === action
    || ((action === 'approve_close' || action === 'reject_close') && record.actions?.includes(action) === true)
}
