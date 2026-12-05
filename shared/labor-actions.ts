export const LABOR_WORKSPACE_ACTIONS = ['save', 'withdraw_review', 'withdraw_approval', 'submit_review', 'urgent', 'approve', 'return', 'return_to_follower', 'update_labor', 'increase_labor'] as const
export const LABOR_BATCH_ACTIONS = ['submit_review', 'urgent', 'withdraw_review', 'withdraw_approval', 'approve', 'return', 'return_to_follower'] as const
export const LABOR_URGENT_COOLDOWN_MS = 60 * 60 * 1000

export type LaborWorkspaceAction = (typeof LABOR_WORKSPACE_ACTIONS)[number]
export type LaborBatchAction = (typeof LABOR_BATCH_ACTIONS)[number]

export type LaborTransition = {
  laborStatus: string
  laborType?: string
  contractStatus?: string
  clearExportedAt?: boolean
}

type LaborFinalAmounts = {
  finalPrice: string | number | null | undefined
  finalPlateFee: string | number | null | undefined
}

function sameLaborAmount(left: LaborFinalAmounts[keyof LaborFinalAmounts], right: LaborFinalAmounts[keyof LaborFinalAmounts]) {
  const leftValue = left == null || String(left).trim() === '' ? null : Number(left)
  const rightValue = right == null || String(right).trim() === '' ? null : Number(right)
  return leftValue === rightValue || (Number.isNaN(leftValue) && Number.isNaN(rightValue) && String(left) === String(right))
}

export function contractStatusAfterFinalAmountChange(
  contractStatus: string | null | undefined,
  before: LaborFinalAmounts,
  after: LaborFinalAmounts,
) {
  if (contractStatus?.trim() !== '已下发') return contractStatus
  return sameLaborAmount(before.finalPrice, after.finalPrice) && sameLaborAmount(before.finalPlateFee, after.finalPlateFee)
    ? contractStatus
    : '已变更'
}

const quoterEditStatuses = new Set(['报价处理', '退回报价'])

function roleSet(roles: Iterable<string>) {
  return roles instanceof Set ? roles as Set<string> : new Set(roles)
}

export function isLaborQuoterRole(code: string) {
  return code === 'quoter' || code === 'design_dev'
}

export function hasLaborQuoterRole(roles: Iterable<string>) {
  const assigned = roleSet(roles)
  return assigned.has('quoter') || assigned.has('design_dev')
}

export function hasLaborQuoterPowers(roles: Iterable<string>) {
  return roleSet(roles).has('super_admin') || hasLaborQuoterRole(roles)
}

export const LABOR_BOSS_ALWAYS_EDITABLE_FIELDS = ['最终价格', '最终版费'] as const
const bossAlwaysEditableFieldSet = new Set<string>(LABOR_BOSS_ALWAYS_EDITABLE_FIELDS)
const bossVisibleStatuses = new Set(['老板审核', '审核通过', '退回报价', '退回跟单'])

export function canBatchUpdateLaborFinalResults(roles: Iterable<string>, status?: string | null) {
  const assigned = roleSet(roles)
  if (assigned.has('workspace_editor')) return true
  if (assigned.has('super_admin')) return status == null || status === '报价处理' || bossVisibleStatuses.has(status)
  if (status == null) return assigned.has('boss') || assigned.has('quoter')
  return (assigned.has('boss') && bossVisibleStatuses.has(status)) || (assigned.has('quoter') && status === '报价处理')
}

export type ExcelProductionOrderOrigin = 'design_dev' | 'quoter'

export function excelProductionOrderOriginsForRoles(roles: Iterable<string>): ExcelProductionOrderOrigin[] {
  const assigned = roleSet(roles)
  const origins: ExcelProductionOrderOrigin[] = []
  if (assigned.has('super_admin') || assigned.has('design_dev')) origins.push('design_dev')
  return origins
}

export function canCreateExcelProductionOrders(roles: Iterable<string>) {
  return excelProductionOrderOriginsForRoles(roles).length > 0
}

export function laborCanMarkQuoterNotes(roles: Iterable<string>) {
  const assigned = roleSet(roles)
  return hasLaborQuoterRole(assigned) && !assigned.has('super_admin')
}

export function laborCanLinkRelatedQuote(
  roles: Iterable<string>,
  status: string | null | undefined,
  options?: { actorUnionId?: string | null; assignedQuoterUnionId?: string | null },
) {
  return hasLaborQuoterPowers(roles) && laborWithinJobScope(roles, status, options) && quoterEditStatuses.has(status ?? '')
}

export function laborEditAllowed(
  roles: Iterable<string>,
  status: string | null | undefined,
  options?: { actorUnionId?: string | null; assignedQuoterUnionId?: string | null; legacyLaborId?: string | null },
) {
  if (roleSet(roles).has('workspace_editor')) return true
  if (!laborWithinJobScope(roles, status, options)) return false
  if (laborActionAllowed(roles, 'save', status ?? null, options)) return true
  return Boolean(options?.legacyLaborId && hasLaborQuoterPowers(roles))
}

export function laborReasonRequired(action: string) {
  return action === 'return' || action === 'return_to_follower'
}

export function laborRequirementsEditAllowed(
  roles: Iterable<string>,
  status: string | null | undefined,
  options?: Parameters<typeof laborEditAllowed>[2],
) {
  if (roleSet(roles).has('workspace_editor')) return true
  // Approved requirements are frozen for ordinary jobs, including legacy imports.
  if (status === '审核通过') return false
  if (!laborWithinJobScope(roles, status, options)) return false
  return hasLaborQuoterPowers(roles) && laborEditAllowed(roles, status, options)
}

// Expanded reading must not substitute for the old job's record visibility.
// Callers with a real record pass the actor and current assignment, including after locking.
export function laborWithinJobScope(
  roles: Iterable<string>,
  status: string | null | undefined,
  options?: { actorUnionId?: string | null; assignedQuoterUnionId?: string | null },
) {
  const assigned = roleSet(roles)
  if (assigned.has('super_admin')) return true
  const quoter = hasLaborQuoterRole(assigned)
  const boss = assigned.has('boss')
  if (quoter && !boss && options && 'actorUnionId' in options) {
    return Boolean(options.actorUnionId && options.actorUnionId === options.assignedQuoterUnionId)
  }
  if (boss && !quoter) return status !== '报价处理'
  return quoter || boss
}

export function laborDetailRowsEditAllowed(
  roles: Iterable<string>,
  status: string | null | undefined,
  options?: Parameters<typeof laborEditAllowed>[2],
) {
  const assigned = roleSet(roles)
  if (laborEditAllowed(assigned, status, options)) return true
  if (!hasLaborQuoterPowers(assigned)) return false
  if (assigned.has('super_admin')) return true
  if (options && 'actorUnionId' in options) {
    return Boolean(options.actorUnionId && options.actorUnionId === options.assignedQuoterUnionId)
  }
  return true
}

export function laborFinalAmountsEditAllowed(
  roles: Iterable<string>,
  status: string | null | undefined,
  options?: Parameters<typeof laborEditAllowed>[2],
) {
  const assigned = roleSet(roles)
  if (laborEditAllowed(assigned, status, options)) return true
  if (!laborWithinJobScope(assigned, status, options)) return false
  if (assigned.has('super_admin')) return true
  return assigned.has('boss') && bossVisibleStatuses.has(status ?? '')
}

export function laborFieldsSaveAllowed(
  roles: Iterable<string>,
  status: string | null | undefined,
  fields: readonly string[],
  options?: Parameters<typeof laborEditAllowed>[2],
) {
  const assigned = roleSet(roles)
  const normalAllowed = laborEditAllowed(assigned, status, options)
  return fields.every((key) => {
    if (key === '生产要求') return laborRequirementsEditAllowed(assigned, status, options)
    if (bossAlwaysEditableFieldSet.has(key)) return laborFinalAmountsEditAllowed(assigned, status, options)
    return normalAllowed
  })
}

export function laborActionExpectedStatuses(action: string) {
  if (action === 'submit_review' || action === 'return_to_follower') return ['报价处理', '退回报价']
  if (action === 'withdraw_review' || action === 'approve' || action === 'return' || action === 'urgent') return ['老板审核']
  if (action === 'withdraw_approval' || action === 'update_labor' || action === 'increase_labor') return ['审核通过']
  return []
}

export function laborUrgentTooSoon(urgentAt: Date | string | null | undefined, now = Date.now()) {
  if (!urgentAt) return false
  const at = new Date(urgentAt).getTime()
  return Number.isFinite(at) && now - at < LABOR_URGENT_COOLDOWN_MS
}

export function laborIsUrgent(status: string | null | undefined, urgentAt: string | Date | null | undefined) {
  return status === '老板审核' && Boolean(urgentAt)
}

export type LaborActionDenial = 'labor_status_mismatch' | 'labor_action_forbidden'

export function laborActionDenial(
  roles: Iterable<string>,
  action: string,
  status: string | null,
  options?: { actorUnionId?: string | null; assignedQuoterUnionId?: string | null },
): LaborActionDenial | null {
  if (laborActionAllowed(roles, action, status, options)) return null
  const expected = laborActionExpectedStatuses(action)
  if (expected.length > 0 && !expected.includes(status ?? '')) return 'labor_status_mismatch'
  return 'labor_action_forbidden'
}

export function laborActionAllowed(
  roles: Iterable<string>,
  action: string,
  status: string | null,
  options?: { actorUnionId?: string | null; assignedQuoterUnionId?: string | null },
) {
  const assigned = roleSet(roles)
  if (action === 'save' && assigned.has('workspace_editor')) return true
  if (!laborWithinJobScope(assigned, status, options)) return false
  const isSuper = assigned.has('super_admin')
  const isQuoter = hasLaborQuoterPowers(assigned)
  const isBoss = isSuper || assigned.has('boss')
  const isAssignedQuoter = isSuper || Boolean(options?.actorUnionId && options.actorUnionId === options.assignedQuoterUnionId)
  if (action === 'save') {
    if (isQuoter && quoterEditStatuses.has(status ?? '')) return true
    if (isBoss && status === '老板审核') return true
    return false
  }
  if (action === 'submit_review' || action === 'return_to_follower') return isQuoter && quoterEditStatuses.has(status ?? '')
  if (action === 'urgent' || action === 'withdraw_review') return isQuoter && status === '老板审核'
  if (action === 'approve' || action === 'return') return isBoss && status === '老板审核'
  if (action === 'withdraw_approval') return isBoss && status === '审核通过'
  if (action === 'update_labor' || action === 'increase_labor') return isAssignedQuoter && isQuoter && status === '审核通过'
  return false
}

export function laborTransition(
  action: string,
  row: { laborStatus?: string | null; laborType?: string | null; contractStatus?: string | null; previouslyIssued?: boolean },
): LaborTransition | null {
  if (action === 'submit_review') return { laborStatus: '老板审核' }
  if (action === 'withdraw_review') return { laborStatus: '报价处理' }
  if (action === 'withdraw_approval') {
    return { laborStatus: '老板审核', contractStatus: '已撤回', clearExportedAt: true }
  }
  if (action === 'approve') {
    const contract = row.contractStatus?.trim() ?? ''
    if (contract === '已下发') return { laborStatus: '审核通过', contractStatus: '已变更' }
    if (contract === '已撤回') {
      return { laborStatus: '审核通过', contractStatus: row.previouslyIssued ? '已变更' : '未下发', clearExportedAt: true }
    }
    if (!contract) return { laborStatus: '审核通过', contractStatus: '未下发' }
    return { laborStatus: '审核通过' }
  }
  if (action === 'return') return { laborStatus: '退回报价' }
  if (action === 'return_to_follower') return { laborStatus: '退回跟单' }
  if (action === 'update_labor') {
    return {
      laborStatus: '报价处理',
      laborType: '更新工费',
      contractStatus: '已撤回',
      clearExportedAt: true,
    }
  }
  return null
}

export function laborFeishuFields(transition: LaborTransition) {
  const fields: Record<string, string | null> = { 确认工费状态: transition.laborStatus }
  if (transition.laborType) fields.工费类型 = transition.laborType
  if (transition.contractStatus) fields.合同状态 = transition.contractStatus
  if (transition.clearExportedAt) fields.合同导出时间 = null
  return fields
}

export function isLaborBatchAction(action: string): action is LaborBatchAction {
  return (LABOR_BATCH_ACTIONS as readonly string[]).includes(action)
}
