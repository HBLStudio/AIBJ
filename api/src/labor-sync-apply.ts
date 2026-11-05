import type { Pool } from 'pg'
import { jsonbParam } from '../../shared/json.js'
import { calculateQuoteCost, normalizeQuoteCalculationRows, quoteCostFieldsWithDerivedWeight } from '../../shared/quote-calculation.js'
import { laborRelatedCalculationFields } from './labor-material.js'
import { laborSpecFields, withSemiFinishedWeightPayload } from './labor-quote-details.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuote } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { allowedRowsForQuote } from './quote-detail-rows.js'
import { parseRows, snapshotReferences } from './quote-details.js'
import { laborSyncCastingWeight } from './labor-sync-utils.js'
import { quoteSyncFields } from './quote-sync-fields.js'
import { copySyncNotes, loadSyncNotes, type SyncNoteViewer } from './quote-sync-notes.js'

export async function applyLaborSyncFromSource(
  pool: Pool,
  input: {
    session: { userId: string | null }
    row: LaborQueryRow
    material: string
    style: string
    sourceFields: Record<string, unknown>
    sourceRows: unknown
    sourceId: string
    noteViewer: SyncNoteViewer
  },
) {
  const rows = allowedRowsForQuote(
    await snapshotReferences(pool, parseRows(input.sourceRows)),
    { payload: { fields: { 材质: input.material, 款式: input.style } } },
  )
  const normalizedRows = normalizeQuoteCalculationRows(rows)
  const fields = payloadFields(input.row.fields)
  const related = await loadRelatedQuote(pool, laborRelatedQuoteId(fields))
  const relatedFields = payloadFields(related?.payload)
  const calculationFields = laborRelatedCalculationFields(related)
  const castingWeight = laborSyncCastingWeight(input.sourceFields)
  const calculation = calculateQuoteCost(
    input.material,
    quoteCostFieldsWithDerivedWeight(
      quoteSyncFields({ ...calculationFields, ...relatedFields, ...laborSpecFields(fields, related?.payload, calculationFields) }, input.sourceFields),
      input.material,
      input.style,
      normalizedRows,
    ),
    normalizedRows,
  )
  const nextWeight = String(calculation.inputs.fields.半成品重量 ?? '')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const previous = await client.query<{ version: number; rows: unknown }>(
      'SELECT version, rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1 FOR UPDATE',
      [input.row.id],
    )
    const version = Number(previous.rows[0]?.version ?? 0) + 1
    await client.query(
      `INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (labor_fee_confirmation_id) DO UPDATE
       SET version = EXCLUDED.version, rows = EXCLUDED.rows, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [input.row.id, version, jsonbParam(rows), input.session.userId],
    )
    const currentPayload = await client.query<{ payload: unknown }>(
      'SELECT payload FROM production_quotes WHERE id = $1 FOR UPDATE',
      [input.row.production_quote_id],
    )
    const previousFields = payloadFields(currentPayload.rows[0]?.payload)
    let nextPayload = withSemiFinishedWeightPayload(currentPayload.rows[0]?.payload, nextWeight)
    if (castingWeight !== null) {
      nextPayload = { ...nextPayload, fields: quoteSyncFields(payloadFields(nextPayload), input.sourceFields) }
    }
    await client.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [input.row.production_quote_id, nextPayload])
    await client.query('UPDATE labor_fee_confirmations SET snapshot = $2 WHERE id = $1', [
      input.row.id,
      JSON.stringify({ fields: nextPayload.fields }),
    ])
    const copiedNotes = await copySyncNotes(client, { type: 'labor', id: input.row.id },
      await loadSyncNotes(client, { type: 'labor', id: input.sourceId }, input.noteViewer))
    await insertLaborSaveRecord(client, {
      laborId: input.row.id,
      actorId: input.session.userId,
      action: 'labor.detail.save',
      beforeValue: {
        rows: previous.rows[0]?.rows ?? [],
        半成品重量: String(previousFields.半成品重量 ?? ''),
        倒模重量: String(previousFields.倒模重量 ?? ''),
      },
      afterValue: {
        rows,
        半成品重量: nextWeight,
        倒模重量: castingWeight ?? String(previousFields.倒模重量 ?? ''),
        copiedNotes,
      },
    })
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
