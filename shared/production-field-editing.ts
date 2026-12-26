const beforeLaborSubmission = new Set(['待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU'])

export function productionActorOwnsBothFields(salespersonUnionId: string | null | undefined, handlerUnionId: string | null | undefined, actorUnionId: string | null | undefined) {
  return Boolean(actorUnionId && salespersonUnionId === actorUnionId && handlerUnionId === actorUnionId)
}

export function productionSameOwnerSupplierStep(workflowStatus: string | null | undefined, salespersonUnionId: string | null | undefined, handlerUnionId: string | null | undefined) {
  return productionActorOwnsBothFields(salespersonUnionId, handlerUnionId, salespersonUnionId)
    && ['', '待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商'].includes(workflowStatus?.trim() ?? '')
}

export function productionSameOwnerSupplierStepSql(alias = 'po') {
  return `(NULLIF(${alias}.salesperson_union_id, '') = COALESCE(NULLIF(${alias}.handler_union_id, ''), NULLIF(${alias}.payload->>'handlerId', ''))
    AND COALESCE(NULLIF(BTRIM(${alias}.workflow_status), ''), '待指派跟单员') IN ('待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商'))`
}

export function productionMabangNumberEditable(input: { salesPolicy: boolean; isSuperAdmin: boolean; isSalesOwner: boolean }) {
  return input.salesPolicy && (input.isSuperAdmin || input.isSalesOwner)
}

export function productionFollowerFieldsEditableBeforeLabor(status: string | null | undefined) {
  return typeof status === 'string' && beforeLaborSubmission.has(status)
}

export function productionReturnedSupplierDraftEditable(input: {
  workflowStatus?: string | null
  laborStatus?: string | null
  contractStatus?: string | null
  contractReturnPending?: boolean
  contractPreviouslyIssued?: boolean
}) {
  if (input.workflowStatus !== '待确认供应商' || input.laborStatus !== '退回跟单') return false
  return input.contractReturnPending
    ? input.contractStatus === '已撤回'
    : input.contractStatus === '未下发' && !input.contractPreviouslyIssued
}
