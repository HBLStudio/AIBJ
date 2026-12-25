import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { LaborBatchResultItem } from './labor-batch-result.js'

type QueryClient = Pick<PoolClient, 'query'>
export type LaborBatchFinalRequest = { requestId: string; recordIds: string[]; unionId: string; recordId?: string }

// Bind the complete original operation, including its target set. Retries keep that body unchanged.
export async function ensureLaborBatchFinalRequest(
  client: QueryClient,
  request: LaborBatchFinalRequest,
  amounts: { finalPrice?: number | null; finalPlateFee?: number | null; sampleFee?: number | null },
  operation: 'set' | 'add' | 'sub',
  supplier?: string,
) {
  const hash = createHash('sha256').update(JSON.stringify({
    recordIds: [...new Set(request.recordIds)].sort(),
    operation,
    finalPrice: amounts.finalPrice,
    finalPlateFee: amounts.finalPlateFee,
    sampleFee: amounts.sampleFee,
    ...(supplier !== undefined ? { supplier } : {}),
  })).digest('hex')
  await client.query(
    `INSERT INTO labor_batch_final_requests (request_id, actor_union_id, request_hash)
     VALUES ($1, $2, $3) ON CONFLICT (request_id) DO NOTHING`,
    [request.requestId, request.unionId, hash],
  )
  const stored = await client.query<{ actor_union_id: string; request_hash: string }>(
    'SELECT actor_union_id, request_hash FROM labor_batch_final_requests WHERE request_id = $1',
    [request.requestId],
  )
  if (stored.rows[0]?.actor_union_id !== request.unionId || stored.rows[0]?.request_hash !== hash) {
    throw new Error('labor_batch_request_conflict')
  }
}

export async function readLaborBatchFinalReceipt(client: QueryClient, requestId: string, recordId: string) {
  const stored = await client.query<{ result: LaborBatchResultItem }>(
    `SELECT result FROM labor_batch_final_receipts
      WHERE request_id = $1 AND (labor_id::text = $2 OR result->>'recordId' = $2)`,
    [requestId, recordId],
  )
  return stored.rows[0]?.result ?? null
}

export async function lockLaborBatchFinalReceipt(client: QueryClient, requestId: string, recordId: string) {
  // Transaction scoped: a duplicate waits for commit/rollback before deciding whether to replay.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `labor-batch-final:${requestId}:${recordId}`,
  ])
  return readLaborBatchFinalReceipt(client, requestId, recordId)
}

export async function insertLaborBatchFinalReceipt(client: QueryClient, requestId: string, laborId: string, result: LaborBatchResultItem) {
  await client.query(
    `INSERT INTO labor_batch_final_receipts (request_id, labor_id, result) VALUES ($1, $2, $3::jsonb)`,
    [requestId, laborId, JSON.stringify(result)],
  )
}
