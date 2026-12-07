export const COLLABORATION_ACTIVE_CONTRACT_STATUSES = ['已下发', '已变更', '已变更已下发', '合同已变更'] as const

const activeStatuses = new Set<string>(COLLABORATION_ACTIVE_CONTRACT_STATUSES)

export function isCollaborationActiveContractStatus(status: string | null | undefined): boolean {
  return activeStatuses.has((status ?? '').trim())
}
