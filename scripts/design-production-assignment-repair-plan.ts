export type DesignAssignmentRow = {
  id: string; created_by: string | null; salesperson_union_id: string | null; handler_union_id: string | null
  create_method: string | null; workflow_status: string | null; feishu_record_id: string | null
  deleted_at: unknown; void_status: string | null; payload: Record<string, unknown>
}
type Evidence = {
  activeDesigner: boolean; localEnabled: boolean; salespersonUserId: string
  relatedCount: number; history: Array<{ action: string }>
}

/** Fixed-scope maintenance only; never applied implicitly by list reads or deploys. */
export function planDesignProductionAssignment(row: DesignAssignmentRow, evidence: Evidence) {
  if (!evidence.activeDesigner || !evidence.localEnabled || !row.salesperson_union_id
    || row.salesperson_union_id.startsWith('ou_') || row.created_by !== evidence.salespersonUserId
    || row.deleted_at || row.void_status || row.create_method !== 'quote_system'
    || row.feishu_record_id || row.payload.productionFlow !== 'local'
    || row.workflow_status !== '待指派跟单员' || evidence.relatedCount !== 0) return null
  if (row.handler_union_id || row.payload.handlerId) return null
  // A previous real assignment, return, or downstream operation needs individual review.
  if (!evidence.history.some(item => item.action === 'production_order.create')
    || evidence.history.some(item => !['production_order.create', 'production_order.save_assignment_draft', 'production_order.fields.save'].includes(item.action))) return null
  return {
    handler_union_id: row.salesperson_union_id,
    workflow_status: '待确认供应商',
    payload: { ...structuredClone(row.payload), handlerId: row.salesperson_union_id },
  }
}
