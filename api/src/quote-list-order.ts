export function quoteListOrdinaryGroupSql(alias = 'q') {
  return `(${alias}.status <> 'quote_review' OR ${alias}.urgent_at IS NULL)`
}

export function quoteListPinsUrgent(input: { hasQuoterRole: boolean; hasExplicitSort: boolean; status?: string }) {
  if (input.hasExplicitSort) return false
  if (input.hasQuoterRole) return true
  const status = input.status?.trim() || 'all'
  return status === 'all' || status === '报价审核'
}
