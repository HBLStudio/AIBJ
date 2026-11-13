import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { publicRecordLabel } from '../../shared/job-labels.js'
import { QUOTE_STATUS_LABELS, RECORD_KIND_LABELS } from '../../shared/operations-log-labels.js'
import { JOB_ID_RE, escapeLike, requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { effectiveContractStatus } from './contract-access.js'
import { payloadFieldTextSql } from './labor-list-query.js'
import { testRecordAccessibleSql, testRecordListSql } from './test-record-scope.js'

export const ADMIN_RECORD_KINDS = ['quote', 'labor', 'contract'] as const
export type AdminRecordKind = (typeof ADMIN_RECORD_KINDS)[number]

export type AdminRecordRow = {
  id: string
  feishu_record_id: string | null
  status: string
  customer: string | null
  updated_at: Date
}

export function isAdminRecordKind(value: string): value is AdminRecordKind {
  return (ADMIN_RECORD_KINDS as readonly string[]).includes(value)
}

export function adminRecordHref(kind: AdminRecordKind, recordId: string | null) {
  const id = publicRecordLabel(recordId)
  if (!id) return null
  if (kind === 'labor') return `/labor-fee/${encodeURIComponent(id)}`
  if (kind === 'contract') return `/supplier-contracts/${encodeURIComponent(id)}`
  return `/quotes/${encodeURIComponent(id)}`
}

export function adminRecordStatusLabel(kind: AdminRecordKind, status: string) {
  if (kind === 'quote') return QUOTE_STATUS_LABELS[status] ?? status
  if (kind === 'contract') return effectiveContractStatus(status)
  return status
}

export function publicAdminRecord(kind: AdminRecordKind, row: AdminRecordRow) {
  const recordId = publicRecordLabel(row.feishu_record_id)
  return {
    id: row.id,
    kind,
    kindLabel: RECORD_KIND_LABELS[kind],
    recordId,
    status: adminRecordStatusLabel(kind, row.status),
    customer: row.customer?.trim() || null,
    updatedAt: row.updated_at,
    href: adminRecordHref(kind, recordId),
  }
}

const quoteCustomerSql = payloadFieldTextSql('q.payload', '客户名称')
const productionCustomerSql = payloadFieldTextSql('pq.payload', '客户名称')

export async function resolveAdminRecord(pool: Pool, kind: AdminRecordKind, id: string, unionId = '') {
  const uuid = JOB_ID_RE.test(id) ? id : null
  if (kind === 'quote') {
    const result = await pool.query<AdminRecordRow>(
      `SELECT q.id, q.feishu_record_id, q.status, q.updated_at,
              ${quoteCustomerSql} AS customer
       FROM quotes q
       WHERE q.deleted_at IS NULL
         AND ${testRecordAccessibleSql('q', unionId)}
         AND (
           q.feishu_record_id = $1
           OR ($2::uuid IS NOT NULL AND q.id = $2::uuid)
         )
       LIMIT 1`,
      [id, uuid],
    )
    return result.rows[0] ?? null
  }
  if (kind === 'labor') {
    const result = await pool.query<AdminRecordRow>(
      `SELECT l.id, COALESCE(pq.feishu_record_id, l.feishu_record_id) AS feishu_record_id,
              COALESCE(pq.labor_status, l.status) AS status, l.updated_at,
              ${productionCustomerSql} AS customer
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       WHERE l.deleted_at IS NULL AND pq.deleted_at IS NULL
         AND ${testRecordAccessibleSql('pq', unionId)}
         AND (
           pq.feishu_record_id = $1
           OR l.feishu_record_id = $1
           OR ($2::uuid IS NOT NULL AND (l.id = $2::uuid OR pq.id = $2::uuid))
         )
       LIMIT 1`,
      [id, uuid],
    )
    return result.rows[0] ?? null
  }
  const result = await pool.query<AdminRecordRow>(
    `SELECT c.id, pq.feishu_record_id, COALESCE(pq.contract_status, c.status) AS status, c.updated_at,
            ${productionCustomerSql} AS customer
     FROM supplier_contracts c
     JOIN production_quotes pq ON pq.id = c.production_quote_id
     WHERE c.deleted_at IS NULL AND pq.deleted_at IS NULL
       AND ${testRecordAccessibleSql('pq', unionId)}
       AND (
         pq.feishu_record_id = $1
         OR ($2::uuid IS NOT NULL AND (c.id = $2::uuid OR pq.id = $2::uuid))
       )
     LIMIT 1`,
    [id, uuid],
  )
  return result.rows[0] ?? null
}

export async function registerAdminLookupRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: { q?: string } }>('/api/admin/records', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const query = String(request.query.q ?? '').trim()
    if (query.length < 4) return reply.code(400).send({ error: 'query_too_short' })
    const like = `%${escapeLike(query)}%`
    const uuid = JOB_ID_RE.test(query) ? query : null
    try {
      const [quotes, labors, contracts] = await Promise.all([
        pool!.query<AdminRecordRow>(
          `SELECT q.id, q.feishu_record_id, q.status, q.updated_at,
                  ${quoteCustomerSql} AS customer
           FROM quotes q
           WHERE q.deleted_at IS NULL
             AND ${testRecordListSql('q')}
             AND (
               q.feishu_record_id ILIKE $1 ESCAPE '\\'
               OR ($2::uuid IS NOT NULL AND q.id = $2::uuid)
               OR ${quoteCustomerSql} ILIKE $1 ESCAPE '\\'
             )
           ORDER BY q.updated_at DESC
           LIMIT 20`,
          [like, uuid],
        ),
        pool!.query<AdminRecordRow>(
          `SELECT l.id, COALESCE(pq.feishu_record_id, l.feishu_record_id) AS feishu_record_id,
                  COALESCE(pq.labor_status, l.status) AS status, l.updated_at,
                  ${productionCustomerSql} AS customer
           FROM labor_fee_confirmations l
           JOIN production_quotes pq ON pq.id = l.production_quote_id
           WHERE l.deleted_at IS NULL AND pq.deleted_at IS NULL
             AND ${testRecordListSql('pq')}
             AND (
               pq.feishu_record_id ILIKE $1 ESCAPE '\\'
               OR l.feishu_record_id ILIKE $1 ESCAPE '\\'
               OR ($2::uuid IS NOT NULL AND (l.id = $2::uuid OR pq.id = $2::uuid))
               OR ${productionCustomerSql} ILIKE $1 ESCAPE '\\'
             )
           ORDER BY l.updated_at DESC
           LIMIT 20`,
          [like, uuid],
        ),
        pool!.query<AdminRecordRow>(
          `SELECT c.id, pq.feishu_record_id, COALESCE(pq.contract_status, c.status) AS status, c.updated_at,
                  ${productionCustomerSql} AS customer
           FROM supplier_contracts c
           JOIN production_quotes pq ON pq.id = c.production_quote_id
           WHERE c.deleted_at IS NULL AND pq.deleted_at IS NULL
             AND ${testRecordListSql('pq')}
             AND (
               pq.feishu_record_id ILIKE $1 ESCAPE '\\'
               OR ($2::uuid IS NOT NULL AND (c.id = $2::uuid OR pq.id = $2::uuid))
               OR ${productionCustomerSql} ILIKE $1 ESCAPE '\\'
             )
           ORDER BY c.updated_at DESC
           LIMIT 20`,
          [like, uuid],
        ),
      ])
      const records = [
        ...quotes.rows.map((row) => ({ kind: 'quote' as const, row })),
        ...labors.rows.map((row) => ({ kind: 'labor' as const, row })),
        ...contracts.rows.map((row) => ({ kind: 'contract' as const, row })),
      ].sort((left, right) => right.row.updated_at.getTime() - left.row.updated_at.getTime()).slice(0, 40)
      return {
        query,
        records: records.map((item) => publicAdminRecord(item.kind, item.row)),
      }
    } catch (error) {
      request.log.error({ err: error }, 'Admin record lookup failed')
      return reply.code(500).send({ error: 'admin_lookup_unavailable', requestId: request.id })
    }
  })
}
