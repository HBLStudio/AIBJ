import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { legacyQuoteFeishuWriteFields } from '../../shared/legacy-quote.js'
import { updateQuoteRecord, uploadBitableImage } from './feishu-base.js'
import { resolveQuoteImageFileTokens } from './quote-image-write.js'
import { parseQuotePayload, quotePayloadFields, type QuotePayload } from './quote-payload.js'
import { applyUploadedImageTokens, normalizeQuoteImageMetadata, text } from './quote-store-formatters.js'
import { quoteReturnMarker, quoteStatusLabels, quoteStatusSyncFields } from './quote-store-records.js'
import { readLocalQuoteAsset } from './quote-store-outbound.js'
import { quotePendingWriteSql } from './quote-sync-pending.js'

type Delivery = { outboxId?: string; jobId?: string }
type Quote = { feishu_record_id: string | null; payload: QuotePayload; version: number; status: string; has_return_history: boolean }

async function withQuoteDelivery<T>(pool: Pool, quoteId: string, send: (client: PoolClient, quote: Quote) => Promise<T>) {
  // Only the binding is read before the lock. Never prefetch business fields.
  const binding = await pool.query<{ feishu_record_id: string | null }>(
    'SELECT feishu_record_id FROM quotes WHERE id = $1 AND deleted_at IS NULL', [quoteId])
  if (!binding.rows[0]) throw new Error('quote_not_found')
  const recordId = binding.rows[0].feishu_record_id
  if (!recordId) throw new Error('quote_feishu_record_missing')
  const client = await pool.connect()
  let locked = false, discard = false
  try {
    // Same key as inbound. Creation only holds the original local ID, never this key.
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [recordId])
    locked = true
    const read = await client.query<Quote>(
      `SELECT feishu_record_id, payload, version, status,
        EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_type='quote'
          AND a.entity_id=quotes.id AND a.action='quote.return') AS has_return_history
       FROM quotes WHERE id=$1 AND deleted_at IS NULL`, [quoteId])
    const quote = read.rows[0]
    if (!quote) throw new Error('quote_not_found')
    if (quote.feishu_record_id !== recordId) throw new Error('quote_binding_changed_during_sync')
    return await send(client, quote)
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { discard = true })
    throw error
  } finally {
    if (locked && !discard) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [recordId]) }
      catch { discard = true }
    }
    client.release(discard)
  }
}

async function finishDelivery(client: PoolClient, quoteId: string, delivery: Delivery, topics: string[]) {
  if (delivery.outboxId) await client.query(
    `UPDATE outbox_messages SET status='completed', last_error=NULL, processed_at=now()
      WHERE id=$1 AND aggregate_id=$2 AND topic=ANY($3::text[])
        AND status IN ('pending','retrying','running')`, [delivery.outboxId, quoteId, topics])
  const pending = await client.query<{ pending: boolean }>(
    `SELECT ${quotePendingWriteSql('$1::uuid', 'all', '$2::text')} AS pending`,
    [quoteId, delivery.jobId ?? null])
  return pending.rows[0]?.pending === false
}

export async function updateLocalQuoteFieldsInFeishu(
  pool: Pool, config: AppConfig, quoteId: string, options: Delivery & { syncProductImages?: boolean; syncCadImages?: boolean } = {},
) {
  const appToken = config.FEISHU_QUOTE_BASE_TOKEN
  if (!appToken) throw new Error('feishu_quote_base_not_configured')
  return withQuoteDelivery(pool, quoteId, async (client, quote) => {
    const fields = quotePayloadFields(quote.payload)
    const images = normalizeQuoteImageMetadata(fields.产品图片)
    const cadImages = normalizeQuoteImageMetadata(fields.CAD图)
    const updateFields: Record<string, unknown> = {
      产品描述: String(fields.产品描述 ?? ''), 客户名称: fields.客户名称 ?? '',
      材质: text(fields.材质), 款式: text(fields.款式), 识别结果: String(fields.识别结果 ?? ''),
      报价ID: quote.feishu_record_id, 本地版本: Number(quote.version), ...legacyQuoteFeishuWriteFields(fields),
    }
    let nextImages = images
    if (images.length && (options.syncProductImages || images.some(image => !text(image.file_token) && text(image.asset_id)))) {
      const resolved = await resolveQuoteImageFileTokens(images,
        assetId => readLocalQuoteAsset(client, config, quoteId, assetId, { id: quoteId, payload: quote.payload }),
        image => uploadBitableImage(config, image, appToken))
      nextImages = resolved.images
      updateFields.产品图片 = resolved.tokens.map(file_token => ({ file_token }))
    }
    let nextCadImages = cadImages
    if (options.syncCadImages || cadImages.some(image => !text(image.file_token) && text(image.asset_id))) {
      const resolved = await resolveQuoteImageFileTokens(cadImages,
        assetId => readLocalQuoteAsset(client, config, quoteId, assetId, { id: quoteId, payload: quote.payload }),
        image => uploadBitableImage(config, image, appToken))
      nextCadImages = resolved.images
      updateFields.CAD图 = resolved.tokens.map(file_token => ({ file_token }))
    }
    await updateQuoteRecord(config, quote.feishu_record_id!, updateFields)
    await client.query('BEGIN')
    const latest = await client.query<{ payload: QuotePayload; version: number; feishu_record_id: string }>(
      'SELECT payload, version, feishu_record_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [quoteId])
    const current = latest.rows[0]
    if (!current || Number(current.version) !== Number(quote.version) || current.feishu_record_id !== quote.feishu_record_id) {
      throw new Error('quote_changed_during_sync')
    }
    const payload = parseQuotePayload(current.payload), currentFields = quotePayloadFields(payload)
    const nextFields: Record<string, unknown> = { ...currentFields, 产品图片: applyUploadedImageTokens(currentFields.产品图片, nextImages),
      报价ID: quote.feishu_record_id, 本地版本: Number(current.version) }
    if (options.syncCadImages || currentFields.CAD图 !== undefined) {
      nextFields.CAD图 = applyUploadedImageTokens(currentFields.CAD图, nextCadImages)
    }
    payload.fields = nextFields
    const synced = await finishDelivery(client, quoteId, options, ['feishu.quote.product.update', 'feishu.quote.description.update'])
    await client.query("UPDATE quotes SET payload = $2, sync_status = CASE WHEN $3 THEN 'synced' ELSE 'pending' END WHERE id = $1", [quoteId, payload, synced])
    await client.query('COMMIT')
    return quote.feishu_record_id!
  })
}

export async function updateLocalQuoteStatusInFeishu(pool: Pool, config: AppConfig, quoteId: string, delivery: Delivery = {}) {
  return withQuoteDelivery(pool, quoteId, async (client, quote) => {
    if (!quoteStatusLabels[quote.status]) throw new Error('quote_status_invalid')
    const fields = quotePayloadFields(quote.payload)
    const payload = quote.has_return_history && !text(fields.退回标记)
      ? { fields: { ...fields, 退回标记: quoteReturnMarker } } : quote.payload
    await updateQuoteRecord(config, quote.feishu_record_id!, quoteStatusSyncFields({ ...quote, payload }, quote.feishu_record_id!))
    await client.query('BEGIN')
    const latest = await client.query<Quote>(
      'SELECT payload, version, status, feishu_record_id FROM quotes WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [quoteId])
    const current = latest.rows[0]
    if (!current || Number(current.version) !== Number(quote.version) || current.status !== quote.status || current.feishu_record_id !== quote.feishu_record_id) {
      throw new Error('quote_changed_during_sync')
    }
    const synced = await finishDelivery(client, quoteId, delivery, ['quote.status.changed', 'feishu.quote.status.update'])
    await client.query("UPDATE quotes SET sync_status = CASE WHEN $2 THEN 'synced' ELSE 'pending' END WHERE id = $1", [quoteId, synced])
    await client.query('COMMIT')
    return quote.feishu_record_id!
  })
}
