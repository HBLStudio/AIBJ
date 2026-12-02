import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { getQuoteScope, quoteBelongsToScope, type QuoteScope } from './quote-access.js'
import { resolveQuotePricing } from './quote-pricing.js'
import { buildQuoteExportRow, type QuoteExportImageRef, type QuoteExportRow } from './quote-export-row.js'
import { createQuoteExportWorkbook, QUOTE_EXPORT_XLSX_TYPE } from './quote-export-workbook.js'
import { getQuoteByIdOrFeishu, readLocalQuoteAsset } from './quote-store.js'
import { testRecordScopeError } from './test-record-scope.js'
import { quoteRecordRangeError } from './quote-test-record-scope.js'

export const MAX_QUOTE_EXPORT_RECORDS = 100

const exportSchema = z.object({
  recordIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_QUOTE_EXPORT_RECORDS),
})

export class QuoteExportError extends Error {
  readonly status: number

  constructor(code: string, status: number) {
    super(code)
    this.name = 'QuoteExportError'
    this.status = status
  }
}

export function parseQuoteExportBody(body: unknown) {
  const parsed = exportSchema.safeParse(body)
  if (parsed.success) return [...new Set(parsed.data.recordIds.map((id) => id.trim()).filter(Boolean))]
  const recordIds = body && typeof body === 'object' && Array.isArray((body as { recordIds?: unknown }).recordIds)
    ? (body as { recordIds: unknown[] }).recordIds
    : []
  if (recordIds.length > MAX_QUOTE_EXPORT_RECORDS) throw new QuoteExportError('quote_export_too_many', 400)
  throw new QuoteExportError('quote_export_empty', 400)
}

export function quoteCanExport(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasSalesRole || scope.hasQuoterRole || Boolean(scope.hasWorkspaceReader || scope.hasWorkspaceEditor)
}

function contentDisposition(fileName: string) {
  return `attachment; filename="quote-export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

type QuoteExportRecord = NonNullable<Awaited<ReturnType<typeof getQuoteByIdOrFeishu>>>

type ExportSupport = {
  approvedAt: Map<string, Date>
  quoterNotes: Map<string, string>
}

async function loadExportSupport(pool: Pick<Pool, 'query'>, quoteIds: string[]): Promise<ExportSupport> {
  if (!quoteIds.length) {
    return { approvedAt: new Map(), quoterNotes: new Map() }
  }
  const [approved, notes] = await Promise.all([
    pool.query<{ entity_id: string; created_at: Date }>(
      `SELECT DISTINCT ON (entity_id) entity_id, created_at
         FROM audit_logs
        WHERE entity_type = 'quote' AND action = 'quote.approve' AND entity_id = ANY($1::uuid[])
        ORDER BY entity_id, created_at DESC, id DESC`,
      [quoteIds],
    ),
    pool.query<{ quote_id: string; body: string }>(
      `SELECT DISTINCT ON (quote_id) quote_id, body
         FROM quote_comments
        WHERE quote_id = ANY($1::uuid[]) AND comment_type = 'quoter_note' AND withdrawn_at IS NULL
        ORDER BY quote_id, created_at DESC, id DESC`,
      [quoteIds],
    ),
  ])
  return {
    approvedAt: new Map(approved.rows.map((row) => [row.entity_id, row.created_at])),
    quoterNotes: new Map(notes.rows.map((row) => [row.quote_id, row.body])),
  }
}

function toExportRow(quote: QuoteExportRecord, support: ExportSupport, pricing: Awaited<ReturnType<typeof resolveQuotePricing>>): QuoteExportRow {
  return buildQuoteExportRow({
    quoteId: quote.id,
    createdAt: quote.created_at,
    approvedAt: support.approvedAt.get(quote.id) ?? null,
    status: quote.status,
    salespersonName: quote.salesperson_user_name,
    quoterName: quote.quoter_user_name,
    payload: quote.payload,
    calculationInputs: pricing.calculation,
    calculationResult: pricing.calculation.result.toFixed(2),
    quoterNote: support.quoterNotes.get(quote.id) ?? null,
  })
}

export async function loadQuoteExportRows(pool: Pick<Pool, 'query'>, quotes: QuoteExportRecord[]) {
  const support = await loadExportSupport(pool, quotes.map((quote) => quote.id))
  const rows: QuoteExportRow[] = []
  for (const quote of quotes) {
    // Share the detail page's active/manual/frozen prices and unsaved AI rows.
    rows.push(toExportRow(quote, support, await resolveQuotePricing(pool, quote)))
  }
  return rows
}

async function loadQuoteExportImage(
  pool: Pool,
  config: AppConfig,
  quoteId: string,
  attachment: QuoteExportImageRef,
) {
  if (attachment.assetId) {
    const local = await readLocalQuoteAsset(pool, config, quoteId, attachment.assetId)
    if (local?.buffer?.length) {
      return { buffer: local.buffer, contentType: local.contentType, name: local.filename ?? attachment.name }
    }
  }
  if (attachment.fileToken) {
    const media = await downloadCachedFeishuMedia(config, attachment.fileToken, attachment.extra)
    if (media?.buffer?.length) return { buffer: media.buffer, contentType: media.contentType, name: attachment.name }
  }
  throw new QuoteExportError('quote_export_image_unavailable', 502)
}

export async function exportQuotes(
  pool: Pool,
  config: AppConfig,
  input: {
    recordIds: string[]
    scope: QuoteScope
    recordScope?: unknown
    userId: string | null
    createWorkbook?: typeof createQuoteExportWorkbook
    loadImage?: (quoteId: string, attachment: QuoteExportImageRef) => Promise<{ buffer: Buffer; contentType?: string; name?: string } | null>
  },
) {
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new QuoteExportError('quote_export_empty', 400)
  if (ids.length > MAX_QUOTE_EXPORT_RECORDS) throw new QuoteExportError('quote_export_too_many', 400)
  if (!quoteCanExport(input.scope)) throw new QuoteExportError('quote_export_forbidden', 403)
  const scopeError = testRecordScopeError(input.recordScope, input.scope.unionId)
  if (scopeError) throw new QuoteExportError(scopeError.error, scopeError.statusCode)

  const quotes: QuoteExportRecord[] = []
  for (const recordId of ids) {
    const quote = await getQuoteByIdOrFeishu(pool, recordId)
    if (!quote || !await quoteBelongsToScope(pool, input.scope, quote)) {
      throw new QuoteExportError('quote_export_record_forbidden', 403)
    }
    if (quoteRecordRangeError(input.recordScope, input.scope.unionId, quote)) throw new QuoteExportError('quote_export_record_forbidden', 403)
    quotes.push(quote)
  }

  const rows = await loadQuoteExportRows(pool, quotes)
  const quoteIds = new Set(quotes.map((quote) => quote.id))
  const exportedAt = new Date()
  const createWorkbook = input.createWorkbook ?? createQuoteExportWorkbook
  const loadImage = input.loadImage ?? ((quoteId, attachment) => loadQuoteExportImage(pool, config, quoteId, attachment))
  const workbook = await createWorkbook(rows, {
    exportedAt,
    loadImage: async (attachment) => {
      const quoteId = attachment.quoteId && quoteIds.has(attachment.quoteId) ? attachment.quoteId : quotes[0]?.id
      if (!quoteId) throw new QuoteExportError('quote_export_image_unavailable', 502)
      try {
        return await loadImage(quoteId, attachment)
      } catch (error) {
        if (error instanceof QuoteExportError) throw error
        throw new QuoteExportError('quote_export_image_unavailable', 502)
      }
    },
  })

  if (input.userId) {
    for (const quote of quotes) {
      await pool.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'quote.export', 'quote', $3, $4, $5, 'web')`,
        [
          input.userId,
          input.scope.actingAsRole ?? null,
          quote.id,
          { status: quote.status },
          { status: quote.status, fileName: workbook.fileName, recordCount: quotes.length },
        ],
      )
    }
  }

  return {
    buffer: workbook.buffer,
    fileName: workbook.fileName,
    count: quotes.length,
  }
}

export async function registerQuoteExportRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/quotes/export', async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const recordScope = (request.query as { scope?: string }).scope
    const scopeError = testRecordScopeError(recordScope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    const scope = await getQuoteScope(pool, session)
    if (!quoteCanExport(scope)) return reply.code(403).send({ error: 'quote_export_forbidden' })
    let recordIds: string[]
    try {
      recordIds = parseQuoteExportBody(request.body)
    } catch (error) {
      const failure = error instanceof QuoteExportError ? error : new QuoteExportError('quote_export_empty', 400)
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
    try {
      const result = await exportQuotes(pool, config, {
        recordIds,
        scope,
        recordScope,
        userId: session.userId,
      })
      return reply
        .type(QUOTE_EXPORT_XLSX_TYPE)
        .header('content-disposition', contentDisposition(result.fileName))
        .send(result.buffer)
    } catch (error) {
      const failure = error instanceof QuoteExportError
        ? error
        : new QuoteExportError(
          error instanceof Error && ['quote_export_empty', 'quote_export_image_unavailable', 'quote_export_image_invalid'].includes(error.message)
            ? error.message
            : 'quote_export_failed',
          error instanceof Error && error.message === 'quote_export_empty' ? 400 : error instanceof Error && error.message === 'quote_export_image_unavailable' ? 502 : error instanceof Error && error.message === 'quote_export_image_invalid' ? 400 : 500,
        )
      request.log.error({ err: error }, 'Quote export failed')
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
  })
}
