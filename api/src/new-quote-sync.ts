import crypto from 'node:crypto'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { readNewQuoteRecord } from './feishu-new-quote-read.js'
import { applyDesignDevInboundSeed, insertDesignDevSupplierNote, loadDesignDevOrderSeed } from './design-dev-inbound.js'
import { enqueueJob } from './job-enqueue.js'
import { CONTRACT_WORKSPACE_ENTERED_AT_FIELD, inboundFieldEmpty, isFollowerLaborResubmit, mergeInboundNewQuotePayload, pickInboundColumn } from './labor-fields.js'
import { linkedProductionRecordId, newQuoteFormulaFieldsPending } from './new-quote-create.js'
import { laborNoteDisplayPerson, payloadFields } from './new-quote-fields.js'
import { insertNewQuoteFieldUpdate } from './labor-outbox.js'
import { productionPayloadSkipsLabor, resolveSkipLaborInbound, skipLaborFeishuFields } from './production-order-skip-labor.js'
import { personUnionId } from './quote-store-records.js'
import { laborRequirementsSnapshot } from './labor-requirements.js'
import { applyDesignSampleLaborMatch, copyDesignSampleLaborDetails, findLatestDesignSampleLabor, matchedSupplierName } from './design-sample-labor-match.js'

export const NEW_QUOTE_FORMULA_REFRESH_DELAY_MS = 120_000

type SyncAction = 'changed' | 'deleted'

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ') || null
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return text(item.text) ?? text(item.name) ?? text(item.value)
  }
  return null
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Number(text(value))
  return Number.isFinite(parsed) ? parsed : null
}

function effectiveQuoter(fields: Record<string, unknown>) {
  const primary = personUnionId(fields.报价员)
  const backup = personUnionId(fields.备份报价员)
  return { primary, backup, effective: primary ?? backup }
}

export async function syncNewQuoteFromFeishu(
  pool: Pool,
  config: AppConfig,
  recordId: string,
  eventRevision?: string,
  action: SyncAction = 'changed',
) {
  const baseToken = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
  const tableId = config.FEISHU_NEW_QUOTE_TABLE_ID
  if (!baseToken || !tableId) throw new Error('feishu_new_quote_base_not_configured')

  const client = await pool.connect()
  let locked = false
  let discard = false
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [`new_quote:${baseToken}:${tableId}:${recordId}`])
    locked = true
    const record = action === 'deleted' ? null : await readNewQuoteRecord(config, baseToken, tableId, recordId)
    const fields = record?.fields ?? {}
    const revision = eventRevision?.trim() && /^\d+$/.test(eventRevision.trim()) ? Number(eventRevision) : null
    const quoter = effectiveQuoter(fields)
    const laborStatus = text(fields.确认工费状态)
    const contractStatus = text(fields.合同状态)
    const supplierName = text(fields.供应商) ?? ''
    const purchaser = personUnionId(fields.采购员)
    const productionRecordId = linkedProductionRecordId(fields)
    const payload = { source: { app_token: baseToken, table_id: tableId, record_id: recordId }, fields }
    await client.query('BEGIN')
    const existing = await client.query<{
      id: string
      source_revision: number | null
      payload: unknown
      sync_status: string | null
      source_production_quote_id: string | null
      labor_status: string | null
      labor_type: string | null
      contract_status: string | null
      final_amount: string | number | null
      supplier_name: string | null
      deleted_at: Date | null
    }>(
      `SELECT pq.id, pq.source_revision, pq.payload, pq.sync_status, pq.source_production_quote_id,
              pq.labor_status, pq.labor_type, pq.contract_status, pq.final_amount, pq.supplier_name, pq.deleted_at
         FROM production_quotes pq
         LEFT JOIN feishu_record_links link
           ON link.app_token = $1 AND link.table_id = $2 AND link.record_id = $3
        WHERE pq.feishu_record_id = $3
          AND ((link.entity_type = 'new_quote_source' AND link.entity_id = pq.id)
            OR (link.id IS NULL AND pq.source_base_token = $1 AND pq.source_table_id = $2))
        FOR UPDATE OF pq`,
      [baseToken, tableId, recordId],
    )
    if (existing.rowCount && revision !== null && existing.rows[0].source_revision !== null && revision <= Number(existing.rows[0].source_revision)) {
      await client.query('ROLLBACK')
      return existing.rows[0].id
    }

    const deleted = action === 'deleted'
    const quoteId = existing.rows[0]?.id ?? crypto.randomUUID()
    const existingRow = existing.rows[0]
    const localPending = existingRow?.sync_status === 'pending'
    const followerResubmit = isFollowerLaborResubmit(existingRow?.labor_status, laborStatus)
    const inboundPending = localPending && !followerResubmit
    const increaseLabor = Boolean(existingRow?.source_production_quote_id)
    const designDevSeed = existingRow ? null : await loadDesignDevOrderSeed(client, productionRecordId)
    const productionOrder = productionRecordId
      ? await client.query<{ sku: string | null; order_type: string | null; salesperson_union_id: string | null; payload: unknown }>(
        `SELECT sku, order_type, salesperson_union_id, payload FROM production_orders WHERE feishu_record_id = $1 AND deleted_at IS NULL LIMIT 1`,
        [productionRecordId],
      )
      : { rows: [] }
    const mergedPayload = mergeInboundNewQuotePayload(existingRow?.payload, payload, {
      localPending: inboundPending, increaseLabor, localLaborStatus: existingRow?.labor_status,
    })
    const savedSourceValue = existingRow?.payload && typeof existingRow.payload === 'object'
      ? (existingRow.payload as { source?: unknown }).source : undefined
    const savedSource = savedSourceValue && typeof savedSourceValue === 'object' && !Array.isArray(savedSourceValue)
      ? savedSourceValue as Record<string, unknown> : {}
    mergedPayload.source = { ...savedSource, ...payload.source }
    const savedSampleMatch = savedSource?.design_sample_match
    if (savedSampleMatch) {
      mergedPayload.fields = applyDesignSampleLaborMatch(mergedPayload.fields, { fields: payloadFields(existingRow?.payload) })
      mergedPayload.source = { ...savedSource, ...payload.source, design_sample_match: savedSampleMatch }
    }
    if (designDevSeed) {
      const mergedRecord = mergedPayload as { fields?: Record<string, unknown> }
      mergedRecord.fields = applyDesignDevInboundSeed(mergedRecord.fields ?? {}, designDevSeed)
    }
    let sampleMatch = null
    if (!existingRow && !deleted) {
      const order = productionOrder.rows[0]
      const orderPayload = order?.payload && typeof order.payload === 'object' ? order.payload as Record<string, unknown> : {}
      sampleMatch = await findLatestDesignSampleLabor(client, {
        sku: text(payloadFields(mergedPayload).SKU) ?? text(orderPayload.followerSku) ?? order?.sku ?? null,
        salespersonUnionId: personUnionId(payloadFields(mergedPayload).业务员) ?? order?.salesperson_union_id ?? null,
        orderType: inboundFieldEmpty(payloadFields(mergedPayload).订单类型) ? order?.order_type ?? orderPayload.orderType : payloadFields(mergedPayload).订单类型,
        material: text(payloadFields(mergedPayload).材质) ?? text(orderPayload.material),
      })
      if (sampleMatch) {
        const matched = mergedPayload as { fields?: Record<string, unknown>; source?: Record<string, unknown> }
        matched.fields = applyDesignSampleLaborMatch(payloadFields(mergedPayload), sampleMatch)
        matched.source = {
          ...(matched.source ?? {}),
          design_sample_match: {
            labor_id: sampleMatch.sampleLaborId,
            production_quote_id: sampleMatch.sampleProductionQuoteId,
            approved_at: sampleMatch.approvedAt,
          },
        }
      }
    }
    const inboundLaborType = laborType(fields)
    let nextLaborStatus = pickInboundColumn({
      localPending: inboundPending,
      increaseLabor,
      localValue: existingRow?.labor_status ?? undefined,
      inboundValue: laborStatus ?? '报价处理',
      inboundEmpty: inboundFieldEmpty(laborStatus),
    }) ?? '报价处理'
    const nextLaborType = pickInboundColumn({
      localPending: inboundPending,
      increaseLabor,
      localValue: existingRow?.labor_type ?? undefined,
      inboundValue: inboundLaborType,
      inboundEmpty: inboundFieldEmpty(inboundLaborType),
    })
    let nextContractStatus = pickInboundColumn({
      localPending: inboundPending,
      increaseLabor,
      localValue: existingRow?.contract_status ?? undefined,
      inboundValue: contractStatus,
      inboundEmpty: inboundFieldEmpty(contractStatus),
    }) ?? '未下发'
    let nextSupplierName = pickInboundColumn({
      localPending: inboundPending,
      increaseLabor,
      localValue: existingRow?.supplier_name ?? undefined,
      inboundValue: supplierName,
      inboundEmpty: inboundFieldEmpty(supplierName),
    }) ?? ''
    const inboundAmount = numeric(fields.工费)
    let nextFinalAmount = pickInboundColumn({
      localPending: inboundPending,
      increaseLabor,
      localValue: existingRow?.final_amount == null ? undefined : Number(existingRow.final_amount),
      inboundValue: inboundAmount,
      inboundEmpty: inboundAmount == null,
    })
    if (sampleMatch) {
      nextSupplierName = matchedSupplierName(payloadFields(mergedPayload), nextSupplierName)
      nextFinalAmount = sampleMatch.finalAmount == null ? nextFinalAmount : Number(sampleMatch.finalAmount)
    } else if (savedSampleMatch) {
      nextSupplierName = existingRow?.supplier_name ?? nextSupplierName
      nextFinalAmount = existingRow?.final_amount == null ? nextFinalAmount : Number(existingRow.final_amount)
    }
    let nextSyncStatus = inboundPending ? 'pending' : 'synced'
    const skipResolved = resolveSkipLaborInbound({
      skip: productionPayloadSkipsLabor(productionOrder.rows[0]?.payload),
      existingLaborStatus: existingRow?.labor_status,
      inboundLaborStatus: laborStatus,
      existingContractStatus: existingRow?.contract_status,
      inboundContractStatus: contractStatus,
    })
    if (skipResolved) {
      nextLaborStatus = skipResolved.laborStatus
      nextContractStatus = skipResolved.contractStatus
      if (skipResolved.writeBack) {
        nextSyncStatus = 'pending'
        const mergedRecord = mergedPayload as { fields?: Record<string, unknown> }
        mergedRecord.fields = { ...(mergedRecord.fields ?? {}), ...skipLaborFeishuFields(skipResolved.contractStatus) }
      }
    }
    if (nextLaborStatus === '审核通过' && existingRow?.labor_status !== '审核通过') {
      mergedPayload.fields.生产要求 = await laborRequirementsSnapshot(client, mergedPayload.fields)
    }
    const wasInContract = existingRow?.labor_status === '审核通过'
      || (existingRow?.labor_status === '老板审核' && existingRow.contract_status === '已撤回')
    const isInContract = nextLaborStatus === '审核通过' || (nextLaborStatus === '老板审核' && nextContractStatus === '已撤回')
    if (!deleted && isInContract && (!wasInContract || existingRow?.deleted_at
      || (nextLaborStatus === '审核通过' && existingRow?.labor_status !== '审核通过'))) {
      mergedPayload.fields[CONTRACT_WORKSPACE_ENTERED_AT_FIELD] = Date.now()
    }
    await client.query(
      `INSERT INTO production_quotes
        (id, source_base_token, source_table_id, feishu_record_id, production_record_id,
         status, labor_type, labor_status, contract_status, primary_quoter_union_id,
         backup_quoter_union_id, effective_quoter_union_id, purchaser_union_id,
         supplier_name, final_amount, payload, source_revision, sync_status,
         last_event_at, last_sync_error, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, now(), NULL, $19)
       ON CONFLICT (id) DO UPDATE SET
         production_record_id = EXCLUDED.production_record_id,
         status = EXCLUDED.status, labor_type = EXCLUDED.labor_type,
         labor_status = EXCLUDED.labor_status, contract_status = EXCLUDED.contract_status,
         primary_quoter_union_id = EXCLUDED.primary_quoter_union_id,
         backup_quoter_union_id = EXCLUDED.backup_quoter_union_id,
         effective_quoter_union_id = EXCLUDED.effective_quoter_union_id,
         purchaser_union_id = EXCLUDED.purchaser_union_id, supplier_name = EXCLUDED.supplier_name,
         final_amount = EXCLUDED.final_amount, payload = EXCLUDED.payload,
         source_revision = COALESCE(EXCLUDED.source_revision, production_quotes.source_revision),
         sync_status = EXCLUDED.sync_status, last_event_at = now(), last_sync_error = NULL,
         deleted_at = EXCLUDED.deleted_at`,
      [quoteId, baseToken, tableId, recordId, productionRecordId, nextLaborStatus, nextLaborType, nextLaborStatus,
        nextContractStatus, quoter.primary, quoter.backup, quoter.effective, purchaser, nextSupplierName,
        nextFinalAmount, mergedPayload, revision, nextSyncStatus, deleted ? new Date() : null],
    )

    await client.query(
      `INSERT INTO feishu_record_links (entity_type, entity_id, app_token, table_id, record_id, last_seen_revision, last_event_at, last_sync_error)
       VALUES ('new_quote_source', $1, $2, $3, $4, $5, now(), NULL)
       ON CONFLICT (app_token, table_id, record_id) DO UPDATE SET entity_type = 'new_quote_source', entity_id = EXCLUDED.entity_id,
         last_seen_revision = COALESCE(EXCLUDED.last_seen_revision, feishu_record_links.last_seen_revision), last_event_at = now(), last_sync_error = NULL`,
      [quoteId, baseToken, tableId, recordId, revision],
    )

    if (!deleted) {
      const ownerIds = await client.query<{ id: string; feishu_union_id: string }>(
        `SELECT id, feishu_union_id
           FROM users
          WHERE is_active = true AND feishu_union_id = ANY($1::text[])`,
        [[quoter.effective, purchaser].filter((value): value is string => Boolean(value))],
      )
      const ownerIdByUnion = new Map(ownerIds.rows.map((row) => [row.feishu_union_id, row.id]))
      const laborExisting = await client.query<{ sync_status: string | null }>(
        'SELECT sync_status FROM labor_fee_confirmations WHERE production_quote_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [quoteId],
      )
      const contractExisting = await client.query<{ sync_status: string | null }>(
        'SELECT sync_status FROM supplier_contracts WHERE production_quote_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [quoteId],
      )
      const laborSyncStatus = inboundPending || skipResolved?.writeBack || (!followerResubmit && laborExisting.rows[0]?.sync_status === 'pending') ? 'pending' : 'synced'
      const contractSyncStatus = inboundPending || skipResolved?.writeBack || contractExisting.rows[0]?.sync_status === 'pending' ? 'pending' : 'synced'
      const snapshotFields = payloadFields(mergedPayload)
      await client.query(
        `INSERT INTO labor_fee_confirmations (production_quote_id, status, owner_id, final_amount, final_price, snapshot, source_revision, sync_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (production_quote_id) WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL DO UPDATE SET
           status = EXCLUDED.status, owner_id = EXCLUDED.owner_id, final_amount = EXCLUDED.final_amount,
           snapshot = EXCLUDED.snapshot, source_revision = COALESCE(EXCLUDED.source_revision, labor_fee_confirmations.source_revision), sync_status = EXCLUDED.sync_status`,
        [quoteId, nextLaborStatus, quoter.effective ? ownerIdByUnion.get(quoter.effective) ?? null : null, nextFinalAmount, sampleMatch?.finalPrice ?? designDevSeed?.unitPrice ?? null, JSON.stringify({ fields: snapshotFields }), revision, laborSyncStatus],
      )
      const labor = await client.query<{ id: string }>('SELECT id FROM labor_fee_confirmations WHERE production_quote_id = $1 AND deleted_at IS NULL', [quoteId])
      const laborId = labor.rows[0]?.id
      if (laborId) {
        if (sampleMatch) {
          await client.query('UPDATE labor_fee_confirmations SET final_plate_fee = $2 WHERE id = $1', [laborId, sampleMatch.finalPlateFee])
          await copyDesignSampleLaborDetails(client, laborId, sampleMatch)
        }
        const relatedId = text(fields.关联报价ID)
        let relatedFields: Record<string, unknown> = {}
        if (relatedId) {
          const quote = await client.query<{ payload: unknown }>('SELECT payload FROM quotes WHERE deleted_at IS NULL AND feishu_record_id = $1 LIMIT 1', [relatedId])
          relatedFields = payloadFields(quote.rows[0]?.payload)
        }
        const notes = [
          { key: 'business_note', body: text(fields.业务备注), type: 'business_note', fallback: '业务员' },
          { key: 'follower_note', body: text(fields.跟单备注), type: 'follower_note', fallback: '跟单员' },
        ] as const
        for (const note of notes) if (note.body) {
          const person = laborNoteDisplayPerson(note.type, note.key, fields, relatedFields)
          await client.query(
            `INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, source_key)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (labor_fee_confirmation_id, source_key)
             WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO UPDATE SET
               author_union_id = EXCLUDED.author_union_id, author_name = EXCLUDED.author_name, body = EXCLUDED.body`,
            [laborId, person?.unionId ?? '', person?.name ?? note.fallback, note.body, note.type, note.key],
          )
        }
        await insertDesignDevSupplierNote(client, laborId, designDevSeed)
      }
      await client.query(
        `INSERT INTO supplier_contracts (production_quote_id, status, supplier_name, owner_id, final_amount, payload, source_revision, sync_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (production_quote_id) WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL DO UPDATE SET
           status = EXCLUDED.status, supplier_name = EXCLUDED.supplier_name, owner_id = EXCLUDED.owner_id,
           final_amount = EXCLUDED.final_amount, payload = EXCLUDED.payload,
           source_revision = COALESCE(EXCLUDED.source_revision, supplier_contracts.source_revision), sync_status = EXCLUDED.sync_status`,
        [quoteId, nextContractStatus ?? '未下发', nextSupplierName, purchaser ? ownerIdByUnion.get(purchaser) ?? null : null, nextFinalAmount, JSON.stringify({ fields: snapshotFields }), revision, contractSyncStatus],
      )
      if (skipResolved?.writeBack) {
        await insertNewQuoteFieldUpdate(client, {
          laborId: laborId ?? null,
          productionQuoteId: quoteId,
          recordId,
          fields: skipLaborFeishuFields(skipResolved.contractStatus),
        })
      }
      if (newQuoteFormulaFieldsPending(fields)) {
        await enqueueJob(client, 'feishu.new_quote.sync', {
          tableId,
          recordId,
          action: 'changed',
          reason: 'formula_refresh',
        }, {
          availableAt: new Date(Date.now() + NEW_QUOTE_FORMULA_REFRESH_DELAY_MS),
          idempotencyKey: `feishu.new_quote.sync:formula_refresh:${recordId}`,
        })
      }
    } else {
      await client.query(`UPDATE labor_fee_confirmations SET deleted_at = COALESCE(deleted_at, now()), sync_status = 'synced' WHERE production_quote_id = $1`, [quoteId])
      await client.query(`UPDATE supplier_contracts SET deleted_at = COALESCE(deleted_at, now()), sync_status = 'synced' WHERE production_quote_id = $1`, [quoteId])
    }
    await client.query('COMMIT')
    return quoteId
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    if (locked) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [`new_quote:${baseToken}:${tableId}:${recordId}`]) }
      catch { discard = true }
    }
    client.release(discard)
  }
}

function laborType(fields: Record<string, unknown>) {
  return text(fields.工费类型)
}
