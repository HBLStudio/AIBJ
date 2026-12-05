const beforeLaborSubmission = new Set(['待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU'])

export const FOLLOWER_CONTRACT_DETAIL_FIELDS = [
  'mabangOrder',
  'followerSku',
  'followerRequirements',
  'salePrice',
  'saleCurrency',
  'customerVersionFee',
  'material',
  'style',
  'gramWeight',
  'castingWeight',
  'remark',
] as const

export const FOLLOWER_CONTRACT_ASSIGNMENT_FIELDS = [
  'orderQuantity',
  'orderType',
] as const

export const FOLLOWER_CONTRACT_ATTACHMENT_SLOTS = [
  'productImages',
  'cadImages',
  'finalConfirmationImages',
] as const

const followerContractDetailFieldSet = new Set<string>(FOLLOWER_CONTRACT_DETAIL_FIELDS)
const followerContractAssignmentFieldSet = new Set<string>(FOLLOWER_CONTRACT_ASSIGNMENT_FIELDS)
const followerContractAttachmentSlotSet = new Set<string>(FOLLOWER_CONTRACT_ATTACHMENT_SLOTS)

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

export function productionFollowerContractEditAllowed(input: {
  followerPolicy: boolean
  isSuperAdmin: boolean
  isAssignedFollower: boolean
  workspaceEditor?: boolean
  voided: boolean
  complete: boolean
}) {
  if (!input.followerPolicy) return false
  if (input.workspaceEditor) return true
  return (input.isSuperAdmin || input.isAssignedFollower) && !input.voided && !input.complete
}

export function productionFollowerCanEditDetailField(field: string) {
  return followerContractDetailFieldSet.has(field)
}

export function productionFollowerCanEditAssignmentField(field: string) {
  return followerContractAssignmentFieldSet.has(field)
}

export function productionFollowerCanEditAttachmentSlot(slot: string) {
  return followerContractAttachmentSlotSet.has(slot)
}

export function productionMabangNumberEditable(input: {
  salesPolicy: boolean
  isSuperAdmin: boolean
  isSalesOwner: boolean
  followerContractEdit?: boolean
}) {
  return (input.salesPolicy && (input.isSuperAdmin || input.isSalesOwner)) || Boolean(input.followerContractEdit)
}

export function productionFollowerFieldsEditableBeforeLabor(status: string | null | undefined) {
  return typeof status === 'string' && beforeLaborSubmission.has(status)
}
