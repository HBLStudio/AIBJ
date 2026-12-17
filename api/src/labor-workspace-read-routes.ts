import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { feishuBitableRecordUrl } from './feishu-sync-events.js'
import { getSessionUser } from './feishu-auth.js'
import { downloadCachedFeishuMedia, FEISHU_MEDIA_CACHE_CONTROL } from './feishu-media-cache.js'
import { sendAuthorizedImage } from './authorized-image-response.js'
import { laborBossSavedAfterSubmit } from './labor-actions.js'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'
import { findLaborImageDownloadRef, laborImageAttachmentRefs, resolveLaborImageDownloadExtra } from './labor-image-download-context.js'
import { laborSpecFields, loadLaborFeeDetailRows, shouldReadRelatedQuoteDetails } from './labor-quote-details.js'
import {
getWorkspaceRoles,
hasLaborWorkspaceAccess,
loadVisibleLaborRow,
MAX_IMAGE_TOKEN_LENGTH,
MAX_RECORD_ID_LENGTH
} from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuote, mapLaborDetail } from './labor-workspace-map.js'
import { laborImagePayloadContainsToken, laborImages, payloadFields, recognitionResultText } from './new-quote-fields.js'
import { mapOperationRecords, MERGED_SAVE_ACTIONS, parseOperationRecordCursor, parseOperationRecordPagination, parseOperationRecordView, sliceOperationRecordPage } from './quote-operation-records.js'
import { resolveRecognitionDetails } from './quote-reference-recognition.js'
import { listReferenceTable, type ReferenceColumnFilter } from './quote-reference.js'
import { parseReferenceCascadeFilters, parseReferenceColumnFilters } from './reference-filters.js'
import { loadReferenceTableView, mergeReferenceTableColumns } from './reference-table-views.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { resolveLocalPeople } from './user-profiles.js'
import { bitableLaborSource, canUpdateBitableLaborAsQuoter } from './labor-bitable-update-access.js'


export function laborForbidden(roles: Set<string>) {
  return !hasLaborWorkspaceAccess(roles)
}
export async function registerLaborWorkspaceReadRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {

  app.get<{ Params: { recordId: string; fileToken: string } }>('/api/labor-fee-confirmations/:recordId/images/:fileToken', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const recordId = request.params.recordId?.trim() ?? ''
    const fileToken = request.params.fileToken ?? ''
    if (!recordId || recordId.length > MAX_RECORD_ID_LENGTH || !fileToken || fileToken.length > MAX_IMAGE_TOKEN_LENGTH) {
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const row = await loadVisibleLaborRow(pool, recordId, roles, session.unionId)
    if (!row || !(laborImagePayloadContainsToken(payloadFields(row.fields), fileToken)
      || laborImages(recordId, row.production_final_confirmation_images, '最终确认图片').some((image) => image.fileToken === fileToken))) {
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
    try {
      const sourceStartedAt = performance.now()
      const local = await readStoredFileAsset(pool, config, fileToken)
      if (local) {
        return sendAuthorizedImage(request, reply, config, local, 'private, max-age=300', sourceStartedAt)
      }
      const attachment = findLaborImageDownloadRef(row, fileToken)
        ?? laborImageAttachmentRefs(row.production_final_confirmation_images)
          .find(image => (image.assetId || image.fileToken) === fileToken)
      const extra = attachment ? await resolveLaborImageDownloadExtra(config, attachment) : undefined
      const media = await downloadCachedFeishuMedia(config, fileToken, extra)
      return sendAuthorizedImage(request, reply, config, media, FEISHU_MEDIA_CACHE_CONTROL, sourceStartedAt)
    } catch (error) {
      request.log.error({ err: error, recordId }, 'Labor image download failed')
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
  })


  app.get<{ Params: { recordId: string } }>('/api/labor-fee-confirmations/:recordId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const recordId = request.params.recordId?.trim() ?? ''
    if (!recordId || recordId.length > MAX_RECORD_ID_LENGTH) return reply.code(404).send({ error: 'labor_not_found' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const source = bitableLaborSource(config)
    const canUpdateBitable = source && await canUpdateBitableLaborAsQuoter(pool, session, roles) ? source : null
    const row = await loadVisibleLaborRow(pool, recordId, roles, session.unionId, canUpdateBitable)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const sourceFields = payloadFields(row.fields)
    const relatedId = laborRelatedQuoteId(sourceFields)
    const related = await loadRelatedQuote(pool, relatedId)
    const detail = {
      ...mapLaborDetail(row, related),
      canCompleteProductionSupplier: row.production_workflow_entry === 'labor',
      recognitionResult: null as string | null,
      recognitionDetails: [] as Awaited<ReturnType<typeof resolveRecognitionDetails>>,
    }
    const relatedFields = payloadFields(related?.payload)
    detail.recognitionResult = recognitionResultText(relatedFields.识别结果)
    detail.recognitionDetails = await resolveRecognitionDetails(pool, detail.recognitionResult, detail.material, detail.style)
    await resolveLocalPeople(pool, [detail.salesperson, detail.follower, detail.purchaser, detail.quoter])
    return {
      ...detail,
      bitableRecordUrl: feishuBitableRecordUrl(config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, config.FEISHU_NEW_QUOTE_TABLE_ID, detail.feishuRecordId),
      bossSavedAfterSubmit: row.labor_status === '老板审核' ? await laborBossSavedAfterSubmit(pool, row.id) : false,
    }
  })


  app.get<{ Params: { recordId: string }; Querystring: { page?: string; pageSize?: string; view?: string; afterCreatedAt?: string; afterId?: string } }>('/api/labor-fee-confirmations/:recordId/operation-records', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const pagination = parseOperationRecordPagination(request.query.page, request.query.pageSize)
    const view = parseOperationRecordView(request.query.view)
    const cursor = view === 'summary' ? null : parseOperationRecordCursor(request.query.afterCreatedAt, request.query.afterId)
    const linkedQuote = laborRelatedQuoteId(payloadFields(row.fields))
    const quoteResult = linkedQuote ? await pool.query<{ id: string }>('SELECT id FROM quotes WHERE feishu_record_id = $1 AND deleted_at IS NULL LIMIT 1', [linkedQuote]) : { rows: [] }
    const quoteId = quoteResult.rows[0]?.id ?? null
    const result = await pool.query<{ id: string; action: string; actor_name: string | null; actor_union_id: string | null; before_value: Record<string, unknown> | null; after_value: Record<string, unknown> | null; created_at: string; total_count: number }>(
      `WITH current_labor AS (
       SELECT l.id, l.quote_id, pq.production_order_id, pq.production_record_id
         FROM labor_fee_confirmations l
         LEFT JOIN production_quotes pq ON pq.id = l.production_quote_id
        WHERE l.id = $1
      ), related_labor AS (
       SELECT DISTINCT l.id
         FROM labor_fee_confirmations l
         LEFT JOIN production_quotes pq ON pq.id = l.production_quote_id
         CROSS JOIN current_labor current_l
        WHERE l.id = current_l.id
           OR (current_l.production_order_id IS NOT NULL AND pq.production_order_id = current_l.production_order_id)
           OR (current_l.production_order_id IS NULL AND current_l.production_record_id IS NOT NULL AND pq.production_record_id = current_l.production_record_id)
           OR (current_l.production_order_id IS NULL AND current_l.production_record_id IS NULL AND l.quote_id = current_l.quote_id)
      ), operation_records AS (
       SELECT a.id, a.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, a.before_value, a.after_value, a.created_at
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_id
         LEFT JOIN related_labor rl ON rl.id = a.entity_id
        WHERE (a.entity_type = 'labor_fee_confirmation' AND rl.id IS NOT NULL)
           OR ($2::uuid IS NOT NULL AND a.entity_type = 'quote' AND a.entity_id = $2)
       UNION ALL
       SELECT s.id, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, s.before_value, s.after_value, s.created_at
         FROM quote_save_records s LEFT JOIN users u ON u.id = s.actor_id
        WHERE $2::uuid IS NOT NULL AND s.quote_id = $2
          AND NOT (s.action = ANY($6::text[]))
       UNION ALL
       SELECT s.id, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, s.before_value, s.after_value, s.created_at
         FROM labor_save_records s LEFT JOIN users u ON u.id = s.actor_id
         JOIN related_labor rl ON rl.id = s.labor_fee_confirmation_id
        WHERE true
          AND NOT (s.action = ANY($6::text[]))
       UNION ALL
       SELECT a.id, a.action, u.name, u.feishu_union_id, a.before_value, a.after_value, a.created_at
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
         JOIN production_orders po ON po.id = a.entity_id
        WHERE $2::uuid IS NOT NULL AND a.entity_type = 'production_order' AND po.quote_id = $2
       UNION ALL
       SELECT a.id, a.action, u.name, u.feishu_union_id, a.before_value, a.after_value, a.created_at
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
         JOIN supplier_contracts sc ON sc.id = a.entity_id
         JOIN production_quotes pq ON pq.id = sc.production_quote_id
        WHERE $3::text IS NOT NULL AND a.entity_type = 'supplier_contract'
          AND COALESCE(pq.payload #>> '{fields,关联报价ID}', pq.payload #>> '{fields,关联报价ID,0,text}') = $3
      ), ranked_records AS (
       SELECT operation_records.*, COUNT(*) OVER()::int AS total_count,
              ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS ascending_position,
              ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS descending_position
         FROM operation_records
      )
      SELECT id, action, actor_name, actor_union_id, before_value, after_value, created_at::text, total_count
        FROM ranked_records
       WHERE ($4::text <> 'summary' OR ascending_position <= 2 OR descending_position <= 2)
         AND ($7::timestamptz IS NULL OR (created_at, id) > ($7::timestamptz, $8::uuid))
       ORDER BY created_at ASC, id ASC
       LIMIT $5`,
      [row.id, quoteId, linkedQuote, view, view === 'summary' ? 4 : pagination.pageSize + 1, [...MERGED_SAVE_ACTIONS], cursor?.afterCreatedAt ?? null, cursor?.afterId ?? null],
    )
    const page = sliceOperationRecordPage(result.rows, view === 'summary' ? 4 : pagination.pageSize, view === 'summary')
    return {
      records: await mapOperationRecords(pool, page.rows),
      total: Number(result.rows[0]?.total_count ?? page.rows.length),
      page: view === 'summary' || !cursor ? 1 : pagination.page,
      pageSize: view === 'summary' ? 4 : pagination.pageSize,
      nextCursor: page.nextCursor,
    }
  })


  app.get<{ Params: { recordId: string; componentKey: string }; Querystring: { page?: string; pageSize?: string; search?: string; field?: string; value?: string; filters?: string; columnFilters?: string; sortField?: string; sortDirection?: string; previewMaterial?: string; previewStyle?: string; material?: string; style?: string } }>('/api/labor-fee-confirmations/:recordId/references/:componentKey', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const roles = await getWorkspaceRoles(pool, session)
      if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
      if (!row) return reply.code(404).send({ error: 'labor_not_found' })
      const fields = payloadFields(row.fields)
      const related = await loadRelatedQuote(pool, laborRelatedQuoteId(fields))
      const { material, style } = laborWorkingMaterialStyle({
        previewMaterial: request.query.previewMaterial ?? request.query.material,
        previewStyle: request.query.previewStyle ?? request.query.style,
        relatedFields: payloadFields(related?.payload),
        calculationFields: laborRelatedCalculationFields(related),
        payloadFields: fields,
      })
      const parsedCascadeFilters = parseReferenceCascadeFilters(request.query.filters)
      if (request.query.filters !== undefined && !parsedCascadeFilters) return reply.code(400).send({ error: 'invalid_reference_filters' })
      const parsedColumnFilters = parseReferenceColumnFilters(request.query.columnFilters)
      if (request.query.columnFilters !== undefined && !parsedColumnFilters) return reply.code(400).send({ error: 'invalid_reference_column_filters' })
      const table = await listReferenceTable(
        pool,
        request.params.componentKey,
        Number.parseInt(request.query.page ?? '1', 10),
        Number.parseInt(request.query.pageSize ?? '50', 10),
        material,
        request.query.search,
        style,
        request.query.field,
        request.query.value,
        parsedCascadeFilters?.length ? parsedCascadeFilters : undefined,
        parsedColumnFilters?.length ? parsedColumnFilters as ReferenceColumnFilter[] : undefined,
        request.query.sortField,
        request.query.sortDirection === 'desc' ? 'desc' : 'asc',
      )
      if (!table) return reply.code(404).send({ error: 'reference_component_not_found' })
      const view = mergeReferenceTableColumns(table.availableColumns, await loadReferenceTableView(pool, table.category))
      return { ...table, columns: view.columnOrder.filter((column) => !view.hiddenColumns.includes(column)), availableColumns: view.columnOrder, hiddenColumns: view.hiddenColumns }
    } catch (error) {
      request.log.error({ err: error, recordId: request.params.recordId, componentKey: request.params.componentKey }, 'Labor reference table load failed')
      return reply.code(503).send({ error: 'reference_table_load_failed', requestId: request.id })
    }
  })


  app.get<{ Params: { recordId: string }; Querystring: { material?: string; style?: string } }>('/api/labor-fee-confirmations/:recordId/detail-rows', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const fields = payloadFields(row.fields)
    const stored = await pool.query<{ rows: unknown }>('SELECT rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1', [row.id])
    const storedRows = stored.rowCount ? stored.rows[0]?.rows : null
    const related = shouldReadRelatedQuoteDetails(storedRows) ? null : await loadRelatedQuote(pool, laborRelatedQuoteId(fields))
    return loadLaborFeeDetailRows(pool, {
      relatedQuoteId: laborRelatedQuoteId(fields),
      laborFields: laborSpecFields(fields, related?.payload, laborRelatedCalculationFields(related)),
      storedRows,
      material: request.query.material,
      style: request.query.style,
    })
  })
}
