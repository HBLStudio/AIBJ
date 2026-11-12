import type { Pool } from 'pg'
import type { LegacyRecordKind } from '../../shared/legacy-record-view.js'
import { getQuoteScope, quoteScopeCondition, type QuoteSession } from './quote-access.js'
import { applyLaborVisibility, getWorkspaceRoles, hasLaborWorkspaceAccess } from './labor-workspace-access.js'
import { getPolicyRoles } from './permission-policies.js'

export async function legacyReadRole(pool: Pool, kind: LegacyRecordKind, session: QuoteSession) {
  if (session.actingAsRole) return session.actingAsRole
  const roles = await getPolicyRoles(pool, session, [kind === 'quote' ? 'quotation' : 'labor'])
  const order = kind === 'quote' ? ['super_admin', 'quoter', 'sales'] : ['super_admin', 'labor_fee_reader', 'boss', 'quoter', 'design_dev']
  return order.find((role) => roles.has(role)) ?? null
}

export async function canReadLegacyRecord(pool: Pool, kind: LegacyRecordKind, recordId: string, session: QuoteSession) {
  const values: Array<string | number | string[]> = [recordId]
  if (kind === 'quote') {
    const scope = await getQuoteScope(pool, session)
    if (!scope.isSuperAdmin && !scope.hasSalesRole && !scope.hasQuoterRole) return 'forbidden'
    const condition = quoteScopeCondition(scope, (value) => { values.push(value); return `$${values.length}` })
    const found = await pool.query(
      `SELECT q.id FROM quotes q WHERE q.deleted_at IS NULL
         AND q.payload #>> '{fields,旧系统ID}' = $1
         ${condition ? `AND ${condition}` : ''} LIMIT 1`, values,
    )
    return found.rows.length ? 'allowed' : 'not-found'
  }
  const roles = await getWorkspaceRoles(pool, session as Parameters<typeof getWorkspaceRoles>[1])
  if (!hasLaborWorkspaceAccess(roles)) return 'forbidden'
  const conditions = ['l.deleted_at IS NULL', 'pq.deleted_at IS NULL', 'l.legacy_labor_id = $1']
  applyLaborVisibility(conditions, values, roles, session.unionId)
  const found = await pool.query(
    `SELECT l.id FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
      WHERE ${conditions.join(' AND ')} LIMIT 1`, values,
  )
  return found.rows.length ? 'allowed' : 'not-found'
}
