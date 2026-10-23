import { effectiveContractStatusSql } from './labor-workspace-access.js'
import { contractFinalAmountChangedSql } from './contract-history.js'

export const contractUnassignedPurchaserSql = "NULLIF(BTRIM(pq.purchaser_union_id), '') IS NULL"

// Keep historical membership after reissue or withdrawal; never infer it from
// labor type or an ordinary export alone. All lookups use the visible row's IDs.
export const contractChangedSql = `(${effectiveContractStatusSql} = '已变更'
  OR EXISTS (
    SELECT 1 FROM labor_save_records change_save
     WHERE change_save.labor_fee_confirmation_id = l.id
       AND ${contractFinalAmountChangedSql('change_save')}
  )
  OR EXISTS (
    SELECT 1 FROM contract_export_items change_export
     WHERE change_export.contract_id = c.id
       AND change_export.previous_status = '已变更'
  )
  OR EXISTS (
    SELECT 1 FROM audit_logs change_audit
     WHERE change_audit.entity_type = 'labor_fee_confirmation'
       AND change_audit.entity_id = l.id
       AND (change_audit.before_value->>'contractStatus' = '已变更'
         OR change_audit.after_value->>'contractStatus' = '已变更')
  )
)`
