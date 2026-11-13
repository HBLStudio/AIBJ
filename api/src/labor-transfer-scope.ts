import type { PoolClient } from 'pg'
import { canViewTestRecords, isTestRecord } from '../../shared/test-records.js'
import { canAccessTestRecord, type TestRecordScope } from './test-record-scope.js'
import { applyLaborVisibility, laborJobRoles, type LaborQueryRow, type WorkspaceRole } from './labor-workspace-access.js'
import { lockProductionOrdersByQuoteIds } from './production-labor-entry.js'

type Queryable = Pick<PoolClient, 'query'>

export function laborRecordScope(row: Pick<LaborQueryRow, 'record_scope'>): TestRecordScope {
  return row.record_scope ?? 'regular'
}

export function assertTransferScope(targetScope: TestRecordScope, source: unknown, unionId: string) {
  if (!canAccessTestRecord(source, unionId)) throw new Error('labor_not_found')
  if (isTestRecord(source) !== (targetScope === 'test')) throw new Error('sync_record_scope_mismatch')
}

/** Lock both sides in a stable order before the existing target/job checks. */
export async function lockLaborTransferRecords(client: Queryable, targetQuoteId: string, sourceId: string) {
  const source = await client.query<{ production_quote_id: string }>(
    `SELECT l.production_quote_id FROM labor_fee_confirmations l
      WHERE l.id::text = $1 AND l.deleted_at IS NULL`, [sourceId],
  )
  if (!source.rows[0]) throw new Error('labor_not_found')
  const quoteIds = [...new Set([targetQuoteId, source.rows[0].production_quote_id])].sort()
  await lockProductionOrdersByQuoteIds(client, quoteIds)
  await client.query('SELECT pq.id FROM production_quotes pq WHERE pq.id = ANY($1::uuid[]) ORDER BY pq.id FOR UPDATE', [quoteIds])
}

export async function assertLockedLaborSourceScope(
  client: Queryable, sourceId: string, targetPayload: unknown, roles: Set<WorkspaceRole>, unionId: string,
) {
  const conditions = ['l.id::text = $1', 'l.deleted_at IS NULL', 'pq.deleted_at IS NULL']
  const values: Array<string | number | string[]> = [sourceId]
  applyLaborVisibility(conditions, values, laborJobRoles(roles), unionId)
  const result = await client.query<{ payload: unknown }>(
    `SELECT pq.payload FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
      WHERE ${conditions.join(' AND ')} FOR SHARE OF pq, l`, values,
  )
  if (!result.rows[0]) throw new Error('labor_not_found')
  assertTransferScope(isTestRecord({ payload: targetPayload }) ? 'test' : 'regular', result.rows[0], unionId)
}

export function assertLaborTransferRows(target: LaborQueryRow, source: LaborQueryRow, unionId: string) {
  if (laborRecordScope(source) === 'test' && !canViewTestRecords(unionId)) throw new Error('labor_not_found')
  if (laborRecordScope(target) !== laborRecordScope(source)) throw new Error('sync_record_scope_mismatch')
}
