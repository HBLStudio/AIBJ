const beforeLaborSubmission = new Set(['待提交CAD', '待确认CAD', '待确认供应商'])

export function productionFollowerFieldsEditableBeforeLabor(status: string | null | undefined) {
  return typeof status === 'string' && beforeLaborSubmission.has(status)
}
