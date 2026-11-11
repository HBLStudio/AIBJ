import { hasLaborQuoterRole } from './labor-actions.js'

export function canDeleteDesignDevLabor(
  roles: Iterable<string>,
  actorUnionId: string | null | undefined,
  entry: { isDirectDesignDevEntry?: boolean; laborStatus: string | null; quoterUnionId?: string | null },
) {
  if (!entry.isDirectDesignDevEntry || entry.laborStatus !== '报价处理') return false
  const assigned = new Set(roles)
  return assigned.has('super_admin') || (hasLaborQuoterRole(assigned)
    && Boolean(actorUnionId && actorUnionId === entry.quoterUnionId))
}
