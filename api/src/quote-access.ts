import type { Pool, PoolClient } from 'pg'
import { getPolicyRoles } from './permission-policies.js'
import { quotePayloadFields } from './quote-payload.js'
import { personUnionId, personUnionIdSql } from './quote-store-records.js'

export type QuoteSession = {
  userId: string | null
  unionId: string
  actingAsRole?: string | null
}

export type QuoteScope = QuoteSession & {
  isSuperAdmin: boolean
  hasSalesRole: boolean
  hasQuoterRole: boolean
}

export async function getQuoteScope(pool: Pool, session: QuoteSession): Promise<QuoteScope> {
  const roles = await getPolicyRoles(pool, session, ['quotation'])
  return {
    ...session,
    isSuperAdmin: roles.has('super_admin'),
    hasSalesRole: roles.has('sales'),
    hasQuoterRole: roles.has('quoter'),
  }
}

export function canCreateQuote(scope: QuoteScope) {
  return scope.hasSalesRole
}

export function quoteCanSync(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole
}

export function quoteCanSelectKGoldPlainChain(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole
}

export function quoteCanEditMaterialStyle(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole || scope.hasSalesRole
}

export function quoteScopeCondition(scope: QuoteScope, addValue: (value: string) => string) {
  if (scope.isSuperAdmin) return null
  const conditions: string[] = []
  if (scope.hasSalesRole) {
    const owner = scope.userId ? `q.owner_id = ${addValue(scope.userId)}` : 'false'
    const salesperson = `${personUnionIdSql('业务员')} = ${addValue(scope.unionId)}`
    conditions.push(`(${owner} OR ${salesperson})`)
  }
  if (scope.hasQuoterRole) {
    const assignedQuoter = `${personUnionIdSql('报价员')} = ${addValue(scope.unionId)}`
    conditions.push(`((q.status <> 'business_confirmation' AND EXISTS (SELECT 1 FROM quote_quoter_access qqa WHERE qqa.quote_id = q.id AND qqa.quoter_union_id = ${addValue(scope.unionId)})) OR (q.status = 'quote_review' AND ${assignedQuoter}))`)
  }
  return conditions.length ? `(${conditions.join(' OR ')})` : 'false'
}

function quoteAssignedToQuoter(scope: QuoteScope, quote: { status?: string; payload?: unknown }) {
  if (!scope.hasQuoterRole || quote.status !== 'quote_review') return false
  const fields = quotePayloadFields(quote.payload)
  return personUnionId(fields.报价员) === scope.unionId
}

export function quoteBelongsToSalesScope(scope: QuoteScope, quote: { owner_id?: string | null; payload?: unknown }) {
  if (!scope.hasSalesRole) return false
  if (scope.userId && quote.owner_id === scope.userId) return true
  const fields = quotePayloadFields(quote.payload)
  return personUnionId(fields.业务员) === scope.unionId
}

export function quoteCanCopy(scope: QuoteScope, quote: { owner_id?: string | null; payload?: unknown }) {
  return scope.isSuperAdmin || (scope.hasSalesRole && quoteBelongsToSalesScope(scope, quote))
}

export function quoteCanDelete(scope: QuoteScope, quote: { status?: string; owner_id?: string | null; payload?: unknown }) {
  return quoteCanCopy(scope, quote) && (quote.status === 'business_confirmation' || quote.status === 'returned')
}

export async function quoteBelongsToScope(pool: Pick<PoolClient, 'query'>, scope: QuoteScope, quote: { id: string; status?: string; owner_id?: string | null; payload?: unknown }) {
  if (scope.isSuperAdmin || quoteBelongsToSalesScope(scope, quote) || quoteAssignedToQuoter(scope, quote)) return true
  if (!scope.hasQuoterRole || quote.status === 'business_confirmation') return false
  const result = await pool.query(
    'SELECT 1 FROM quote_quoter_access WHERE quote_id = $1 AND quoter_union_id = $2',
    [quote.id, scope.unionId],
  )
  return Boolean(result.rows[0])
}

export async function quoteCanWrite(pool: Pick<PoolClient, 'query'>, scope: QuoteScope, quote: { id: string; status?: string; owner_id?: string | null; payload?: unknown }) {
  if (quote.status === 'approved') {
    const ordered = await pool.query('SELECT 1 FROM production_orders WHERE quote_id = $1 LIMIT 1', [quote.id])
    if (ordered.rows[0]) return false
  }
  if (scope.isSuperAdmin) return true
  if (quoteBelongsToSalesScope(scope, quote)) return ['business_confirmation', 'returned'].includes(quote.status ?? '')
  if (quoteAssignedToQuoter(scope, quote)) return true
  if (!scope.hasQuoterRole || quote.status === 'business_confirmation') return false
  const result = await pool.query(
    'SELECT 1 FROM quote_quoter_access WHERE quote_id = $1 AND quoter_union_id = $2 AND can_write = true',
    [quote.id, scope.unionId],
  )
  return Boolean(result.rows[0])
}

export function quoteCanEditImages(quote: { status?: string }) {
  return quote.status === 'business_confirmation' || quote.status === 'returned'
}
