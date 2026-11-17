import { businessRecordIdSql } from './business-record-ids.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { legacyQuoteFeishuWriteFields } from '../../shared/legacy-quote.js'
import { createQuoteRecord, findQuoteRecordByLocalId, markQuoteRecordDeleted, updateQuoteRecord, uploadBitableImage, type BaseImage, type QuoteCreateExtraFields } from './feishu-base.js'
import { resolveQuoteImageFileTokens } from './quote-image-write.js'
import { parseQuotePayload, quotePayloadFields, quoteShouldTriggerRecognition, type QuotePayload } from './quote-payload.js'
import { attachQuoteCreateFollowup, bindCreatedQuoteRecord, completeQuoteCreateOutbox } from './quote-save-records.js'
import { applyUploadedImageTokens, normalizeQuoteImageMetadata, text } from './quote-store-formatters.js'
import { personName, personUnionId, personUnionIdSql, quoteReturnMarker, quoteStatusLabels, quoteStatusSyncFields } from './quote-store-records.js'


export function quoteCreateFeishuExtraFields(fields: Record<string, unknown>): QuoteCreateExtraFields {
  const extras: QuoteCreateExtraFields = {}
  const recognitionResult = typeof fields.识别结果 === 'string' ? fields.识别结果.trim() : ''
  if (recognitionResult) extras.识别结果 = recognitionResult
  const recognitionStatus = typeof fields.识别状态 === 'string' ? fields.识别状态.trim() : ''
  if (recognitionStatus) extras.识别状态 = recognitionStatus
  const businessStatus = typeof fields.业务状态 === 'string' ? fields.业务状态.trim() : ''
  if (businessStatus) extras.业务状态 = businessStatus
  const quoterId = personUnionId(fields.报价员)
  if (quoterId) extras.报价员 = [{ id: quoterId }]
  return extras
}

async function completeQuoteCreation(
  client: PoolClient,
  input: { quoteId: string; recordId: string; tableId: string; outboxId?: string; action: 'created' | 'updated' | 'deleted' },
) {
  await client.query('BEGIN')
  await completeQuoteCreateOutbox(client, input.quoteId, input.outboxId)
  await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({
    recordId: input.recordId, localId: input.quoteId, tableId: input.tableId, action: input.action,
  })])
  await client.query('COMMIT')
}


export async function pushLocalQuoteToFeishu(pool: Pool, config: AppConfig, quoteId: string, outboxId?: string) {
  const { FEISHU_QUOTE_BASE_TOKEN: appToken, FEISHU_QUOTE_TABLE_ID: tableId } = config
  if (!appToken || !tableId) throw new Error('feishu_quote_base_not_configured')

  const client = await pool.connect()
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [quoteId])
    await client.query('BEGIN')
    const existing = await client.query<{
      id: string
      payload: QuotePayload
      feishu_record_id: string | null
      sync_status: string
      version: number | string
      deleted_at: Date | string | null
    }>(
      `SELECT id, payload, feishu_record_id, sync_status, version, deleted_at FROM quotes WHERE id = $1 FOR UPDATE`,
      [quoteId],
    )
    if (!existing.rowCount) throw new Error('quote_not_found')
    const quote = existing.rows[0]!
    const deletedRemote = quote.deleted_at && !quote.feishu_record_id
      ? await findQuoteRecordByLocalId(config, quoteId) : null
    if (quote.deleted_at && !quote.feishu_record_id && !deletedRemote) {
      await completeQuoteCreateOutbox(client, quoteId, outboxId)
      await client.query('COMMIT')
      return null
    }
    if (quote.feishu_record_id) {
      if (quote.deleted_at) {
        await client.query('COMMIT')
        await markQuoteRecordDeleted(config, quote.feishu_record_id)
        await completeQuoteCreation(client, { quoteId, recordId: quote.feishu_record_id, tableId, outboxId, action: 'deleted' })
        return quote.feishu_record_id
      }
      await attachQuoteCreateFollowup(client, {
        quoteId,
        recordId: quote.feishu_record_id,
        payload: quote.payload,
      })
      await client.query('COMMIT')
      await updateQuoteRecord(config, quote.feishu_record_id, {
        报价ID: quote.feishu_record_id,
        本地版本: Number(quote.version),
      })
      await completeQuoteCreation(client, { quoteId, recordId: quote.feishu_record_id, tableId, outboxId, action: 'updated' })
      return quote.feishu_record_id
    }

    const fields = quotePayloadFields(quote.payload)
    const images = normalizeQuoteImageMetadata(fields.产品图片)
    await client.query("UPDATE quotes SET sync_status = 'running' WHERE id = $1", [quoteId])
    await client.query('COMMIT')

    const salespersonId = personUnionId(fields.业务员)
    const salesperson = salespersonId
      ? { id: salespersonId, name: personName(fields.业务员) ?? '', idType: 'union_id' as const }
      : null
    const triggerRecognition = quoteShouldTriggerRecognition(fields)
    const legacyFields = legacyQuoteFeishuWriteFields(fields)
    const extraFields = quoteCreateFeishuExtraFields(fields)

    const localVersion = Number(quote.version ?? 1) + 1
    const already = deletedRemote ?? await findQuoteRecordByLocalId(config, quoteId)
    let recordId: string
    let fileTokens: string[] = []
    if (already?.record_id) {
      recordId = already.record_id
    } else {
      const buffers: BaseImage[] = []
      for (const image of images) {
        const assetId = String(image.asset_id ?? '')
        if (!assetId) throw new Error('quote_asset_missing')
        const asset = await client.query<{ storage_path: string; original_name: string; content_type: string | null }>(
          `SELECT storage_path, original_name, content_type FROM file_assets WHERE id = $1 AND deleted_at IS NULL`,
          [assetId],
        )
        if (!asset.rowCount) throw new Error('quote_asset_missing')
        const file = asset.rows[0]!
        buffers.push({
          filename: file.original_name,
          mimetype: file.content_type || 'application/octet-stream',
          buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, file.storage_path)),
        })
      }
      const created = await createQuoteRecord(config, {
        description: String(fields.产品描述 ?? ''),
        material: String(fields.材质 ?? ''),
        style: String(fields.款式 ?? ''),
        customer: String(fields.客户名称 ?? ''),
        images: buffers,
        triggerRecognition,
        legacySystemId: legacyFields.旧系统ID,
        legacyQuoteDetails: legacyFields.旧报价明细,
        extraFields,
      }, quoteId, salesperson, localVersion)
      recordId = created.recordId
      fileTokens = created.fileTokens
    }

    await client.query('BEGIN')
    if (already?.record_id && !quote.deleted_at) {
      // Recovery may include edits saved after the failed attempt, before this retry.
      await client.query("UPDATE quotes SET sync_status = 'pending' WHERE id = $1", [quoteId])
    }
    const bound = await bindCreatedQuoteRecord(client, {
      quoteId,
      recordId,
      appToken,
      tableId,
      outboxId,
      originalVersion: Number(quote.version ?? 1),
      originalImages: images,
      fileTokens,
    })
    await client.query('COMMIT')
    if (bound.deleted) {
      await markQuoteRecordDeleted(config, recordId)
      await completeQuoteCreation(client, { quoteId, recordId, tableId, outboxId, action: 'deleted' })
      return recordId
    }
    // Keep the local tracking ID searchable until the durable binding has committed.
    await updateQuoteRecord(config, recordId, {
      报价ID: recordId,
      本地版本: Number(bound.payload.fields.本地版本),
    })
    await completeQuoteCreation(client, { quoteId, recordId, tableId, outboxId, action: 'created' })
    return recordId
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    await client.query("UPDATE quotes SET sync_status = 'pending' WHERE id = $1 AND feishu_record_id IS NULL", [quoteId]).catch(() => undefined)
    throw error
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [quoteId]).catch(() => undefined)
    client.release()
  }
}


export async function getQuoteByIdOrFeishu(pool: Pick<Pool, 'query'>, id: string, options?: { includeDeleted?: boolean }) {
  const deletedClause = options?.includeDeleted ? '' : 'q.deleted_at IS NULL AND '
  const result = await pool.query(
    `SELECT q.id, q.owner_id, q.feishu_record_id, q.status, q.payload, q.updated_at, q.created_at, q.review_submitted_at, q.urgent_at, q.final_amount, q.version, q.deleted_at, ${businessRecordIdSql('quotation', 'q.id')} AS business_id,
            u.feishu_union_id AS salesperson_union_id, u.name AS salesperson_user_name, u.avatar_url AS salesperson_avatar_url,
            quoter_user.feishu_union_id AS quoter_union_id, quoter_user.name AS quoter_user_name, quoter_user.avatar_url AS quoter_avatar_url
     FROM quotes q
     LEFT JOIN LATERAL (
       SELECT u.feishu_union_id, u.name, u.avatar_url
       FROM users u
       WHERE u.feishu_union_id = ${personUnionIdSql('业务员')}
          OR u.name = q.payload #>> '{fields,业务员,0,name}'
       ORDER BY (u.feishu_union_id = q.payload #>> '{fields,业务员,0,union_id}') DESC
       LIMIT 1
     ) u ON true
     LEFT JOIN LATERAL (
       SELECT u.feishu_union_id, u.name, u.avatar_url
       FROM users u
       WHERE u.feishu_union_id = ${personUnionIdSql('报价员')}
          OR u.name = q.payload #>> '{fields,报价员,0,name}'
       ORDER BY (u.feishu_union_id = q.payload #>> '{fields,报价员,0,union_id}') DESC
       LIMIT 1
     ) quoter_user ON true
     WHERE ${deletedClause}(q.id::text = $1 OR q.feishu_record_id = $1 OR ${businessRecordIdSql('quotation', 'q.id')} = $1)
     ORDER BY (q.deleted_at IS NULL) DESC
     LIMIT 1`,
    [id],
  )
  return result.rows[0] ?? null
}


export async function updateLocalQuoteFieldsInFeishu(pool: Pool, config: AppConfig, quoteId: string, options?: { syncProductImages?: boolean }) {
  const { FEISHU_QUOTE_BASE_TOKEN: appToken } = config
  if (!appToken) throw new Error('feishu_quote_base_not_configured')
  const result = await pool.query<{ feishu_record_id: string | null; payload: QuotePayload; version: number }>(
    'SELECT feishu_record_id, payload, version FROM quotes WHERE id = $1 AND deleted_at IS NULL',
    [quoteId],
  )
  const quote = result.rows[0]
  if (!quote) throw new Error('quote_not_found')
  if (!quote.feishu_record_id) throw new Error('quote_feishu_record_missing')
  const fields = quotePayloadFields(quote.payload)
  const currentImages = normalizeQuoteImageMetadata(fields.产品图片)
  const updateFields: Record<string, unknown> = {
    产品描述: String(fields.产品描述 ?? ''),
    客户名称: fields.客户名称 ?? '',
    材质: text(fields.材质),
    款式: text(fields.款式),
    识别结果: String(fields.识别结果 ?? ''),
    报价ID: quote.feishu_record_id,
    本地版本: Number(quote.version),
    ...legacyQuoteFeishuWriteFields(fields),
  }
  let nextImages = currentImages
  const needsImageUpload = currentImages.some((image) => !text(image.file_token) && Boolean(text(image.asset_id)))
  if (currentImages.length && (options?.syncProductImages || needsImageUpload)) {
    const resolved = await resolveQuoteImageFileTokens(
      currentImages,
      async (assetId) => readLocalQuoteAsset(pool, config, quoteId, assetId),
      async (image) => uploadBitableImage(config, image, appToken),
    )
    nextImages = resolved.images
    updateFields.产品图片 = resolved.tokens.map((file_token) => ({ file_token }))
  }
  await updateQuoteRecord(config, quote.feishu_record_id, updateFields)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const latest = await client.query<{ payload: QuotePayload; version: number }>(
      'SELECT payload, version FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [quoteId],
    )
    const current = latest.rows[0]
    if (!current) {
      await client.query('ROLLBACK')
      return quote.feishu_record_id
    }
    const currentPayload = parseQuotePayload(current.payload)
    const currentFields = quotePayloadFields(currentPayload)
    currentPayload.fields = {
      ...currentFields,
      产品图片: applyUploadedImageTokens(currentFields.产品图片, nextImages),
      报价ID: quote.feishu_record_id,
      本地版本: Number(current.version),
    }
    await client.query("UPDATE quotes SET payload = $2, sync_status = 'synced' WHERE id = $1", [quoteId, currentPayload])
    await client.query('COMMIT')
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally {
    client.release()
  }
  return quote.feishu_record_id
}


export async function updateLocalQuoteStatusInFeishu(pool: Pool, config: AppConfig, quoteId: string) {
  const result = await pool.query<{ feishu_record_id: string | null; status: string; version: number; payload: { fields?: Record<string, unknown> } | null; has_return_history: boolean }>(
    `SELECT feishu_record_id, status, version, payload,
            EXISTS (
              SELECT 1 FROM audit_logs a
              WHERE a.entity_type = 'quote' AND a.entity_id = quotes.id AND a.action = 'quote.return'
            ) AS has_return_history
     FROM quotes WHERE id = $1 AND deleted_at IS NULL`, [quoteId],
  )
  const quote = result.rows[0]
  if (!quote) throw new Error('quote_not_found')
  if (!quote.feishu_record_id) throw new Error('quote_feishu_record_missing')
  const label = quoteStatusLabels[quote.status]
  if (!label) throw new Error('quote_status_invalid')
  const fields = quotePayloadFields(quote.payload)
  const payload = quote.has_return_history && !text(fields.退回标记)
    ? { fields: { ...fields, 退回标记: quoteReturnMarker } }
    : quote.payload
  await updateQuoteRecord(config, quote.feishu_record_id, quoteStatusSyncFields({ ...quote, payload }, quote.feishu_record_id))
  await pool.query('UPDATE quotes SET sync_status = \'synced\' WHERE id = $1', [quoteId])
  return quote.feishu_record_id
}


export async function readLocalQuoteAsset(
  pool: Pool, config: AppConfig, quoteId: string, assetId: string,
  knownQuote?: { id: string; payload: unknown },
) {
  const quote = knownQuote?.id === quoteId ? knownQuote : await getQuoteByIdOrFeishu(pool, quoteId)
  if (!quote) return null
  const fields = quotePayloadFields(quote.payload)
  const imageList = [...normalizeQuoteImageMetadata(fields.产品图片), ...normalizeQuoteImageMetadata(fields.CAD图)]
  if (!imageList.some((image) => image.asset_id === assetId)) return null
  const asset = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
    `SELECT storage_path, content_type, original_name FROM file_assets WHERE id = $1 AND deleted_at IS NULL`,
    [assetId],
  )
  if (!asset.rowCount) return null
  const file = asset.rows[0]!
  try {
    return {
      buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, file.storage_path)),
      contentType: file.content_type || 'application/octet-stream',
      filename: file.original_name,
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}
