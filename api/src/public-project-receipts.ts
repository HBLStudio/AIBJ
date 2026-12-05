import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { isTestRecord } from '../../shared/test-records.js'
import type { ExternalApiIdentity } from './public-api-auth.js'
import { authorizeProjectCreation, publicCreationError } from './public-project-owner.js'
import { quoteRowFromDb } from './quote-store.js'
import { personUnionId } from './quote-store-records.js'

type Registration = { id: string; entity_id: string; owner_union_id: string; source_project_id: string; request_fingerprint: string }
type SavedRow = Record<string, unknown> & { payload: { fields?: Record<string, unknown>; trustedRegularCreation?: { creationId?: string } }; owner_union_id: string }

/** This path only reads committed business records; it never claims a key or calls a creator. */
export async function readProjectReceipt(pool: Pool, config: AppConfig, identity: ExternalApiIdentity, kind: 'quote' | 'labor', key: string) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const registered = (await client.query<Registration>(`SELECT id, entity_id, owner_union_id, source_project_id, request_fingerprint
      FROM public_business_creations WHERE app=$1 AND entity_type=$2 AND idempotency_key=$3`, [identity.app, kind, key])).rows[0]
    if (!registered) throw publicCreationError('creation_receipt_not_found', 404)
    const context = { contractVersion: 'project-owner-v1' as const, ownerUnionId: registered.owner_union_id,
      recordScope: 'regular' as const, sourceProjectId: registered.source_project_id }
    const authorization = { identity, kind, key, context, fingerprint: registered.request_fingerprint }
    await authorizeProjectCreation(client, config, authorization)
    const result = await client.query<SavedRow>(kind === 'quote'
      ? `SELECT q.*, u.feishu_union_id AS owner_union_id, u.feishu_union_id AS salesperson_union_id,
           u.name AS salesperson_user_name, u.avatar_url AS salesperson_avatar_url,
           (SELECT business_id FROM business_record_ids WHERE module='quotation' AND record_id=q.id) AS business_id
           FROM quotes q LEFT JOIN users u ON u.id=q.owner_id
           WHERE q.id=$1 AND q.deleted_at IS NULL FOR SHARE OF q`
      : `SELECT l.id, l.status, l.sync_status, pq.payload, pq.effective_quoter_union_id, l.production_quote_id
           FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id
           WHERE pq.id=$1 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL FOR SHARE OF l,pq`, [registered.entity_id])
    const row = result.rows[0]
    if (!row) throw publicCreationError('creation_receipt_unavailable', 409)
    const fields = row.payload.fields ?? {}
    const savedOwner = personUnionId(fields.业务员)
    if (!savedOwner || savedOwner !== registered.owner_union_id || (kind === 'quote' && row.owner_union_id !== savedOwner)
      || row.payload.trustedRegularCreation?.creationId !== registered.id || isTestRecord(row)) {
      throw publicCreationError('creation_receipt_mismatch', 409)
    }
    const common = { ownerUnionId: savedOwner, recordScope: 'regular', sourceProjectId: registered.source_project_id }
    const record = kind === 'quote' ? (() => {
      const mapped = quoteRowFromDb(row as never)
      return { ...common, recordId: mapped.feishuRecordId, localId: mapped.localId, status: mapped.recognitionStatus,
        startedAt: mapped.recognitionStartedAt, completedAt: mapped.recognitionCompletedAt, result: mapped.recognitionResult, quote: mapped }
    })() : { ...common, entityType: 'labor_fee_confirmation', orderId: row.id, sku: fields.SKU, material: fields.材质,
      status: row.status, syncStatus: row.sync_status, quoterUnionId: row.effective_quoter_union_id,
      productImageCount: Array.isArray(fields.产品图) ? fields.产品图.length : 0, cadImageCount: Array.isArray(fields.CAD图) ? fields.CAD图.length : 0 }
    await authorizeProjectCreation(client, config, authorization)
    await client.query('COMMIT')
    return { app: identity.app, contractVersion: 'project-owner-v1', created: 1, records: [record] }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}
