import { isProductionPreSupplierDirectVoid, productionRowActions } from './productionRowAction'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function productionBatchVoidPlan(detail: ProductionDetail) {
  const task = productionRowActions(detail).void
  if (!task || task.action === 'resubmit') throw new Error('当前生产单不能作废：已结束、已作废，或没有当前环节的作废权限。')
  if (task.action === 'confirm_void') throw new Error('待确认作废的生产单须由跟单员逐单上传供应商确认截图后提交，不支持批量无截图确认。')
  const isUnassigned = (detail.underlyingWorkflowStatus || detail.status) === '待指派跟单员'
  const direct = isProductionPreSupplierDirectVoid(detail)
  const mode = direct ? 'direct' : 'request'
  return { detail, task, mode, requiresReason: !direct || !isUnassigned }
}

export type ProductionBatchVoidPlan = ReturnType<typeof productionBatchVoidPlan>
export type ProductionBatchVoidItem = { id: string; businessId?: string | null; sku?: string | null; plan?: ProductionBatchVoidPlan; state: 'pending' | 'success' | 'failed'; error?: string }

export function productionBatchVoidInput(plan: ProductionBatchVoidPlan, reason: string) {
  if (plan.requiresReason && !reason.trim()) throw new Error('请填写作废原因。')
  if (reason.trim().length > 4000) throw new Error('作废原因不能超过4000字。')
  return { action: plan.task.action, expectedVoidMode: plan.mode, ...(plan.requiresReason ? { reason: reason.trim() } : {}) }
}

export function assertProductionBatchVoidLatest(plan: ProductionBatchVoidPlan, latest: ProductionDetail) {
  const next = productionBatchVoidPlan(latest)
  const identity = (value: ProductionBatchVoidPlan) => JSON.stringify([value.detail.id, value.detail.status, value.mode, value.detail.salesperson?.unionId, value.detail.handler?.unionId])
  if (identity(plan) !== identity(next)) throw new Error('当前环节或负责人已变化，本次未办理。请重新核对清单。')
}
