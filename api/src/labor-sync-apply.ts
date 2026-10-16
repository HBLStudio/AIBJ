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

export async function applyLaborSyncFromSource(
  pool: Pool,
  input: {
    session: { userId: string | null }
    row: LaborQueryRow
    material: string
    style: string
    sourceFields: Record<string, unknown>
    sourceRows: unknown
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
  const calculation = calculateQuoteCost(
    input.material,
    quoteCostFieldsWithDerivedWeight(
      laborSpecFields({ ...fields, ...calculationFields, ...relatedFields }, related?.payload),
      input.material,
      input.style,
      normalizedRows,
    ),
    normalizedRows,
  )
  const castingWeight = laborSyncCastingWeight(input.sourceFields)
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
    if (castingWeight) {
      nextPayload = { ...nextPayload, fields: { ...payloadFields(nextPayload), 倒模重量: castingWeight } }
    }
    await client.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [input.row.production_quote_id, nextPayload])
    await client.query('UPDATE labor_fee_confirmations SET snapshot = $2 WHERE id = $1', [
      input.row.id,
      JSON.stringify({ fields: nextPayload.fields }),
    ])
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
