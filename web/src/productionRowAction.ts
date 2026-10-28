import { productionCurrentTask } from '../../shared/production-current-task'
import { isProductionWorkflowStatus } from '../../shared/production-order-workflow'
import { normalizeProductionStatus } from '../../shared/production-workspace-views'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export function productionRowActionLabel(record: Pick<ProductionListRecord, 'status' | 'orderType' | 'complete' | 'voided' | 'actions'>) {
  if (record.complete || record.voided || !isProductionWorkflowStatus(normalizeProductionStatus(record.status))) return '查看详情'
  const task = productionCurrentTask({ status: record.status, orderType: record.orderType, canSales: true, canFollow: true })
  return task.primaryAction && record.actions?.includes(task.primaryAction) && task.primaryLabel ? task.primaryLabel : '查看详情'
}
