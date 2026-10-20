import { payloadFieldText } from '../api/src/new-quote-fields.js'

export type RequirementEvidence = {
  labor_id: string
  record_id: string
  approved_at: string
  baseline_at: string
  baseline_save_id: string
  baseline_value: string | null
  current_value: string | null
  category: string
  history_covered_through_approval: boolean
  source_changes_after_approval: { timestamp: number; before: string; after: string }[]
  post_approval_manual_requirement_audits: unknown[]
}

export function recoverableRequirements(rows: RequirementEvidence[]) {
  const result = rows.filter(row => ['approved_source_change', 'approved_link_cleared'].includes(row.category)
    && payloadFieldText(row.baseline_value) !== null)
  const ids = new Set<string>()
  for (const row of result) {
    if (ids.has(row.labor_id)) throw new Error(`duplicate_recovery_record:${row.record_id}`)
    ids.add(row.labor_id)
    if (!row.history_covered_through_approval || row.post_approval_manual_requirement_audits.length) {
      throw new Error(`insufficient_recovery_evidence:${row.record_id}`)
    }
    if (row.category === 'approved_source_change') {
      const events = [...row.source_changes_after_approval].sort((a, b) => a.timestamp - b.timestamp)
      if (!events.length || events[0].timestamp * 1000 <= Date.parse(row.approved_at)
        || payloadFieldText(events[0].before) !== row.baseline_value
        || payloadFieldText(events.at(-1)?.after) !== row.current_value) {
        throw new Error(`source_history_mismatch:${row.record_id}`)
      }
    }
  }
  return result.sort((a, b) => a.labor_id.localeCompare(b.labor_id))
}

export function assertRecoveryCurrent(row: RequirementEvidence, current: {
  recordId: string; status: string; requirement: unknown; approvedAt: string | null;
  baseline: unknown; manualEdits: number; deleted: boolean
}) {
  if (current.deleted || current.recordId !== row.record_id || current.status !== '审核通过'
    || current.approvedAt !== row.approved_at || current.manualEdits > 0
    || payloadFieldText(current.requirement) !== row.current_value
    || payloadFieldText(current.baseline) !== row.baseline_value) {
    throw new Error(`recovery_conflict:${row.record_id}`)
  }
}
