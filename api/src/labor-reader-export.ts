import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { testRecordScopeError } from './test-record-scope.js'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { loadLaborFeeDetailRows } from './labor-quote-details.js'
import {
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
  laborCanReaderExport,
  loadVisibleLaborRows,
  resolveLaborRowsByRequestIds,
  type LaborQueryRow,
  type WorkspaceRole,
} from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuotes, type RelatedQuoteSnapshot } from './labor-workspace-map.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import { laborImageAttachmentRefs, resolveLaborImageDownloadExtra } from './labor-image-download-context.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { buildLaborReaderExportRow, type LaborReaderExportImageRef } from './labor-reader-export-row.js'
import {
  createLaborReaderExportWorkbook,
  LABOR_READER_EXPORT_IO_CONCURRENCY,
  LABOR_READER_EXPORT_XLSX_TYPE,
  mapWithConcurrency,
  type LaborReaderExportImage,
} from './labor-reader-export-workbook.js'

// The read-only export is intentionally image-free, so it can cover the full
// visible queue selected by the cross-page selection control in one workbook.
// Keep a generous guard against accidental unbounded requests.
export const MAX_LABOR_READER_EXPORT_RECORDS = 5000

const exportSchema = z.object({
  recordIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_LABOR_READER_EXPORT_RECORDS),
})

export class LaborReaderExportError extends Error {
  readonly status: number

  constructor(code: string, status: number) {
    super(code)
    this.name = 'LaborReaderExportError'
    this.status = status
  }
}

export function parseLaborReaderExportBody(body: unknown) {
  const parsed = exportSchema.safeParse(body)
  if (parsed.success) return [...new Set(parsed.data.recordIds.map((id) => id.trim()).filter(Boolean))]
  const recordIds = body && typeof body === 'object' && Array.isArray((body as { recordIds?: unknown }).recordIds)
    ? (body as { recordIds: unknown[] }).recordIds
    : []
  if (recordIds.length > MAX_LABOR_READER_EXPORT_RECORDS) throw new LaborReaderExportError('labor_reader_export_too_many', 400)
  throw new LaborReaderExportError('labor_reader_export_empty', 400)
}

function contentDisposition(fileName: string) {
  return `attachment; filename="labor-reader-export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

export function attachmentRefs(value: unknown, row?: LaborQueryRow, fieldName?: string): LaborReaderExportImageRef[] {
  return laborImageAttachmentRefs(value, row, fieldName).map(ref => ({
    ...ref, name: ref.name, extra: ref.extra,
  }))
}

export async function loadExportImage(pool: Pool, config: AppConfig, attachment: LaborReaderExportImageRef): Promise<LaborReaderExportImage | null> {
  try {
    if (attachment.assetId) {
      const local = await readStoredFileAsset(pool, config, attachment.assetId)
      if (local?.buffer?.length) return { buffer: local.buffer, contentType: local.contentType, name: attachment.name ?? local.filename }
    }
    const extra = await resolveLaborImageDownloadExtra(config, attachment)
    const media = await downloadCachedFeishuMedia(config, attachment.fileToken, extra)
    if (!media?.buffer?.length) return null
    return { buffer: media.buffer, contentType: media.contentType, name: attachment.name }
  } catch {
    return null
  }
}

export function toLaborReaderExportSource(row: LaborQueryRow, sequence: number, calculation: Awaited<ReturnType<typeof loadLaborFeeDetailRows>>['calculation'], related: RelatedQuoteSnapshot | null | undefined) {
  const fields = payloadFields(row.fields)
  return {
    sequence,
    createdAt: row.created_at,
    supplierName: payloadFieldText(fields.修改供应商) || row.supplier_name,
    finalPrice: row.final_price,
    finalPlateFee: row.final_plate_fee,
    legacyLaborId: row.legacy_labor_id,
    quoterName: row.quoter_name,
    fields: { ...fields,
      ...(Object.hasOwn(fields, '最终价格') ? { 工费: null } : {}),
      ...(Object.hasOwn(fields, '最终版费') ? { 给供应商的版费: null } : {}),
    },
    related,
    calculation,
    attachments: attachmentRefs(fields.产品图, row, '产品图'),
  }
}

async function loadExportRows(pool: Pool, rows: LaborQueryRow[]) {
  const stored = rows.length
    ? await pool.query<{ labor_fee_confirmation_id: string; rows: unknown }>(
      'SELECT labor_fee_confirmation_id, rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = ANY($1::uuid[])',
      [rows.map((row) => row.id)],
    )
    : { rows: [] as Array<{ labor_fee_confirmation_id: string; rows: unknown }> }
  const storedById = new Map(stored.rows.map((item) => [item.labor_fee_confirmation_id, item.rows]))
  const relatedById = await loadRelatedQuotes(
    pool,
    rows.map((row) => laborRelatedQuoteId(payloadFields(row.fields))),
  )
  const detailsByIndex = await mapWithConcurrency(rows, LABOR_READER_EXPORT_IO_CONCURRENCY, async (row) => {
    const fields = payloadFields(row.fields)
    return loadLaborFeeDetailRows(pool, {
      relatedQuoteId: laborRelatedQuoteId(fields),
      laborFields: fields,
      storedRows: storedById.get(row.id),
    })
  })
  return rows.map((row, index) => {
    const relatedId = laborRelatedQuoteId(payloadFields(row.fields))
    const related = relatedId ? relatedById.get(relatedId) ?? null : null
    return buildLaborReaderExportRow(toLaborReaderExportSource(row, index + 1, detailsByIndex[index]!.calculation, related))
  })
}

export async function buildLaborReaderExportRows(pool: Pool, rows: LaborQueryRow[]) {
  return loadExportRows(pool, rows)
}

export async function exportLaborReaderRecords(
  pool: Pool,
  config: AppConfig,
  input: {
    recordIds: string[]
    roles: Set<WorkspaceRole>
    unionId: string
    userId: string | null
    actingAsRole?: string | null
    scope?: unknown
    createWorkbook?: typeof createLaborReaderExportWorkbook
    loadImage?: (attachment: LaborReaderExportImageRef) => Promise<LaborReaderExportImage | null>
  },
) {
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new LaborReaderExportError('labor_reader_export_empty', 400)
  if (ids.length > MAX_LABOR_READER_EXPORT_RECORDS) throw new LaborReaderExportError('labor_reader_export_too_many', 400)
  if (!laborCanReaderExport(input.roles)) throw new LaborReaderExportError('labor_reader_export_forbidden', 403)
  const scopeError = testRecordScopeError(input.scope, input.unionId)
  if (scopeError) throw new LaborReaderExportError(scopeError.error, scopeError.statusCode)

  const visible = await loadVisibleLaborRows(pool, ids, input.roles, input.unionId, input.scope)
  const resolved = resolveLaborRowsByRequestIds(visible, ids)
  if (!resolved) throw new LaborReaderExportError('labor_reader_export_record_forbidden', 403)

  const rows = await loadExportRows(pool, resolved)
  const exportedAt = new Date()
  const createWorkbook = input.createWorkbook ?? createLaborReaderExportWorkbook
  const workbook = await createWorkbook(rows, { exportedAt })

  if (input.userId) {
    await pool.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       SELECT $1, $2, 'labor.reader_export', 'labor_fee_confirmation', item.entity_id, item.before_value, item.after_value, 'web'
       FROM jsonb_to_recordset($3::jsonb) AS item(entity_id uuid, before_value jsonb, after_value jsonb)`,
      [
        input.userId,
        input.actingAsRole ?? null,
        JSON.stringify(resolved.map((row) => ({
          entity_id: row.id,
          before_value: { status: row.labor_status },
          after_value: { status: row.labor_status, fileName: workbook.fileName, recordCount: resolved.length },
        }))),
      ],
    )
  }

  return {
    buffer: workbook.buffer,
    fileName: workbook.fileName,
    count: resolved.length,
  }
}

function exportFailure(error: unknown) {
  if (error instanceof LaborReaderExportError) return error
  const message = error instanceof Error ? error.message : ''
  if (message === 'labor_reader_export_empty') return new LaborReaderExportError(message, 400)
  if (message === 'labor_reader_template_missing') return new LaborReaderExportError(message, 500)
  return new LaborReaderExportError('labor_reader_export_failed', 500)
}

export async function registerLaborReaderExportRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/labor-fee-confirmations/reader-export', async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles) || !laborCanReaderExport(roles)) {
      return reply.code(403).send({ error: 'labor_reader_export_forbidden' })
    }
    if (!await hasPolicyAction(pool, session, 'labor', 'labor.reader_export')) {
      return reply.code(403).send({ error: 'labor_reader_export_forbidden' })
    }
    const scope = (request.query as { scope?: unknown }).scope
    const scopeError = testRecordScopeError(scope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    let recordIds: string[]
    try {
      recordIds = parseLaborReaderExportBody(request.body)
    } catch (error) {
      const failure = error instanceof LaborReaderExportError ? error : new LaborReaderExportError('labor_reader_export_empty', 400)
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
    try {
      const result = await exportLaborReaderRecords(pool, config, {
        recordIds,
        roles,
        unionId: session.unionId,
        userId: session.userId,
        actingAsRole: session.actingAsRole,
        scope,
      })
      return reply
        .type(LABOR_READER_EXPORT_XLSX_TYPE)
        .header('content-disposition', contentDisposition(result.fileName))
        .send(result.buffer)
    } catch (error) {
      const failure = exportFailure(error)
      request.log.error({ err: error }, 'Labor reader export failed')
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
  })
}
