import type { Pool } from 'pg'
import { jsonbParam } from '../../shared/json.js'
import { laborEditAllowed } from '../../shared/labor-actions.js'
import { calculateQuoteCost, normalizeQuoteCalculationRows, quoteCostFieldsWithDerivedWeight, validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { lockLaborDetailTarget } from './labor-detail-target.js'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'
import { laborSpecFields, withSemiFinishedWeightPayload } from './labor-quote-details.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { laborSyncNotesSource } from './labor-sync-notes.js'
import { getWorkspaceRoles } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { laborCanSync } from './labor-sync-utils.js'
import type { LaborQueryRow, WorkspaceRole } from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuote } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { allowedRowsForQuote } from './quote-detail-rows.js'
import { parseRows, snapshotReferences } from './quote-details.js'
import { copySyncNotes, loadSyncNotes } from './quote-sync-notes.js'
import { assertLockedLaborSourceScope, lockLaborTransferRecords } from './labor-transfer-scope.js'

export async function saveLaborDetailRows(pool: Pool, input: {
  session: { userId: string | null; unionId: string; actingAsRole?: string | null }
  roles: Set<WorkspaceRole>
  row: LaborQueryRow
  body: { rows?: unknown; material?: string; style?: string; syncSourceRecordId?: unknown }
}) {
  const { row, session, body } = input
  let { roles } = input
  const initialFields = payloadFields(row.fields)
  const initialRelatedId = laborRelatedQuoteId(initialFields)
  const initialRelated = await loadRelatedQuote(pool, initialRelatedId)
  const initialPair = laborWorkingMaterialStyle({
    payloadFields: initialFields,
    relatedFields: payloadFields(initialRelated?.payload),
    calculationFields: laborRelatedCalculationFields(initialRelated),
  })
  const previewPair = laborWorkingMaterialStyle({
    previewMaterial: body.material, previewStyle: body.style, payloadFields: { 材质: initialPair.material, 款式: initialPair.style },
  })
  const sourceRows = await snapshotReferences(pool, parseRows(body.rows))
  const noteSource = await laborSyncNotesSource(pool, {
    sourceRecordId: body.syncSourceRecordId, session, roles, target: row, ...previewPair,
  })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (noteSource) await lockLaborTransferRecords(client, row.production_quote_id, noteSource.id)
    const target = await lockLaborDetailTarget(client, row, roles, session.unionId)
    roles = await getWorkspaceRoles(client as unknown as Pool, session)
    if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', 'labor.save')) throw new Error('labor_status_changed')
    const actor = { actorUnionId: session.unionId, assignedQuoterUnionId: target.quoter_union_id, legacyLaborId: target.legacy_labor_id }
    if (!laborEditAllowed(roles, target.labor_status, actor)
      || (noteSource && !laborCanSync(roles, target.labor_status, actor))) throw new Error('labor_status_changed')
    if (noteSource) await assertLockedLaborSourceScope(client, noteSource.id, target.payload, roles, session.unionId)
    const fields = payloadFields(target.payload)
    const relatedId = laborRelatedQuoteId(fields)
    if (relatedId !== initialRelatedId) throw new Error('labor_status_changed')
    const related = await loadRelatedQuote(client, relatedId)
    const relatedFields = payloadFields(related?.payload)
    const calculationFields = laborRelatedCalculationFields(related)
    const currentPair = laborWorkingMaterialStyle({ payloadFields: fields, relatedFields, calculationFields })
    if (currentPair.material !== initialPair.material || currentPair.style !== initialPair.style) throw new Error('labor_status_changed')
    const { material, style } = laborWorkingMaterialStyle({
      previewMaterial: body.material, previewStyle: body.style, payloadFields: fields, relatedFields, calculationFields,
    })
    const rows = allowedRowsForQuote(sourceRows, { payload: { fields: { 材质: material, 款式: style } } })
    const normalizedRows = normalizeQuoteCalculationRows(rows)
    const calculation = calculateQuoteCost(
      material,
      quoteCostFieldsWithDerivedWeight({ ...calculationFields, ...relatedFields, ...laborSpecFields(fields, related?.payload, calculationFields) }, material, style, normalizedRows),
      normalizedRows,
    )
    const validationError = validateQuoteCalculationInputs(material, calculation.inputs.fields, calculation.inputs.rows)
    if (validationError) throw new Error(validationError)
    const previous = await client.query<{ version: number; rows: unknown }>(
      'SELECT version, rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1 FOR UPDATE', [row.id],
    )
    const version = Number(previous.rows[0]?.version ?? 0) + 1
    await client.query(
      `INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows, updated_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT (labor_fee_confirmation_id) DO UPDATE
       SET version = EXCLUDED.version, rows = EXCLUDED.rows, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [row.id, version, jsonbParam(rows), session.userId],
    )
    const nextWeight = String(calculation.inputs.fields.半成品重量 ?? '')
    const nextPayload = withSemiFinishedWeightPayload(target.payload, nextWeight)
    await client.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [row.production_quote_id, nextPayload])
    const copiedNotes = noteSource ? await copySyncNotes(client, { type: 'labor', id: row.id },
      await loadSyncNotes(client, { type: 'labor', id: noteSource.id }, noteSource.viewer, roles)) : 0
    await insertLaborSaveRecord(client, {
      laborId: row.id, actorId: session.userId, action: 'labor.detail.save',
      beforeValue: { rows: previous.rows[0]?.rows ?? [], 半成品重量: String(fields.半成品重量 ?? '') },
      afterValue: { rows, 半成品重量: calculation.inputs.fields.半成品重量 ?? '', ...(noteSource ? { syncSourceId: noteSource.id, copiedNotes } : {}) },
    })
    await client.query('COMMIT')
    return { initialized: true, rows, calculation }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
