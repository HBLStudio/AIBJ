import type { PoolClient } from 'pg'
import { laborSyncWorkingPair, loadLaborSyncSourceRows } from './labor-sync-utils.js'
import { contractProductionOrderJoin, laborBusinessIdJoinSql, laborSelect, relatedQuoteBusinessJoinSql, type LaborQueryRow } from './labor-workspace-access.js'
import { laborRelatedQuoteId } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'

// This is a quote-sync source read, explicitly shared across all quoters/statuses.
// It does not grant access to labor editing, approval, or confirmed prices.
export async function loadQuoteSyncLaborSource(client: Pick<PoolClient, 'query'>, recordId: string, input: { unionId: string; scope?: unknown }) {
  const scopeError = testRecordScopeError(input.scope, input.unionId)
  if (scopeError) throw new Error(scopeError.error)
  const result = await client.query<LaborQueryRow & { version: number; payload: unknown }>(
    `SELECT ${laborSelect}, pq.payload, COALESCE((SELECT ds.version FROM labor_detail_sets ds WHERE ds.labor_fee_confirmation_id = l.id), 0) AS version
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
       LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
       ${laborBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
       ${contractProductionOrderJoin}
      WHERE l.deleted_at IS NULL AND pq.deleted_at IS NULL
        AND ${testRecordListSql('pq', input.scope, input.unionId)}
        AND (l.id::text = $1 OR pq.id::text = $1 OR pq.feishu_record_id = $1)
      LIMIT 1 FOR SHARE OF pq, l`, [recordId],
  )
  const row = result.rows[0]
  if (!row) return null
  const relatedId = laborRelatedQuoteId(payloadFields(row.fields))
  if (relatedId) await client.query(
    'SELECT id FROM quotes WHERE deleted_at IS NULL AND (id::text = $1 OR feishu_record_id = $1) ORDER BY id FOR SHARE', [relatedId],
  )
  const pair = await laborSyncWorkingPair(client, payloadFields(row.fields))
  const loaded = await loadLaborSyncSourceRows(client, row, pair.material, pair.style)
  return {
    ...row,
    sourceType: 'labor' as const,
    fields: { ...loaded.sourceFields, 材质: pair.material, 款式: pair.style },
    rows: loaded.rows,
  }
}
