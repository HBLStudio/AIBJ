import type { Pool } from 'pg'
import { isKnownReferenceTable } from '../../shared/reference-config.js'
import { isReferenceWritableField, sanitizeEditorFields } from '../../shared/reference-data-fields.js'
import {
  ReferenceDataError,
  updateReferenceDataRecord,
  type ReferenceActor,
  type ReferenceDataRecord,
} from './reference-data.js'

export const MAX_REFERENCE_FILL = 200

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

export function validateReferenceFillRequest(
  category: string,
  column: string,
  items: Array<{ id: string; sourceVersion: number }>,
) {
  if (!isKnownReferenceTable(category)) fail('reference_table_unknown', 404)
  if (!column.trim() || !isReferenceWritableField(column, category, 'update')) fail('reference_fill_column_invalid', 400)
  if (!items.length) fail('reference_fill_empty', 400)
  if (items.length > MAX_REFERENCE_FILL) fail('reference_fill_too_many', 400)
  if (new Set(items.map((item) => item.id)).size !== items.length) fail('reference_fill_invalid', 400)
}

export async function fillReferenceDataRecords(
  pool: Pool,
  input: {
    category: string
    column: string
    value: unknown
    items: Array<{ id: string; sourceVersion: number }>
    actor: ReferenceActor
  },
) {
  validateReferenceFillRequest(input.category, input.column, input.items)
  try {
    sanitizeEditorFields({ [input.column]: input.value })
  } catch {
    fail('reference_fields_invalid', 400)
  }
  const records: ReferenceDataRecord[] = []
  const failed: Array<{ id: string; error: string }> = []
  for (const item of input.items) {
    try {
      records.push(await updateReferenceDataRecord(pool, {
        category: input.category,
        id: item.id,
        fields: { [input.column]: input.value },
        sourceVersion: item.sourceVersion,
        actor: input.actor,
      }))
    } catch (error) {
      failed.push({
        id: item.id,
        error: error instanceof ReferenceDataError ? error.code : 'reference_save_failed',
      })
    }
  }
  return { records, failed }
}
