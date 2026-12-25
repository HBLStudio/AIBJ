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
import { payloadFields } from './new-quote-fields.js'
import { laborImageAttachmentRefs, type LaborImageDownloadRef } from './labor-image-download-context.js'
import { laborVoidedSql } from './contract-void-status.js'
import { testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'

export type LaborListExportImageRef = LaborImageDownloadRef

type LaborListExportRow = LaborQueryRow & { sample_image_source?: Pick<LaborQueryRow,
  'fields' | 'feishu_record_id' | 'source_base_token' | 'source_table_id'> | null }

function listImageRef(row: LaborListExportRow, image: string | null): LaborListExportImageRef | null {
  if (!image) return null
  const key = decodeURIComponent(image.slice(image.lastIndexOf('/') + 1))
  const fields = payloadFields(row.fields)
  for (const fieldName of ['产品图', '包装图']) {
    const ref = laborImageAttachmentRefs(fields[fieldName], row, fieldName)
      .find(attachment => (attachment.assetId || attachment.fileToken) === key)
    if (!ref) continue
    const sample = row.sample_image_source
    if (!ref.assetId && !ref.source && sample) {
      const sampleRef = laborImageAttachmentRefs(payloadFields(sample.fields)[fieldName], sample, fieldName)
        .find(attachment => !attachment.assetId && attachment.fileToken === ref.fileToken && attachment.source)
      if (sampleRef) return { ...ref, source: sampleRef.source, extra: sampleRef.extra ?? ref.extra }
    }
    return ref
  }
  throw new Error('labor_list_export_image_unavailable')
}

export async function loadLaborListExportRows(pool: Pool, input: { roles: Set<WorkspaceRole>; unionId: string; scope?: unknown }) {
  if (!laborCanReaderExport(input.roles)) throw new Error('labor_list_export_forbidden')
  const scopeError = testRecordScopeError(input.scope, input.unionId)
  if (scopeError) throw new Error(scopeError.error)
  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await client.query("SET LOCAL statement_timeout = '60s'")
    const conditions = [
      'pq.deleted_at IS NULL',
      'l.deleted_at IS NULL',
      "pq.labor_status = '审核通过'",
      `NOT (${laborVoidedSql})`,
      testRecordScopedListSql('pq', input.scope, input.unionId),
    ]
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
    const result = await client.query<LaborListExportRow>(
      `SELECT ${laborSelect},
              ${laborOrderTypeSql} AS list_order_type,
              related_quote.payload #> '{fields,业务员}' AS list_salesperson,
              ${laborPurchaseCostSql} AS purchase_cost,
              ${laborListMaterialSql} AS list_material,
              ${laborListStyleSql} AS list_style,
              ${laborColumnFilterExpressions.supplierNotes.expression} AS list_supplier_notes,
              ${laborListRequirementsSql} AS list_production_requirements,
              to_jsonb(sample_image_source) AS sample_image_source
         FROM ${laborFromSql}
         ${laborBusinessIdJoinSql}
         ${relatedQuoteBusinessJoinSql}
         LEFT JOIN LATERAL (
           SELECT sample.feishu_record_id, sample.source_base_token, sample.source_table_id,
                  jsonb_build_object('产品图', sample.payload #> '{fields,产品图}',
                                     '包装图', sample.payload #> '{fields,包装图}') AS fields
             FROM production_quotes sample
             JOIN labor_fee_confirmations sample_labor ON sample_labor.production_quote_id = sample.id
            WHERE pq.feishu_record_id IS NULL
              AND sample.id = aibj_sample_provenance_source_id(pq.payload)
              AND sample_labor.id::text = pq.payload #>> '{source,design_sample_match,labor_id}'
              AND sample.deleted_at IS NULL AND sample_labor.deleted_at IS NULL
              AND sample.feishu_record_id IS NOT NULL
              AND ${testRecordScopedListSql('sample', input.scope, input.unionId)}
         ) sample_image_source ON true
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
    return { records, sourceRows: result.rows, imageRefs, exportedAt }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
