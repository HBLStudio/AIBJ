import type { FastifyInstance } from 'fastify'
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import { lockProductionLaborOrder, syncProductionLaborSupplier } from './production-labor-entry.js'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { jsonbParam } from '../../shared/json.js'
import { contractStatusAfterFinalAmountChange, laborEditAllowed, laborFieldsSaveAllowed } from '../../shared/labor-actions.js'
import { calculateQuoteCost, normalizeQuoteCalculationRows, quoteCostFieldsWithDerivedWeight, validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { getSessionUser } from './feishu-auth.js'
import { LABOR_EDITABLE_FIELDS } from './labor-fields.js'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'
import { moneyText, parseLaborConfirmationAmounts, splitLaborSaveFields } from './labor-money.js'
import { laborActionLabels, laborEntityUrl, notifyLaborResult } from './labor-notifications.js'
import { insertLaborFeishuUpdate } from './labor-outbox.js'
import { laborSpecFields, withSemiFinishedWeightPayload } from './labor-quote-details.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import {
getWorkspaceRoles,
loadVisibleLaborRow
} from './labor-workspace-access.js'
import { registerLaborWorkspaceActionRoutes } from './labor-workspace-action-routes.js'
import { laborRelatedQuoteId, loadRelatedQuote } from './labor-workspace-map.js'
import { laborForbidden, registerLaborWorkspaceReadRoutes } from './labor-workspace-read-routes.js'
import { payloadFields } from './new-quote-fields.js'
import { hasPolicyAction } from './permission-policies.js'
import { allowedRowsForQuote } from './quote-detail-rows.js'
import { parseRows, snapshotReferences } from './quote-details.js'
import { laborSyncNotesSource } from './labor-sync-notes.js'
import { copySyncNotes, loadSyncNotes } from './quote-sync-notes.js'

export { laborRelatedQuoteId } from './labor-workspace-map.js'
export { payloadFieldText } from './new-quote-fields.js'

const laborEditSchema = z.object({
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).default({}),
})

export async function registerNewQuoteWorkspaceRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerLaborWorkspaceActionRoutes(app, config, pool)

  await registerLaborWorkspaceReadRoutes(app, config, pool)


  app.put<{ Params: { recordId: string }; Body: { rows?: unknown; material?: string; style?: string; syncSourceRecordId?: unknown } }>('/api/labor-fee-confirmations/:recordId/detail-rows', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!await hasPolicyAction(pool, session, 'labor', 'labor.save')) return reply.code(403).send({ error: 'labor_edit_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    if (!laborEditAllowed(roles, row.labor_status, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id, legacyLaborId: row.legacy_labor_id })) {
      return reply.code(403).send({ error: 'labor_edit_forbidden' })
    }
    try {
      const fields = payloadFields(row.fields)
      const related = await loadRelatedQuote(pool, laborRelatedQuoteId(fields))
      const relatedFields = payloadFields(related?.payload)
      const calculationFields = laborRelatedCalculationFields(related)
      const { material, style } = laborWorkingMaterialStyle({
        previewMaterial: request.body?.material,
        previewStyle: request.body?.style,
        relatedFields,
        calculationFields,
        payloadFields: fields,
      })
      const rows = allowedRowsForQuote(await snapshotReferences(pool, parseRows(request.body?.rows)), { payload: { fields: { 材质: material, 款式: style } } })
      const noteSource = await laborSyncNotesSource(pool, { sourceRecordId: request.body?.syncSourceRecordId, session, roles, target: row, material, style })
      const normalizedRows = normalizeQuoteCalculationRows(rows)
      const calculation = calculateQuoteCost(
        material,
        quoteCostFieldsWithDerivedWeight({ ...calculationFields, ...relatedFields, ...laborSpecFields(fields, related?.payload, calculationFields) }, material, style, normalizedRows),
        normalizedRows,
      )
      const validationError = validateQuoteCalculationInputs(material, calculation.inputs.fields, calculation.inputs.rows)
      if (validationError) throw new Error(validationError)
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const previous = await client.query<{ version: number; rows: unknown }>('SELECT version, rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1 FOR UPDATE', [row.id])
        const version = Number(previous.rows[0]?.version ?? 0) + 1
        await client.query(`INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows, updated_by) VALUES ($1, $2, $3, $4) ON CONFLICT (labor_fee_confirmation_id) DO UPDATE SET version = EXCLUDED.version, rows = EXCLUDED.rows, updated_by = EXCLUDED.updated_by, updated_at = now()`, [row.id, version, jsonbParam(rows), session.userId])
        const currentPayload = await client.query<{ payload: unknown }>('SELECT payload FROM production_quotes WHERE id = $1 FOR UPDATE', [row.production_quote_id])
        const previousWeight = String(payloadFields(currentPayload.rows[0]?.payload).半成品重量 ?? '')
        const nextWeight = String(calculation.inputs.fields.半成品重量 ?? '')
        const nextPayload = withSemiFinishedWeightPayload(currentPayload.rows[0]?.payload, nextWeight)
        await client.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [row.production_quote_id, nextPayload])
        const copiedNotes = noteSource ? await copySyncNotes(client, { type: 'labor', id: row.id },
          await loadSyncNotes(client, { type: 'labor', id: noteSource.id }, noteSource.viewer)) : 0
        await insertLaborSaveRecord(client, {
          laborId: row.id,
          actorId: session.userId,
          action: 'labor.detail.save',
          beforeValue: { rows: previous.rows[0]?.rows ?? [], 半成品重量: previousWeight },
          afterValue: { rows, 半成品重量: calculation.inputs.fields.半成品重量 ?? '', ...(noteSource ? { syncSourceId: noteSource.id, copiedNotes } : {}) },
        })
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally { client.release() }
      return { initialized: true, rows, calculation }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'sync_source_required') return reply.code(400).send({ error: code })
      if (code === 'labor_sync_forbidden') return reply.code(403).send({ error: code })
      if (code === 'labor_not_found') return reply.code(404).send({ error: code })
      if (code === 'labor_sync_material_style_mismatch') return reply.code(409).send({ error: code })
      if (code.startsWith('detail_') || code === 'quote_stone_weight_required') return reply.code(400).send({ error: code })
      request.log.error({ err: error, recordId: request.params.recordId }, 'Labor detail rows save failed')
      return reply.code(500).send({ error: 'labor_detail_save_failed', requestId: request.id })
    }
  })

  app.put<{ Params: { recordId: string }; Body: { fields?: Record<string, string | number | null> } }>('/api/labor-fee-confirmations/:recordId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!await hasPolicyAction(pool, session, 'labor', 'labor.save')) return reply.code(403).send({ error: 'labor_edit_forbidden' })
    const parsed = laborEditSchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_labor_fields' })
    if (Object.keys(parsed.data.fields).some((key) => !(LABOR_EDITABLE_FIELDS as readonly string[]).includes(key))) return reply.code(400).send({ error: 'labor_field_not_editable' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const saveFieldNames = Object.keys(parsed.data.fields)
    if (!laborFieldsSaveAllowed(roles, row.labor_status, saveFieldNames, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id, legacyLaborId: row.legacy_labor_id })) {
      return reply.code(403).send({ error: 'labor_edit_forbidden' })
    }
    const { feishuFields, localPayloadFields, localConfirmationFields } = splitLaborSaveFields(parsed.data.fields)
    if (row.labor_type === '涨价工费') delete feishuFields.供应商
    const amounts = parseLaborConfirmationAmounts(localConfirmationFields)
    if (!amounts.ok) return reply.code(400).send({ error: amounts.error })
    const payloadUpdates = { ...feishuFields, ...localPayloadFields }
    if (!Object.keys(payloadUpdates).length && amounts.finalPrice === undefined && amounts.finalPlateFee === undefined) return reply.code(400).send({ error: 'labor_fields_empty' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await lockProductionLaborOrder(client, row.production_quote_id)
      const current = await client.query<{ payload: Record<string, unknown>; labor_status: string | null; contract_status: string | null; quoter_union_id: string | null; legacy_labor_id: string | null; final_price: number | string | null; final_plate_fee: number | string | null; version: number | string }>(
        `SELECT pq.payload, pq.labor_status, pq.contract_status, pq.effective_quoter_union_id AS quoter_union_id,
                l.legacy_labor_id,
                l.final_price, l.final_plate_fee, l.version
           FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
          WHERE pq.id = $1 AND l.id = $2 AND l.deleted_at IS NULL
          FOR UPDATE OF pq, l`,
        [row.production_quote_id, row.id],
      )
      const lockedRow = current.rows[0]
      if (!lockedRow || !laborFieldsSaveAllowed(roles, lockedRow.labor_status, saveFieldNames, { actorUnionId: session.unionId, assignedQuoterUnionId: lockedRow.quoter_union_id, legacyLaborId: lockedRow.legacy_labor_id })) {
        await client.query('ROLLBACK')
        return reply.code(409).send({ error: 'labor_status_changed' })
      }
      const payload = lockedRow.payload && typeof lockedRow.payload === 'object' ? lockedRow.payload : {}
      const currentFields = payload.fields && typeof payload.fields === 'object' ? payload.fields : {}
      const confirmationBefore = { 最终价格: moneyText(lockedRow.final_price), 最终版费: moneyText(lockedRow.final_plate_fee) }
      const confirmationAfter = {
        最终价格: amounts.finalPrice === undefined ? confirmationBefore.最终价格 : amounts.finalPrice === null ? null : String(amounts.finalPrice),
        最终版费: amounts.finalPlateFee === undefined ? confirmationBefore.最终版费 : amounts.finalPlateFee === null ? null : String(amounts.finalPlateFee),
      }
      const nextContractStatus = contractStatusAfterFinalAmountChange(
        lockedRow.contract_status,
        { finalPrice: confirmationBefore.最终价格, finalPlateFee: confirmationBefore.最终版费 },
        { finalPrice: confirmationAfter.最终价格, finalPlateFee: confirmationAfter.最终版费 },
      )
      const contractWasChanged = nextContractStatus === '已变更' && lockedRow.contract_status?.trim() === '已下发'
      const savedPayloadUpdates = { ...payloadUpdates, ...(contractWasChanged ? { 合同状态: '已变更' } : {}) }
      if (Object.keys(savedPayloadUpdates).length) {
        const nextPayload = { ...payload, fields: { ...currentFields, ...savedPayloadUpdates } }
        const modifiedSupplier = typeof feishuFields.修改供应商 === 'string' ? feishuFields.修改供应商 : null
        const hasFeishuFields = Object.keys(feishuFields).length > 0
        if (hasFeishuFields) {
          await client.query(`UPDATE production_quotes SET payload = $2, labor_type = COALESCE(NULLIF($3, ''), labor_type), final_amount = COALESCE($4, final_amount), supplier_name = COALESCE($5, supplier_name), contract_status = COALESCE($6, contract_status), sync_status = CASE WHEN $7::boolean THEN 'pending' ELSE sync_status END, source_revision = source_revision WHERE id = $1`, [row.production_quote_id, nextPayload, typeof feishuFields.工费类型 === 'string' ? feishuFields.工费类型 : null, typeof feishuFields.工费 === 'number' ? feishuFields.工费 : null, modifiedSupplier, contractWasChanged ? '已变更' : null, Boolean(row.feishu_record_id)])
          await client.query(`UPDATE labor_fee_confirmations SET snapshot = $2, final_amount = COALESCE($3, final_amount), sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END WHERE id = $1`, [row.id, JSON.stringify({ fields: nextPayload.fields }), typeof feishuFields.工费 === 'number' ? feishuFields.工费 : null, Boolean(row.feishu_record_id)])
        } else {
          await client.query(`UPDATE production_quotes SET payload = $2, contract_status = COALESCE($3, contract_status), sync_status = CASE WHEN $3::text IS NULL OR NOT $4::boolean THEN sync_status ELSE 'pending' END WHERE id = $1`, [row.production_quote_id, nextPayload, contractWasChanged ? '已变更' : null, Boolean(row.feishu_record_id)])
          await client.query('UPDATE labor_fee_confirmations SET snapshot = $2 WHERE id = $1', [row.id, JSON.stringify({ fields: nextPayload.fields })])
        }
        if (contractWasChanged) {
          await client.query(`UPDATE supplier_contracts SET status = '已变更', sync_status = CASE WHEN $2::boolean THEN 'pending' ELSE sync_status END WHERE production_quote_id = $1 AND deleted_at IS NULL`, [row.production_quote_id, Boolean(row.feishu_record_id)])
        }
        const feishuUpdateFields = { ...feishuFields, ...(contractWasChanged ? { 合同状态: '已变更' } : {}) }
        if (row.feishu_record_id && Object.keys(feishuUpdateFields).length) {
          await insertLaborFeishuUpdate(client, {
            laborId: row.id,
            productionQuoteId: row.production_quote_id,
            recordId: row.feishu_record_id,
            fields: feishuUpdateFields,
            idempotencyKey: `feishu.new_quote.labor-save:${row.id}:v${Number(lockedRow.version) + 1}`,
          })
        }
      }
      if (amounts.finalPrice !== undefined) {
        await client.query('UPDATE labor_fee_confirmations SET final_price = $2 WHERE id = $1', [row.id, amounts.finalPrice])
      }
      if (amounts.finalPlateFee !== undefined) {
        await client.query('UPDATE labor_fee_confirmations SET final_plate_fee = $2 WHERE id = $1', [row.id, amounts.finalPlateFee])
      }
      await client.query('UPDATE labor_fee_confirmations SET version = version + 1 WHERE id = $1', [row.id])
      await syncProductionLaborSupplier(client, row.production_quote_id, feishuFields)
      await client.query('INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, \'labor.fields.save\', \'labor_fee_confirmation\', $3, $4, $5, \'web\')', [crypto.randomUUID(), session.userId, row.id, { fields: currentFields, confirmation: confirmationBefore }, { fields: payloadUpdates, confirmation: confirmationAfter }])
      await insertLaborSaveRecord(client, {
        laborId: row.id,
        actorId: session.userId,
        action: 'labor.fields.save',
        beforeValue: { fields: currentFields, confirmation: confirmationBefore },
        afterValue: { fields: { ...currentFields, ...savedPayloadUpdates }, confirmation: confirmationAfter },
      })
      await client.query('COMMIT')
      await notifyLaborResult(pool, {
        operatorUnionId: session.unionId,
        action: 'save',
        ok: true,
        entityId: row.id,
        actionUrl: laborEntityUrl(config, row.feishu_record_id || row.id),
        label: laborActionLabels.save,
      })
      return { ok: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Labor fields save failed')
      if (error instanceof Error && ['production_order_supplier_invalid', 'production_order_purchaser_missing'].includes(error.message)) return reply.code(400).send({ error: error.message })
      await notifyLaborResult(pool, {
        operatorUnionId: session.unionId,
        action: 'save',
        ok: false,
        entityId: row.id,
        actionUrl: laborEntityUrl(config, row.feishu_record_id || row.id),
        label: laborActionLabels.save,
      })
      return reply.code(500).send({ error: 'labor_save_failed', requestId: request.id })
    } finally { client.release() }
  })
}
