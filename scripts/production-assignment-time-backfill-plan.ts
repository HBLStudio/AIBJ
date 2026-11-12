type Snapshot = Record<string, unknown>
export type AssignmentTimeBackfillRow = {
  id: string; created_at: string; workflow_status: string | null; deleted_at?: unknown
  create_method?: string; payload?: Snapshot | null
}
export type AssignmentTimeBackfillHistory = { action: string; before_value?: unknown; after_value?: unknown }

const completedStatuses = new Set(['待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像',
  '待确认模具影像', '待提交样品图', '待寄回样品', '待确认样品', '待重新做判断', '已完成'])
const object = (value: unknown): Snapshot => value && typeof value === 'object' && !Array.isArray(value) ? value as Snapshot : {}
const passedStatus = (value: unknown) => {
  const saved = object(value)
  return [saved.workflow_status, saved.status].some(status => typeof status === 'string' && completedStatuses.has(status))
}

/** Explicit one-off historical correction. A selected person is never completion evidence. */
export function planProductionAssignmentTimeBackfill(row: AssignmentTimeBackfillRow, existingTime: unknown, history: AssignmentTimeBackfillHistory[]) {
  if (existingTime != null || row.deleted_at || row.create_method === 'excel' || row.payload?.productionFlow === 'feishu'
    || row.payload?.workflowEntry === 'labor' || Number.isNaN(Date.parse(row.created_at))) return null
  const completed = completedStatuses.has(row.workflow_status ?? '') || history.some(event => event.action.startsWith('production_order.')
    && event.action !== 'production_order.assignment_time_backfill' && (passedStatus(event.before_value) || passedStatus(event.after_value)))
  if (!completed) return null
  return { assignedAt: row.created_at, timeSource: 'creation_time', backfillVersion: 1 }
}
