import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getQuoteRecord, updateQuoteRecord, type BaseRecord } from './feishu-base.js'
import { quotePayloadFields, type QuotePayload } from './quote-payload.js'
import { asIso, mergeImages, shouldKeepLocalProductImages, text } from './quote-store-formatters.js'
import { hasQuoteQuoter, personUnionId, preferPersonWithUnionId, quoteDeleteMarker, quoteQuoterField, quoteReturnMarker, quoteStatus, quoteStatusLabels } from './quote-store-records.js'
import { enqueueJob } from './job-enqueue.js'
import { keepLocalKGoldPlainChainFields } from '../../shared/k-gold-plain-chain.js'
import { keepLocalLegacyQuoteFields } from '../../shared/legacy-quote.js'
import { keepLocalQuotePricingFields } from './quote-pricing-policy.js'
import { applyRecognizedQuoteQuantity } from '../../shared/quote-quantity.js'
import { syncRecognitionWatch } from './recognition-watch.js'
import { keepPendingQuoteProductFields, linkQuoteCreationInbound, quoteCreationOriginId, quoteCreationReadState } from './quote-creation-inbound-link.js'
import { quotePendingWriteSql } from './quote-sync-pending.js'

async function enqueueRecognitionSuccessNotification(
  client: PoolClient,
  config: AppConfig,
  quoteId: string,
  recordId: string,
  fields: Record<string, unknown>,
  version: number,
  fallbackRecipient?: string | null,
) {
  const fallback = typeof fallbackRecipient === 'string' ? fallbackRecipient.trim() : ''
  const recipient = personUnionId(fields.业务员) ?? (fallback && !fallback.startsWith('ou_') ? fallback : null)
  if (!recipient) return
  const notification = await client.query<{ id: string }>(
    `INSERT INTO notifications
       (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
     VALUES ($1, 'quote.recognition_success', '报价识别成功', $2, 'quote', $3, $4, 'recognition', 'feishu', 'pending', $5)
     ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
       SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
           action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending'
     RETURNING id`,
    [
      recipient,
      `报价${text(fields.款式) ? `（${text(fields.款式)}）` : ''}已识别成功，请查看识别结果。`,
      quoteId,
      `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(recordId)}`,
      `quote.recognition_success:${quoteId}:${text(fields.识别完成时间) || version}`,
    ],
  )
  const notificationId = notification.rows[0]?.id
  if (!notificationId) throw new Error('quote_recognition_notification_create_failed')
  const outbox = await client.query<{ id: string }>(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.notification.quote.recognition_success', 'quote', $1, $2, $3)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING id`,
    [quoteId, { quoteId, notificationId }, `feishu.notification.quote.recognition_success:${notificationId}`],
  )
  await enqueueJob(client, 'feishu.notification.quote.recognition_success', { quoteId, notificationId, outboxId: outbox.rows[0]?.id })
}

export type QuoteInboundSyncResult = { applied: boolean }

export async function syncQuoteFromFeishu(pool: Pool, config: AppConfig, recordId: string, eventRevision?: string): Promise<QuoteInboundSyncResult> {
  return applyQuoteRecordFromFeishu(pool, config, { record_id: recordId, fields: {} }, eventRevision)
}

export async function applyQuoteRecordFromFeishu(
  pool: Pool,
  config: AppConfig,
  record: BaseRecord,
  eventRevision?: string,
): Promise<QuoteInboundSyncResult> {
  const appToken = config.FEISHU_QUOTE_BASE_TOKEN
  const tableId = config.FEISHU_QUOTE_TABLE_ID
  if (!appToken || !tableId) throw new Error('feishu_quote_base_not_configured')
  const recordId = record.record_id
  if (!recordId) throw new Error('quote_feishu_record_missing')

  let fields = { ...(record.fields ?? {}) }
  let deletedInFeishu = text(fields.删除标记) === quoteDeleteMarker
  const incomingRevision = eventRevision?.trim() ? Number(eventRevision) : Number.NaN
  const client = await pool.connect()
  let creationLock: string | null = null
  let beforeCreationRead: Awaited<ReturnType<typeof quoteCreationReadState>> = null
  let discard = false
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [recordId])
    // Observe before the remote read: local saves do not take the delivery lock.
    const beforeRead = await client.query<{ version: number | string }>(
      'SELECT version FROM quotes WHERE feishu_record_id = $1', [recordId])
    const hintedOrigin = quoteCreationOriginId(fields)
    if (!hintedOrigin) fields = { ...((await getQuoteRecord(config, recordId)).fields ?? {}) }
    const originId = hintedOrigin ?? quoteCreationOriginId(fields)
    if (originId) {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [originId])
      creationLock = originId
      beforeCreationRead = await quoteCreationReadState(client, originId)
      // The prefetched callback can be older than an edit delivered while this lock waited.
      fields = { ...((await getQuoteRecord(config, recordId)).fields ?? {}) }
      const refreshedOrigin = quoteCreationOriginId(fields)
      const finalizedSource = text(fields.报价ID).trim() === recordId
        && (!beforeCreationRead || beforeCreationRead.feishu_record_id === recordId)
      if (refreshedOrigin !== originId && !finalizedSource) throw new Error('quote_creation_record_conflict')
    }
    deletedInFeishu = text(fields.删除标记) === quoteDeleteMarker
    await client.query('BEGIN')
    if (creationLock) {
      await linkQuoteCreationInbound(client, { quoteId: creationLock, recordId, appToken, tableId, fields })
    }
    const existing = await client.query<{ id: string; version: number; status: string; sync_status: string; payload: QuotePayload; last_seen_revision: number | null; owner_union_id: string | null; has_return_history: boolean; has_pending_product_write: boolean; has_pending_description_write: boolean; has_pending_status_write: boolean }>(
      `SELECT q.id, q.version, q.status, q.sync_status, q.payload, l.last_seen_revision,
              owner.feishu_union_id AS owner_union_id,
              ${quotePendingWriteSql('q.id', 'product')} AS has_pending_product_write,
              ${quotePendingWriteSql('q.id', 'description')} AS has_pending_description_write,
              ${quotePendingWriteSql('q.id', 'status')} AS has_pending_status_write,
              EXISTS (
                SELECT 1 FROM audit_logs a
                WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.return'
              ) AS has_return_history
       FROM quotes q
       LEFT JOIN feishu_record_links l ON l.entity_type = 'quote' AND l.entity_id = q.id
       LEFT JOIN users owner ON owner.id = q.owner_id
       WHERE q.feishu_record_id = $1
       FOR UPDATE OF q`,
      [recordId],
    )
    if (existing.rowCount && Number.isFinite(incomingRevision) && existing.rows[0].last_seen_revision != null && incomingRevision <= Number(existing.rows[0].last_seen_revision) && existing.rows[0].sync_status === 'synced') {
      const stale = existing.rows[0]
      if (stale.has_pending_product_write || stale.has_pending_description_write || stale.has_pending_status_write) {
        // Repair an old false-success flag without applying an already-seen
        // remote revision or changing the local business version/content.
        await client.query("UPDATE quotes SET sync_status = 'pending' WHERE id = $1", [stale.id])
        await client.query('COMMIT')
      } else await client.query('ROLLBACK')
      return { applied: false }
    }

    if (!existing.rowCount) {
      const quoteId = crypto.randomUUID()
      if (!text(fields.退回标记) && quoteStatus(fields) === 'returned') fields.退回标记 = quoteReturnMarker
      fields.报价ID = recordId
      fields.本地版本 = 1
      const payload = { source: { app_token: appToken, table_id: tableId, record_id: recordId }, fields }
      const inboundStatus = quoteStatus(fields)
      const reviewSubmittedAt = inboundStatus === 'business_confirmation' ? null : asIso(fields.业务提交时间)
      await client.query(
        `INSERT INTO quotes (id, feishu_record_id, status, payload, sync_status, deleted_at, review_submitted_at)
         VALUES ($1, $2, $3, $4, 'pending', CASE WHEN $5 THEN now() ELSE NULL END, $6)`,
        [quoteId, recordId, inboundStatus, payload, deletedInFeishu, reviewSubmittedAt],
      )
      await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, 1, $2)', [quoteId, payload])
      await client.query(
        `INSERT INTO feishu_record_links (entity_type, entity_id, app_token, table_id, record_id)
         VALUES ('quote', $1, $2, $3, $4)
         ON CONFLICT (app_token, table_id, record_id) DO UPDATE
         SET entity_id = EXCLUDED.entity_id, last_seen_revision = COALESCE($5, feishu_record_links.last_seen_revision), last_sync_error = NULL, updated_at = now()`,
         [quoteId, appToken, tableId, recordId, Number.isFinite(incomingRevision) ? incomingRevision : null],
      )
      // The first Feishu import is baseline synchronization, not a user action.
      // Notify only when an existing local record transitions to recognized.
      await syncRecognitionWatch(client, { quoteId, recordId, fields, deleted: deletedInFeishu })
      await client.query('COMMIT')
      try {
        await updateQuoteRecord(config, recordId, { 报价ID: recordId, 本地版本: 1 })
        await client.query(`UPDATE quotes SET sync_status = CASE WHEN ${quotePendingWriteSql('quotes.id')}
          THEN 'pending' ELSE 'synced' END WHERE id = $1 AND version = $2`, [quoteId, 1])
      } catch (error) {
        await client.query('UPDATE feishu_record_links SET last_sync_error = $2 WHERE entity_type = \'quote\' AND entity_id = $1', [quoteId, error instanceof Error ? error.message : String(error)])
        throw error
      }
      if (!deletedInFeishu) {
        await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({ recordId, localId: quoteId, tableId, action: 'created' })])
      }
      return { applied: true }
    }

    const quote = existing.rows[0]!
    const incomingStatus = quoteStatus(fields)
    const previousFields = quotePayloadFields(quote.payload)
    const productChangedDuringRead = (beforeRead.rows[0] && Number(beforeRead.rows[0].version) !== Number(quote.version))
      || (beforeCreationRead
        && (beforeCreationRead.has_pending_product_write || Number(beforeCreationRead.version) !== Number(quote.version)))
    const productWritePending = quote.has_pending_product_write || Boolean(productChangedDuringRead)
    const writePending = productWritePending || quote.has_pending_description_write || quote.has_pending_status_write
    if (productWritePending) keepPendingQuoteProductFields(fields, previousFields)
    else if (quote.has_pending_description_write && Object.hasOwn(previousFields, '产品描述')) fields.产品描述 = previousFields.产品描述
    const previousRecognitionStatus = text(previousFields.识别状态)
    if (!text(fields.识别状态) && previousRecognitionStatus === '识别中') {
      fields.识别状态 = previousFields.识别状态
    }
    if (text(fields.识别状态) === '识别中' && previousFields.识别开始时间 != null && (fields.识别开始时间 == null || fields.识别开始时间 === '')) {
      fields.识别开始时间 = previousFields.识别开始时间
    }
    const incomingRecognitionStatus = text(fields.识别状态)
    const incomingVersion = Number(text(fields.本地版本))
    if (quote.has_pending_status_write || (incomingStatus !== quote.status && (quote.status !== 'business_confirmation' || (Number.isFinite(incomingVersion) && incomingVersion <= Number(quote.version))))) {
      fields.业务状态 = [quoteStatusLabels[quote.status] ?? '业务确认']
    }
    if (previousRecognitionStatus === '识别成功' && incomingRecognitionStatus === '识别中') {
      fields.识别状态 = previousFields.识别状态
      if (previousFields.识别结果 != null && (fields.识别结果 == null || fields.识别结果 === '')) {
        fields.识别结果 = previousFields.识别结果
      }
      if (previousFields.识别完成时间 != null) fields.识别完成时间 = previousFields.识别完成时间
    }
    fields.产品图片 = shouldKeepLocalProductImages(quote.sync_status, previousFields.产品图片)
      ? previousFields.产品图片
      : mergeImages(previousFields.产品图片, fields.产品图片)
    fields.CAD图 = shouldKeepLocalProductImages(quote.sync_status, previousFields.CAD图)
      ? previousFields.CAD图
      : mergeImages(previousFields.CAD图, fields.CAD图)
    fields.报价ID = recordId
    const salesperson = preferPersonWithUnionId(fields.业务员, previousFields.业务员)
    if (salesperson != null) fields.业务员 = salesperson
    if (hasQuoteQuoter(previousFields.报价员)) {
      fields.报价员 = previousFields.报价员
    } else if (!hasQuoteQuoter(fields.报价员)) {
      const assigned = await client.query<{ union_id: string; name: string | null }>(
        `SELECT a.quoter_union_id AS union_id, u.name
         FROM quote_quoter_access a
         LEFT JOIN users u ON u.feishu_union_id = a.quoter_union_id
         WHERE a.quote_id = $1
         ORDER BY a.can_write DESC, a.is_original DESC, a.updated_at DESC
         LIMIT 1`,
        [quote.id],
      )
      const quoter = assigned.rows[0]
      if (quoter?.union_id) fields.报价员 = quoteQuoterField(quoter.union_id, quoter.name?.trim() || quoter.union_id)
    }
    const returnMarker = text(previousFields.退回标记) || text(fields.退回标记) || (quote.has_return_history || incomingStatus === 'returned' ? quoteReturnMarker : '')
    if (returnMarker) fields.退回标记 = returnMarker
    keepLocalQuotePricingFields(fields, previousFields)
    if (previousFields.SKU != null && !text(fields.SKU)) fields.SKU = previousFields.SKU
    if (text(previousFields.识别结果) && !text(fields.识别结果)) {
      fields.识别结果 = previousFields.识别结果
    }
    for (const key of ['倒模重量', '规格', '品质要求']) {
      if (Object.hasOwn(previousFields, key)) fields[key] = previousFields[key]
    }
    keepLocalLegacyQuoteFields(fields, previousFields)
    keepLocalKGoldPlainChainFields(fields, previousFields)
    applyRecognizedQuoteQuantity(fields)
    const version = Number(quote.version) + 1
    fields.本地版本 = version
    const payload = {
      source: { app_token: appToken, table_id: tableId, record_id: recordId },
      fields,
    }
    await client.query(`UPDATE quotes SET status = $2, version = $3, payload = $4, sync_status = $6, deleted_at = CASE WHEN $5 THEN COALESCE(deleted_at, now()) ELSE deleted_at END WHERE id = $1`, [quote.id, quoteStatus(fields), version, payload, deletedInFeishu, writePending ? 'pending' : 'synced'])
    await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)', [quote.id, version, payload])
    await client.query(`UPDATE feishu_record_links SET last_seen_revision = COALESCE($2, last_seen_revision), last_event_at = now(), last_sync_error = NULL WHERE entity_type = 'quote' AND entity_id = $1`, [quote.id, Number.isFinite(incomingRevision) ? incomingRevision : null])
    if (
      previousRecognitionStatus !== '识别成功'
      && incomingRecognitionStatus === '识别成功'
    ) {
      const recognitionFields = personUnionId(fields.业务员)
        ? fields
        : { ...fields, 业务员: previousFields.业务员 }
      await enqueueRecognitionSuccessNotification(client, config, quote.id, recordId, recognitionFields, version, quote.owner_union_id)
    }
    await syncRecognitionWatch(client, { quoteId: quote.id, recordId, fields, deleted: deletedInFeishu })
    await client.query('COMMIT')
    if (quote.sync_status === 'pending' && !writePending) {
      try {
        await updateQuoteRecord(config, recordId, { 报价ID: recordId, 本地版本: version })
        await client.query(`UPDATE quotes SET sync_status = CASE WHEN ${quotePendingWriteSql('quotes.id')}
          THEN 'pending' ELSE 'synced' END WHERE id = $1 AND version = $2`, [quote.id, version])
      } catch (error) {
        await client.query("UPDATE quotes SET sync_status = 'pending' WHERE id = $1", [quote.id])
        await client.query('UPDATE feishu_record_links SET last_sync_error = $2 WHERE entity_type = \'quote\' AND entity_id = $1', [quote.id, error instanceof Error ? error.message : String(error)])
        throw error
      }
    }
    await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({ recordId, localId: quote.id, tableId, action: deletedInFeishu ? 'deleted' : 'updated' })])
    return { applied: true }
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally {
    if (creationLock) await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [creationLock]).catch(() => { discard = true })
    await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [recordId]).catch(() => { discard = true })
    client.release(discard)
  }
}
