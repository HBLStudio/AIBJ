export const CONTRACT_APPROVAL_HISTORY_ACTIONS = ['labor.approve', 'labor.withdraw_approval'] as const

// Shared by the history dialog and category filter so their amount-change
// definitions stay aligned, including missing values and explicit zeroes.
export function contractFinalAmountChangedSql(alias: string) {
  return `(
    COALESCE(${alias}.before_value #>> '{confirmation,最终价格}', '') IS DISTINCT FROM COALESCE(${alias}.after_value #>> '{confirmation,最终价格}', '')
    OR COALESCE(${alias}.before_value #>> '{confirmation,最终版费}', '') IS DISTINCT FROM COALESCE(${alias}.after_value #>> '{confirmation,最终版费}', '')
    OR COALESCE(${alias}.before_value #>> '{confirmation,样品费}', '') IS DISTINCT FROM COALESCE(${alias}.after_value #>> '{confirmation,样品费}', '')
  )`
}

export type ContractApprovalHistoryRow = {
  id: string
  action: string
  actor_name: string | null
  actor_union_id: string | null
  before_status: string | null
  after_status: string | null
  created_at: string
}

export type ContractExportHistoryRow = {
  id: string
  actor_name: string | null
  actor_union_id: string | null
  exported_at: string
  file_name: string
  previous_status: string | null
  next_status: string | null
  downloadable: boolean
}

export type ContractChangeHistoryRow = {
  id: string
  actor_name: string | null
  actor_union_id: string | null
  action: string
  before_final_price: string | null
  before_final_plate_fee: string | null
  before_sample_fee?: string | null
  after_final_price: string | null
  after_final_plate_fee: string | null
  after_sample_fee?: string | null
  changed_at: string
}

export function mapContractHistory(
  approvals: ContractApprovalHistoryRow[],
  exports: ContractExportHistoryRow[],
  changes: ContractChangeHistoryRow[],
) {
  return {
    approvals: approvals
      .filter((row) => (CONTRACT_APPROVAL_HISTORY_ACTIONS as readonly string[]).includes(row.action))
      .map((row) => ({
        id: row.id,
        label: row.action === 'labor.approve' ? '老板审核通过' : '撤回审核通过',
        actorName: row.actor_name,
        actorUnionId: row.actor_union_id,
        beforeStatus: row.before_status,
        afterStatus: row.after_status,
        time: row.created_at,
      })),
    exports: exports.map((row) => ({
      id: row.id,
      exporterName: row.actor_name,
      exporterUnionId: row.actor_union_id,
      exportedAt: row.exported_at,
      fileName: row.file_name,
      previousStatus: row.previous_status,
      nextStatus: row.next_status,
      downloadable: row.downloadable,
    })),
    changes: changes.map((row) => ({
      id: row.id,
      changerName: row.actor_name,
      changerUnionId: row.actor_union_id,
      action: row.action,
      beforeFinalPrice: row.before_final_price,
      beforeFinalPlateFee: row.before_final_plate_fee,
      ...(row.before_sample_fee !== undefined ? { beforeSampleFee: row.before_sample_fee } : {}),
      afterFinalPrice: row.after_final_price,
      afterFinalPlateFee: row.after_final_plate_fee,
      ...(row.after_sample_fee !== undefined ? { afterSampleFee: row.after_sample_fee } : {}),
      changedAt: row.changed_at,
    })),
  }
}
