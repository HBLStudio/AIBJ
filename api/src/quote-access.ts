import type { Pool, PoolClient } from 'pg'
import { getPolicyRoles } from './permission-policies.js'
import { quotePayloadFields } from './quote-payload.js'
import { personUnionId, personUnionIdSql } from './quote-store-records.js'
import { canAccessTestRecord, testRecordAccessibleSql } from './test-record-scope.js'

export type QuoteSession = {
  userId: string | null
  unionId: string
  actingAsRole?: string | null
}

export type QuoteScope = QuoteSession & {
  isSuperAdmin: boolean
  hasSalesRole: boolean
  hasQuoterRole: boolean
  hasWorkspaceReader?: boolean
  hasWorkspaceEditor?: boolean
}

export async function getQuoteScope(pool: Pick<Pool, 'query'>, session: QuoteSession): Promise<QuoteScope> {
  const roles = await getPolicyRoles(pool as Pool, session, ['quotation'])
  const canEditWorkspace = roles.has('workspace_editor')
    && (await getPolicyRoles(pool as Pool, session, ['quotation'], 'quote.edit', ['workspace_editor'])).has('workspace_editor')
  return {
    ...session,
    isSuperAdmin: roles.has('super_admin'),
    hasSalesRole: roles.has('sales'),
    hasQuoterRole: roles.has('quoter'),
    hasWorkspaceReader: roles.has('workspace_reader') || roles.has('workspace_editor'),
    hasWorkspaceEditor: canEditWorkspace,
  }
}

// Flow actions and existing job permissions must never inherit the wider
// visibility or field-editing scope of either workspace role.
export function quoteWorkflowScope(scope: QuoteScope): QuoteScope {
  return { ...scope, hasWorkspaceReader: false, hasWorkspaceEditor: false }
}

export function canCreateQuote(scope: QuoteScope) {
  return scope.hasSalesRole
}

export function quoteCanSync(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole
}

export function quoteCanSelectKGoldPlainChain(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole || Boolean(scope.hasWorkspaceEditor)
}

export function quoteCanEditMaterialStyle(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole || scope.hasSalesRole || Boolean(scope.hasWorkspaceEditor)
}

export function quoteScopeCondition(
  scope: QuoteScope,
  addValue: (value: string) => string,
  options?: { includeTestAccess?: boolean },
) {
  const includeTestAccess = options?.includeTestAccess ?? true
  const testAccess = includeTestAccess ? testRecordAccessibleSql('q', scope.unionId) : 'TRUE'
  if (scope.isSuperAdmin || scope.hasWorkspaceReader || scope.hasWorkspaceEditor) return testAccess === 'TRUE' ? null : testAccess
  const conditions: string[] = []
  if (scope.hasSalesRole) {
    const owner = scope.userId ? `q.owner_id = ${addValue(scope.userId)}` : 'false'
    const salesperson = `${personUnionIdSql('业务员')} = ${addValue(scope.unionId)}`
    conditions.push(`(${owner} OR ${salesperson})`)
  }
  if (scope.hasQuoterRole) {
    const quoterAccess = addValue(scope.unionId)
    const assignedQuoter = `${personUnionIdSql('报价员', 'q_assigned')} = ${addValue(scope.unionId)}`
    conditions.push(`(q.status <> 'business_confirmation' AND q.id IN (SELECT qqa.quote_id FROM quote_quoter_access qqa WHERE qqa.quoter_union_id = ${quoterAccess} AND qqa.can_write = true UNION SELECT q_assigned.id FROM quotes q_assigned WHERE q_assigned.deleted_at IS NULL AND ${assignedQuoter}))`)
  }
  if (!conditions.length) return 'false'
  const roleCondition = `(${conditions.join(' OR ')})`
  return testAccess === 'TRUE' ? roleCondition : `(${testAccess} AND ${roleCondition})`
}

function quoteAssignedToQuoter(scope: QuoteScope, quote: { status?: string; payload?: unknown }) {
  if (!scope.hasQuoterRole || quote.status === 'business_confirmation') return false
  const fields = quotePayloadFields(quote.payload)
  return personUnionId(fields.报价员) === scope.unionId
}

export function quoteBelongsToSalesScope(scope: QuoteScope, quote: { owner_id?: string | null; payload?: unknown }) {
  if (!canAccessTestRecord(quote, scope.unionId)) return false
  if (!scope.hasSalesRole) return false
  if (scope.userId && quote.owner_id === scope.userId) return true
  const fields = quotePayloadFields(quote.payload)
  return personUnionId(fields.业务员) === scope.unionId
}

export function quoteCanCopy(scope: QuoteScope, quote: { owner_id?: string | null; payload?: unknown }) {
  if (!canAccessTestRecord(quote, scope.unionId)) return false
  return scope.isSuperAdmin || (scope.hasSalesRole && quoteBelongsToSalesScope(scope, quote))
}

export function quoteCanDelete(scope: QuoteScope, quote: { status?: string; owner_id?: string | null; payload?: unknown }) {
  return quoteCanCopy(scope, quote) && (quote.status === 'business_confirmation' || quote.status === 'returned')
}

export async function quoteBelongsToScope(pool: Pick<PoolClient, 'query'>, scope: QuoteScope, quote: { id: string; status?: string; owner_id?: string | null; payload?: unknown }) {
  if (!canAccessTestRecord(quote, scope.unionId)) return false
  if (scope.isSuperAdmin || scope.hasWorkspaceReader || scope.hasWorkspaceEditor || quoteBelongsToSalesScope(scope, quote) || quoteAssignedToQuoter(scope, quote)) return true
  if (!scope.hasQuoterRole || quote.status === 'business_confirmation') return false
  const result = await pool.query(
    'SELECT 1 FROM quote_quoter_access WHERE quote_id = $1 AND quoter_union_id = $2 AND can_write = true',
    [quote.id, scope.unionId],
  )
  return Boolean(result.rows[0])
}

export async function quoteCanWrite(pool: Pick<PoolClient, 'query'>, scope: QuoteScope, quote: { id: string; status?: string; owner_id?: string | null; payload?: unknown }, quoterWriteGrant?: boolean) {
  if (!canAccessTestRecord(quote, scope.unionId)) return false
  if (scope.hasWorkspaceEditor) return true
  if (quote.status === 'approved') {
    const ordered = await pool.query('SELECT 1 FROM production_orders WHERE quote_id = $1 LIMIT 1', [quote.id])
    if (ordered.rows[0]) return false
  }
  if (scope.isSuperAdmin) return true
  if (quoteBelongsToSalesScope(scope, quote)) return ['business_confirmation', 'returned'].includes(quote.status ?? '')
  if (quote.status === 'quote_review' && quoteAssignedToQuoter(scope, quote)) return true
  if (!scope.hasQuoterRole || quote.status === 'business_confirmation') return false
  if (quoterWriteGrant !== undefined) return quoterWriteGrant
  const result = await pool.query(
    'SELECT 1 FROM quote_quoter_access WHERE quote_id = $1 AND quoter_union_id = $2 AND can_write = true',
    [quote.id, scope.unionId],
  )
  return Boolean(result.rows[0])
}

export async function quoteCanEditForListReview(pool: Pick<PoolClient, 'query'>, scope: QuoteScope, quote: Parameters<typeof quoteCanWrite>[2], quoterWriteGrant?: boolean) {
  if (quote.status !== 'business_confirmation' && quote.status !== 'returned' && quote.status !== 'quote_review') return false
  return quoteCanWrite(pool, quoteWorkflowScope(scope), quote, quoterWriteGrant)
}

export function quoteCanEditImages(quote: { status?: string }, scope?: Pick<QuoteScope, 'hasWorkspaceEditor'>) {
  return Boolean(scope?.hasWorkspaceEditor) || quote.status === 'business_confirmation' || quote.status === 'returned'
}

export async function quoteCanReplaceCadImages(
  pool: Pick<PoolClient, 'query'>,
  session: QuoteSession,
  quote: { status?: string },
) {
  if (!['business_confirmation', 'returned'].includes(quote.status ?? '') || !session.userId || !session.unionId) return false
  const result = await pool.query(
    `SELECT u.id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'design_dev'
      WHERE u.id = $1 AND u.feishu_union_id = $2 AND u.is_active = true
      FOR SHARE OF u, ra`,
    [session.userId, session.unionId],
  )
  return Boolean(result.rows[0])
}
