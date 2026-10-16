import type { Pool } from 'pg'
import { isKnownReferenceTable } from '../../shared/reference-config.js'
import { isReferenceWritableField, sanitizeEditorFields, unfoldReferenceDisplayFields } from '../../shared/reference-data-fields.js'
import {
  ReferenceDataError,
  updateReferenceDataRecord,
  type ReferenceActor,
  type ReferenceDataRecord,
} from './reference-data.js'

export const MAX_REFERENCE_PASTE = 200

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

export function validateReferencePasteRequest(
  category: string,
  items: Array<{ id: string; sourceVersion: number; fields: Record<string, unknown> }>,
) {
  if (!isKnownReferenceTable(category)) fail('reference_table_unknown', 404)
  if (!items.length) fail('reference_paste_empty', 400)
  if (items.length > MAX_REFERENCE_PASTE) fail('reference_paste_too_many', 400)
  if (new Set(items.map((item) => item.id)).size !== items.length) fail('reference_paste_invalid', 400)
  for (const item of items) {
    let unfolded: Record<string, unknown>
    try {
      unfolded = unfoldReferenceDisplayFields(category, sanitizeEditorFields(item.fields))
    } catch {
      fail('reference_fields_invalid', 400)
    }
    const names = Object.keys(unfolded)
    if (!names.length) fail('reference_paste_empty', 400)
    if (names.some((name) => !isReferenceWritableField(name, category, 'update'))) fail('reference_paste_column_invalid', 400)
  }
}

export async function pasteReferenceDataRecords(
  pool: Pool,
  input: {
    category: string
    items: Array<{ id: string; sourceVersion: number; fields: Record<string, unknown> }>
    actor: ReferenceActor
  },
) {
  validateReferencePasteRequest(input.category, input.items)
  const records: ReferenceDataRecord[] = []
  const failed: Array<{ id: string; error: string }> = []
  for (const item of input.items) {
    try {
      records.push(await updateReferenceDataRecord(pool, {
        category: input.category,
        id: item.id,
        fields: item.fields,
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
