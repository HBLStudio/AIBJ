import type { Pool } from 'pg'
import {
  applyLaborVisibility,
  laborBusinessIdJoinSql,
  laborCanReaderExport,
  laborSelect,
  relatedQuoteBusinessJoinSql,
  type LaborQueryRow,
  type WorkspaceRole,
} from './labor-workspace-access.js'
import {
  laborColumnFilterExpressions, laborFromSql, laborListMaterialSql, laborListRequirementsSql,
  laborListStyleSql, laborOrderTypeSql, laborPurchaseCostSql,
} from './labor-list-query.js'
import { resolveLaborListPeople } from './labor-list-people.js'
import { mapLaborList } from './labor-workspace-map.js'
import { normalizeQuoteImageMetadata } from './quote-store-formatters.js'
import { parseMaybeJson, payloadFields } from './new-quote-fields.js'

export type LaborListExportImageRef = { fileToken: string; assetId?: string; extra?: string }

function listImageRef(row: LaborQueryRow, image: string | null): LaborListExportImageRef | null {
  if (!image) return null
  const key = decodeURIComponent(image.slice(image.lastIndexOf('/') + 1))
  const fields = payloadFields(row.fields)
  for (const value of [fields.产品图, fields.包装图]) {
    for (const attachment of normalizeQuoteImageMetadata(parseMaybeJson(value))) {
      const assetId = String(attachment.asset_id ?? '').trim()
      const fileToken = String(attachment.file_token ?? attachment.attachmentToken ?? attachment.id ?? '').trim() || assetId
      if ((assetId || fileToken) !== key) continue
      return {
        fileToken, ...(assetId ? { assetId } : {}),
        ...(typeof attachment.extra === 'string' ? { extra: attachment.extra } : {}),
      }
    }
  }
  throw new Error('labor_list_export_image_unavailable')
}

export async function loadLaborListExportRows(pool: Pool, input: { roles: Set<WorkspaceRole>; unionId: string }) {
  if (!laborCanReaderExport(input.roles)) throw new Error('labor_list_export_forbidden')
  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await client.query("SET LOCAL statement_timeout = '60s'")
    const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL']
    const values: Array<string | number | string[]> = []
    applyLaborVisibility(conditions, values, input.roles, input.unionId)
    const where = conditions.join(' AND ')
    const count = await client.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM ${laborFromSql} WHERE ${where}`, values,
    )
    const total = Number(count.rows[0]?.total)
    if (total === 0) throw new Error('labor_list_export_empty')
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('labor_list_export_failed')
    if (total > 1_048_575) throw new Error('labor_list_export_too_large')
    const result = await client.query<LaborQueryRow>(
      `SELECT ${laborSelect},
              ${laborOrderTypeSql} AS list_order_type,
              related_quote.payload #> '{fields,业务员}' AS list_salesperson,
              ${laborPurchaseCostSql} AS purchase_cost,
              ${laborListMaterialSql} AS list_material,
              ${laborListStyleSql} AS list_style,
              ${laborColumnFilterExpressions.supplierNotes.expression} AS list_supplier_notes,
              ${laborListRequirementsSql} AS list_production_requirements
         FROM ${laborFromSql}
         ${laborBusinessIdJoinSql}
         ${relatedQuoteBusinessJoinSql}
        WHERE ${where}
        ORDER BY (l.urgent_at IS NULL) ASC, l.urgent_at DESC, l.updated_at DESC NULLS LAST, l.id DESC`,
      values,
    )
    if (result.rows.length !== total || new Set(result.rows.map(row => row.id)).size !== total) {
      throw new Error('labor_list_export_failed')
    }
    const records = result.rows.map(row => mapLaborList(row))
    await resolveLaborListPeople(client as never, records, error => { throw error })
    const imageRefs = result.rows.map((row, index) => listImageRef(row, records[index]!.image))
    const time = await client.query<{ exported_at: Date }>('SELECT CURRENT_TIMESTAMP AS exported_at')
    const exportedAt = time.rows[0]?.exported_at
    if (!(exportedAt instanceof Date) || !Number.isFinite(exportedAt.getTime())) throw new Error('labor_list_export_failed')
    await client.query('COMMIT')
    return { records, imageRefs, exportedAt }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
