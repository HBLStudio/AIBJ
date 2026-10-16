export const CONTRACT_EXPORTABLE_STATUSES = new Set(['未下发', '已下发', '已变更'])
export const CONTRACT_ISSUE_STATUSES = new Set(['未下发', '已变更'])

export function contractExportDenial(laborStatus: string | null | undefined, contractStatus: string | null | undefined) {
  const status = contractStatus?.trim() || '未下发'
  if (status === '已撤回') return 'contract_approval_withdrawn'
  if (laborStatus !== '审核通过') return 'contract_not_approved'
  if (!CONTRACT_EXPORTABLE_STATUSES.has(status)) return 'contract_export_record_forbidden'
  return null
}
