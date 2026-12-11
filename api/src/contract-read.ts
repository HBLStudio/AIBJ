import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { feishuBitableRecordUrl } from './feishu-sync-events.js'
import { downloadCachedFeishuMedia, FEISHU_MEDIA_CACHE_CONTROL } from './feishu-media-cache.js'
import { sendAuthorizedImage } from './authorized-image-response.js'
import { ResponseBodyTooLargeError } from './response-body.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { getSessionUser } from './feishu-auth.js'
import { contractUpdateLaborBusinessDenial } from '../../shared/contract-export-access.js'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice.js'
import { hasContractWorkspaceAccess, loadVisibleContractRow } from './contract-access.js'
import { supplierMatchesExtraContractNotify } from './supplier-contract-extra-notify.js'
import { canReadPrivateCommentsAcrossScope } from './comment-privacy.js'
import { commentListVisibleSql } from './comment-lifecycle.js'
import { listLaborWorkspaceComments } from './labor-comment-list.js'
import { loadLocalLaborQuote } from './labor-local-quote.js'
import { laborSpecFields, loadLaborFeeDetailRows, shouldReadRelatedQuoteDetails } from './labor-quote-details.js'
import { laborRelatedQuoteId, loadRelatedQuote, mapLaborDetail } from './labor-workspace-map.js'
import {
  getContractWorkspaceRoles,
  MAX_IMAGE_TOKEN_LENGTH,
  MAX_RECORD_ID_LENGTH,
} from './labor-workspace-access.js'
import { payloadFields, recognitionResultText } from './new-quote-fields.js'
import { findLaborImageDownloadRef, resolveLaborImageDownloadExtra } from './labor-image-download-context.js'
import { parseReferenceCascadeFilters, parseReferenceColumnFilters } from './reference-filters.js'
import { listReferenceTable, type ReferenceColumnFilter } from './quote-reference.js'
import { loadReferenceTableView, mergeReferenceTableColumns } from './reference-table-views.js'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'
import { MERGED_SAVE_ACTIONS, mapOperationRecords, parseOperationRecordCursor, parseOperationRecordPagination, parseOperationRecordView, sliceOperationRecordPage } from './quote-operation-records.js'
import { resolveRecognitionDetails } from './quote-reference-recognition.js'
import { resolveLocalPeople } from './user-profiles.js'
import { CONTRACT_APPROVAL_HISTORY_ACTIONS, contractFinalAmountChangedSql, mapContractHistory } from './contract-history.js'
import { CONTRACT_MAINTAINABLE_FIELDS, contractFieldSaveToken } from './contract-field-policy.js'
import { hasPolicyAction } from './permission-policies.js'

const IMAGE_BASE = '/api/supplier-contracts'

export async function requireVisibleContract(
  request: { params: { recordId?: string } },
  reply: { code: (status: number) => { send: (payload: unknown) => unknown } },
  config: AppConfig,
  pool: Pool | null,
) {
  const session = await getSessionUser(request as never, config, pool)
  if (!session) {
    reply.code(401).send({ error: 'unauthenticated' })
    return null
  }
  if (!pool) {
    reply.code(503).send({ error: 'database_not_configured' })
    return null
  }
  const recordId = request.params.recordId?.trim() ?? ''
  if (!recordId || recordId.length > MAX_RECORD_ID_LENGTH) {
    reply.code(404).send({ error: 'contract_not_found' })
    return null
  }
  const roles = await getContractWorkspaceRoles(pool, session)
  if (!hasContractWorkspaceAccess(roles)) {
    reply.code(403).send({ error: 'contract_workspace_forbidden' })
    return null
  }
  const row = await loadVisibleContractRow(pool, recordId, roles, session.unionId)
  if (!row) {
    reply.code(404).send({ error: 'contract_not_found' })
    return null
  }
  return { pool, session, roles, row, recordId }
}

export async function registerContractReadRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string; fileToken: string } }>('/api/supplier-contracts/:recordId/images/:fileToken', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    const fileToken = request.params.fileToken ?? ''
    if (!fileToken || fileToken.length > MAX_IMAGE_TOKEN_LENGTH) return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    const attachment = findLaborImageDownloadRef(loaded.row, fileToken)
    if (!attachment) {
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
    try {
      const sourceStartedAt = performance.now()
      const local = await readStoredFileAsset(loaded.pool, config, fileToken)
      if (local) {
        return sendAuthorizedImage(request, reply, config, local, 'private, max-age=300', sourceStartedAt)
      }
      const extra = await resolveLaborImageDownloadExtra(config, attachment)
      const media = await downloadCachedFeishuMedia(config, attachment.fileToken, extra)
      return sendAuthorizedImage(request, reply, config, media, FEISHU_MEDIA_CACHE_CONTROL, sourceStartedAt)
    } catch (error) {
      request.log.error({ err: error, recordId: loaded.recordId }, 'Contract image download failed')
      if (error instanceof ResponseBodyTooLargeError) return reply.code(413).send({ error: 'image_too_large' })
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
  })

  app.get<{ Params: { recordId: string } }>('/api/supplier-contracts/:recordId', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    const sourceFields = payloadFields(loaded.row.fields)
    const relatedId = laborRelatedQuoteId(sourceFields)
    const related = await loadRelatedQuote(loaded.pool, relatedId)
    const detail = {
      ...mapLaborDetail(loaded.row, related, IMAGE_BASE),
      recognitionResult: null as string | null,
      recognitionDetails: [] as Awaited<ReturnType<typeof resolveRecognitionDetails>>,
      followerNote: null as string | null,
      businessNote: null as string | null,
    }
    const relatedFields = payloadFields(related?.payload)
    detail.recognitionResult = recognitionResultText(relatedFields.识别结果)
    detail.recognitionDetails = await resolveRecognitionDetails(loaded.pool, detail.recognitionResult, detail.material, detail.style)
    await resolveLocalPeople(loaded.pool, [detail.salesperson, detail.follower, detail.purchaser, detail.quoter])
    const inPurchaserScope = loaded.roles.has('super_admin')
      || (loaded.roles.has('purchaser') && (
        !loaded.roles.has('order_follower')
        || loaded.row.purchaser_union_id === loaded.session.unionId
        || supplierMatchesExtraContractNotify(loaded.row.supplier_name)
      ))
    const canUpdateLabor = inPurchaserScope
      && !contractUpdateLaborBusinessDenial({
        contractStatus: loaded.row.contract_status, laborStatus: loaded.row.labor_status,
        hasLabor: Boolean(loaded.row.labor_id), skipsLabor: !productionNeedsLaborConfirmation(loaded.row.production_order_payload),
        productionStatus: loaded.row.production_order_workflow_status, closeStatus: loaded.row.production_order_close_status,
        productionVoidStatus: loaded.row.production_order_void_status,
      })
      && await hasPolicyAction(loaded.pool, loaded.session, 'contract', 'contract.update_labor')
    return {
      ...detail,
      canUpdateLabor,
      editableFields: loaded.roles.has('workspace_editor') && await hasPolicyAction(loaded.pool, loaded.session, 'contract', 'contract.save')
        ? [...CONTRACT_MAINTAINABLE_FIELDS] : [],
      fieldSaveToken: contractFieldSaveToken(loaded.row),
      bitableRecordUrl: feishuBitableRecordUrl(config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, config.FEISHU_NEW_QUOTE_TABLE_ID, detail.feishuRecordId),
    }
  })

  app.get<{ Params: { recordId: string }; Querystring: { page?: string; pageSize?: string; view?: string; afterCreatedAt?: string; afterId?: string } }>('/api/supplier-contracts/:recordId/operation-records', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    const pagination = parseOperationRecordPagination(request.query.page, request.query.pageSize)
    const view = parseOperationRecordView(request.query.view)
    const cursor = view === 'summary' ? null : parseOperationRecordCursor(request.query.afterCreatedAt, request.query.afterId)
    const linkedQuote = laborRelatedQuoteId(payloadFields(loaded.row.fields))
    const quoteResult = linkedQuote ? await loaded.pool.query<{ id: string }>('SELECT id FROM quotes WHERE feishu_record_id = $1 AND deleted_at IS NULL LIMIT 1', [linkedQuote]) : { rows: [] }
    const quoteId = quoteResult.rows[0]?.id ?? null
    const result = await loaded.pool.query<{ id: string; action: string; actor_name: string | null; actor_union_id: string | null; before_value: Record<string, unknown> | null; after_value: Record<string, unknown> | null; created_at: string; total_count: number }>(
      `WITH operation_records AS (
       SELECT a.id, a.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, a.before_value, a.after_value, a.created_at
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
        WHERE (a.entity_type = 'supplier_contract' AND a.entity_id = $1)
           OR ($2::uuid IS NOT NULL AND a.entity_type = 'labor_fee_confirmation' AND a.entity_id = $2)
           OR ($3::uuid IS NOT NULL AND a.entity_type = 'quote' AND a.entity_id = $3)
       UNION ALL
       SELECT s.id, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, s.before_value, s.after_value, s.created_at
         FROM contract_save_records s LEFT JOIN users u ON u.id = s.actor_id
        WHERE s.supplier_contract_id = $1
          AND NOT (s.action = ANY($6::text[]))
       UNION ALL
       SELECT s.id, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, s.before_value, s.after_value, s.created_at
         FROM labor_save_records s LEFT JOIN users u ON u.id = s.actor_id
        WHERE $2::uuid IS NOT NULL AND s.labor_fee_confirmation_id = $2
          AND NOT (s.action = ANY($6::text[]))
       UNION ALL
       SELECT s.id, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id, s.before_value, s.after_value, s.created_at
         FROM quote_save_records s LEFT JOIN users u ON u.id = s.actor_id
        WHERE $3::uuid IS NOT NULL AND s.quote_id = $3
          AND NOT (s.action = ANY($6::text[]))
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
      [loaded.row.id, loaded.row.labor_id ?? null, quoteId, view, view === 'summary' ? 4 : pagination.pageSize + 1, [...MERGED_SAVE_ACTIONS], cursor?.afterCreatedAt ?? null, cursor?.afterId ?? null],
    )
    const page = sliceOperationRecordPage(result.rows, view === 'summary' ? 4 : pagination.pageSize, view === 'summary')
    return {
      records: await mapOperationRecords(loaded.pool, page.rows),
      total: Number(result.rows[0]?.total_count ?? page.rows.length),
      page: view === 'summary' || !cursor ? 1 : pagination.page,
      pageSize: view === 'summary' ? 4 : pagination.pageSize,
      nextCursor: page.nextCursor,
    }
  })

  app.get<{ Params: { recordId: string } }>('/api/supplier-contracts/:recordId/history', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    try {
      const [approvals, exports, changes] = await Promise.all([
        loaded.pool.query(
          `SELECT a.id, a.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id,
                  a.before_value->>'contractStatus' AS before_status,
                  a.after_value->>'contractStatus' AS after_status, a.created_at::text AS created_at
             FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
            WHERE a.entity_type = 'labor_fee_confirmation' AND a.entity_id = $1
              AND a.action = ANY($2::text[])
            ORDER BY a.created_at ASC, a.id ASC`,
          [loaded.row.labor_id ?? null, [...CONTRACT_APPROVAL_HISTORY_ACTIONS]],
        ),
        loaded.pool.query(
          `SELECT e.id, u.name AS actor_name, u.feishu_union_id AS actor_union_id,
                  e.exported_at::text AS exported_at, e.file_name, i.previous_status, i.next_status,
                  (a.id IS NOT NULL AND NULLIF(BTRIM(a.storage_path), '') IS NOT NULL) AS downloadable
             FROM contract_export_items i
             JOIN contract_export_records e ON e.id = i.export_id
             LEFT JOIN file_assets a ON a.id = e.file_asset_id AND a.deleted_at IS NULL
             LEFT JOIN users u ON u.id = e.actor_id
            WHERE i.contract_id = $1
            ORDER BY e.exported_at ASC, e.id ASC, i.id ASC`,
          [loaded.row.id],
        ),
        loaded.pool.query(
          `SELECT s.id, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id,
                  s.before_value #>> '{confirmation,最终价格}' AS before_final_price,
                  s.before_value #>> '{confirmation,最终版费}' AS before_final_plate_fee,
                  s.before_value #>> '{confirmation,样品费}' AS before_sample_fee,
                  s.after_value #>> '{confirmation,最终价格}' AS after_final_price,
                  s.after_value #>> '{confirmation,最终版费}' AS after_final_plate_fee,
                  s.after_value #>> '{confirmation,样品费}' AS after_sample_fee,
                  s.created_at::text AS changed_at
             FROM labor_save_records s LEFT JOIN users u ON u.id = s.actor_id
            WHERE s.labor_fee_confirmation_id = $1
              AND ${contractFinalAmountChangedSql('s')}
            ORDER BY s.created_at ASC, s.id ASC`,
          [loaded.row.labor_id ?? null],
        ),
      ])
      return mapContractHistory(approvals.rows, exports.rows, changes.rows)
    } catch (error) {
      request.log.error({ err: error, recordId: loaded.recordId }, 'Contract history load failed')
      return reply.code(503).send({ error: 'contract_history_load_failed', requestId: request.id })
    }
  })

  app.get<{ Params: { recordId: string; componentKey: string }; Querystring: { page?: string; pageSize?: string; search?: string; field?: string; value?: string; filters?: string; columnFilters?: string; sortField?: string; sortDirection?: string; previewMaterial?: string; previewStyle?: string; material?: string; style?: string } }>('/api/supplier-contracts/:recordId/references/:componentKey', async (request, reply) => {
    try {
      const loaded = await requireVisibleContract(request, reply, config, pool)
      if (!loaded) return
      const fields = payloadFields(loaded.row.fields)
      const related = await loadRelatedQuote(loaded.pool, laborRelatedQuoteId(fields))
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
        loaded.pool,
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
      const view = mergeReferenceTableColumns(table.availableColumns, await loadReferenceTableView(loaded.pool, table.category))
      return { ...table, columns: view.columnOrder.filter((column) => !view.hiddenColumns.includes(column)), availableColumns: view.columnOrder, hiddenColumns: view.hiddenColumns }
    } catch (error) {
      request.log.error({ err: error, recordId: request.params.recordId, componentKey: request.params.componentKey }, 'Contract reference table load failed')
      return reply.code(503).send({ error: 'reference_table_load_failed', requestId: request.id })
    }
  })

  app.get<{ Params: { recordId: string }; Querystring: { material?: string; style?: string } }>('/api/supplier-contracts/:recordId/detail-rows', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    const fields = payloadFields(loaded.row.fields)
    const stored = loaded.row.labor_id
      ? await loaded.pool.query<{ rows: unknown }>('SELECT rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1', [loaded.row.labor_id])
      : { rowCount: 0, rows: [] as Array<{ rows: unknown }> }
    const storedRows = stored.rowCount ? stored.rows[0]?.rows : null
    const related = shouldReadRelatedQuoteDetails(storedRows) ? null : await loadRelatedQuote(loaded.pool, laborRelatedQuoteId(fields))
    return loadLaborFeeDetailRows(loaded.pool, {
      relatedQuoteId: laborRelatedQuoteId(fields),
      laborFields: laborSpecFields(fields, related?.payload, laborRelatedCalculationFields(related)),
      storedRows,
      material: request.query.material,
      style: request.query.style,
    })
  })

  app.get<{ Params: { recordId: string } }>('/api/supplier-contracts/:recordId/comments', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    return {
      comments: await listLaborWorkspaceComments(
        loaded.pool,
        loaded.row.labor_id,
        loaded.row.fields,
        request.params.recordId,
        {
          assetBase: IMAGE_BASE,
          hideInternalNotes: true,
          viewerUnionId: loaded.session.unionId,
          isActualSuperAdmin: await canReadPrivateCommentsAcrossScope(loaded.pool, loaded.session, 'contract'),
        },
      ),
    }
  })

  app.get<{ Params: { recordId: string; assetId: string } }>('/api/supplier-contracts/:recordId/comments/assets/:assetId', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    const canReadAllComments = await canReadPrivateCommentsAcrossScope(loaded.pool, loaded.session, 'contract')
    let asset: { storage_path: string; content_type: string | null; original_name: string } | undefined
    if (loaded.row.labor_id) {
      const laborAsset = await loaded.pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
        `SELECT a.storage_path, a.content_type, a.original_name
           FROM file_assets a
           JOIN labor_comment_attachments ca ON ca.asset_id = a.id
           JOIN labor_comments c ON c.id = ca.comment_id
          WHERE a.id = $1 AND c.labor_fee_confirmation_id = $2 AND a.access_scope = 'comment' AND a.deleted_at IS NULL
            AND ${commentListVisibleSql('c', '$3', '$4')}`,
        [request.params.assetId, loaded.row.labor_id, loaded.session.unionId, canReadAllComments],
      )
      asset = laborAsset.rows[0]
    }
    if (!asset) {
      const relatedId = laborRelatedQuoteId(payloadFields(loaded.row.fields)) || (await loadLocalLaborQuote(loaded.pool, loaded.row.labor_id))?.id
      if (relatedId) {
        const canReadAllQuoteComments = await canReadPrivateCommentsAcrossScope(loaded.pool, loaded.session, 'quotation')
        const quoteAsset = await loaded.pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
          `SELECT a.storage_path, a.content_type, a.original_name
             FROM file_assets a
             JOIN quote_comment_attachments ca ON ca.asset_id = a.id
             JOIN quote_comments c ON c.id = ca.comment_id
             JOIN quotes q ON q.id = c.quote_id
            WHERE a.id = $1 AND (q.feishu_record_id = $2 OR q.id::text = $2) AND q.deleted_at IS NULL AND a.access_scope = 'comment' AND a.deleted_at IS NULL
              AND ${commentListVisibleSql('c', '$3', '$4')}`,
          [request.params.assetId, relatedId, loaded.session.unionId, canReadAllQuoteComments],
        )
        asset = quoteAsset.rows[0]
      }
    }
    if (!asset) return reply.code(404).send({ error: 'comment_asset_not_found' })
    try {
      reply.header('cache-control', 'private, max-age=300').type(asset.content_type || 'application/octet-stream')
      return reply.send(await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, asset.storage_path)))
    } catch {
      return reply.code(404).send({ error: 'comment_asset_not_found' })
    }
  })
}
