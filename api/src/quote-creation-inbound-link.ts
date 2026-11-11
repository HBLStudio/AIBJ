import type { PoolClient } from 'pg'
import { quotePayloadFields } from './quote-payload.js'
import { bindCreatedQuoteRecord } from './quote-save-records.js'
import { normalizeQuoteImageMetadata, text } from './quote-store-formatters.js'

// Creation and its webhook must use the same lock even before a remote link exists.
export function quoteCreationOriginId(fields: Record<string, unknown>) {
  const value = text(fields.报价ID).trim().toLowerCase()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) ? value : null
}

export function keepPendingQuoteProductFields(incoming: Record<string, unknown>, local: Record<string, unknown>) {
  for (const key of ['产品描述', '材质', '款式', '客户名称', 'SKU', '产品图片', 'CAD图']) {
    if (Object.hasOwn(local, key)) incoming[key] = local[key]
  }
}

type QuoteCreationReadState = {
  version: number | string; feishu_record_id: string | null; has_pending_product_write: boolean;
}

export async function quoteCreationReadState(client: PoolClient, quoteId: string): Promise<QuoteCreationReadState | null> {
  const result = await client.query<QuoteCreationReadState>(
    `SELECT q.version, q.feishu_record_id,
            EXISTS (SELECT 1 FROM outbox_messages o
                    WHERE o.aggregate_id = q.id AND o.topic = 'feishu.quote.product.update'
                      AND o.status IN ('pending', 'retrying', 'running')) AS has_pending_product_write
       FROM quotes q WHERE q.id = $1`,
    [quoteId],
  )
  return result.rows[0] ?? null
}

export async function linkQuoteCreationInbound(
  client: PoolClient,
  input: { quoteId: string; recordId: string; appToken: string; tableId: string; fields: Record<string, unknown> },
) {
  const result = await client.query<{
    id: string; feishu_record_id: string | null; version: string | number;
    payload: unknown; sync_status: string; has_creation: boolean;
  }>(
    `SELECT q.id, q.feishu_record_id, q.version, q.payload, q.sync_status,
            EXISTS (SELECT 1 FROM outbox_messages o
                    WHERE o.aggregate_id = q.id AND o.topic = 'feishu.quote.create') AS has_creation
       FROM quotes q WHERE q.id = $1 FOR UPDATE`,
    [input.quoteId],
  )
  const quote = result.rows[0]
  if (!quote?.has_creation) return
  if (quote.feishu_record_id && quote.feishu_record_id !== input.recordId) {
    throw new Error('quote_creation_record_conflict')
  }
  const fields = quotePayloadFields(quote.payload)
  // An interrupted create may have been edited locally before the callback arrives.
  if (quote.sync_status === 'pending') {
    keepPendingQuoteProductFields(input.fields, fields)
  }
  if (quote.feishu_record_id) return
  await bindCreatedQuoteRecord(client, {
    quoteId: quote.id,
    recordId: input.recordId,
    appToken: input.appToken,
    tableId: input.tableId,
    originalVersion: Number(quote.version),
    originalImages: normalizeQuoteImageMetadata(fields.产品图片),
    // Inbound merging retains the actual remote metadata; do not guess token/image pairs.
    fileTokens: [],
  })
}
