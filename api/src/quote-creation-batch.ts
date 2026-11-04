import type { PoolClient } from 'pg'

export type QuoteCreationBatch = { id: string; sequence: number }

export function readQuoteCreationBatch(batch: string | string[] | undefined, sequence: string | string[] | undefined, count: number): QuoteCreationBatch | undefined {
  if (batch === undefined && sequence === undefined) return undefined
  if (typeof batch !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(batch)
    || typeof sequence !== 'string' || !/^\d{1,3}$/.test(sequence) || Number(sequence) < 1 || Number(sequence) > 100 || count !== 1) throw new Error('quote_creation_batch_invalid')
  return { id: batch, sequence: Number(sequence) }
}

export async function quoteCreationBatchTime(client: Pick<PoolClient, 'query'>, batch: QuoteCreationBatch, ownerId: string | null) {
  const existing = await client.query<{ created_at: Date | string }>(
    `SELECT created_at FROM quotes WHERE upload_batch_id = $1 AND owner_id IS NOT DISTINCT FROM $2
     ORDER BY upload_seq, id LIMIT 1`, [batch.id, ownerId],
  )
  return existing.rows[0]?.created_at ?? new Date()
}
