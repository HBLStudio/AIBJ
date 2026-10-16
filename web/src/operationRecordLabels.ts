const operationStatusLabels: Record<string, string> = {
  business_confirmation: '业务确认',
  quote_review: '报价审核',
  approved: '审核通过',
  returned: '退回业务',
}

export function operationRecordStatusLabel(status: string | null | undefined) {
  if (!status) return null
  return operationStatusLabels[status] ?? status
}

export function operationRecordStatusChange(before: string | null | undefined, after: string | null | undefined) {
  const beforeStatus = operationRecordStatusLabel(before)
  const afterStatus = operationRecordStatusLabel(after)
  if (!beforeStatus || !afterStatus || beforeStatus === afterStatus) return null
  return { beforeStatus, afterStatus }
}
