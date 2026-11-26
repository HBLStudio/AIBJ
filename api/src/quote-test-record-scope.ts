import { hasTrustedRegularCreation, isTestRecord, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import type { PoolClient } from 'pg'
import { canAccessTestRecord, testRecordScopeError } from './test-record-scope.js'

/** Sync and collection exports select a single explicit range, unlike details. */
export function quoteRecordRangeError(value: unknown, unionId: string, row: unknown) {
  const error = testRecordScopeError(value, unionId)
  if (error) return error
  return isTestRecord(row) === (value === 'test')
    ? null
    : { statusCode: 409, error: 'sync_record_scope_mismatch' } as const
}

export function quoteSyncSourceSnapshot(fields: Record<string, unknown>, scope: unknown, source?: { payload?: unknown }) {
  const values = { ...fields }
  delete values.trustedRegularCreation
  const payload = source?.payload as Record<string, unknown> | undefined
  return {
    ...values,
    ...(hasTrustedRegularCreation(payload) ? { trustedRegularCreation: payload!.trustedRegularCreation } : {}),
    testRecordSourceScope: scope === 'test' ? 'test' : 'regular',
    ...(scope === 'test' ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}),
  }
}

export function assertQuoteSyncSnapshotRange(fields: unknown, scope: unknown, source?: { payload?: unknown }) {
  const snapshot = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields as Record<string, unknown> : {}
  const savedScope = snapshot.testRecordSourceScope
  // source_fields is a plain field map, with saved owner marks at its root.
  // Keep historical record/payload shapes readable by the same identity rules.
  const livePayload = source?.payload as Record<string, unknown> | undefined
  const trusted = hasTrustedRegularCreation(livePayload) && !isTestRecord(source)
    && JSON.stringify(snapshot.trustedRegularCreation) === JSON.stringify(livePayload!.trustedRegularCreation)
  const legacyPayload = snapshot.payload && typeof snapshot.payload === 'object' ? snapshot.payload as Record<string, unknown> : {}
  const persistedTest = snapshot.testRecordOwnerUnionId === TEST_RECORD_OWNER_UNION_ID
    || legacyPayload.testRecordOwnerUnionId === TEST_RECORD_OWNER_UNION_ID
  const testSnapshot = persistedTest || (!trusted && [snapshot, { payload: snapshot }, { payload: { fields: snapshot } }]
    .some(shape => isTestRecord(shape, { trustRegularCreation: false })))
  if ((savedScope !== undefined && savedScope !== (scope === 'test' ? 'test' : 'regular'))
    || (scope !== 'test' && testSnapshot)) throw new Error('sync_record_scope_mismatch')
}

/** Recheck saved drafts against the live, locked source before using snapshots. */
export async function assertQuoteSyncSourceRange(
  client: Pick<PoolClient, 'query'>,
  input: { scope?: unknown; unionId: string; source_quote_id: string | null; source_labor_id: string | null; source_fields?: unknown },
) {
  const labor = Boolean(input.source_labor_id)
  const result = await client.query<{ payload: unknown }>(
    labor
      ? `SELECT pq.payload FROM labor_fee_confirmations l
           JOIN production_quotes pq ON pq.id = l.production_quote_id
          WHERE l.id::text = $1 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL FOR SHARE OF pq, l`
      : `SELECT q.payload FROM quotes q
          WHERE (q.id::text = $1 OR q.feishu_record_id = $1) AND q.deleted_at IS NULL FOR SHARE OF q`,
    [input.source_labor_id ?? input.source_quote_id],
  )
  const row = result.rows[0]
  if (!row || !canAccessTestRecord(row, input.unionId)) throw new Error('quote_not_found')
  const rangeError = quoteRecordRangeError(input.scope, input.unionId, row)
  if (rangeError) throw new Error(rangeError.error)
  assertQuoteSyncSnapshotRange(input.source_fields, input.scope, row)
}
