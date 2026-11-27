import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { MAX_SUPPLIER_IMPORT_ROWS, resolveSupplierImportRows, type ResolvedSupplierImportRow, type SupplierImportResult } from '../../shared/supplier-roster-import.js'
import { requireDataTableAccess } from './data-table-permissions.js'
import { listPurchaserUsers } from './purchaser-users.js'
import { createReferenceDataRecord } from './reference-data-write.js'

const bodySchema = z.object({ rows: z.array(z.object({
  rowNumber: z.number().int().min(2).max(1_048_576),
  supplierName: z.string().max(200),
  supplierCode: z.string().max(40).optional(),
  purchaser: z.string().max(200),
})).min(1).max(MAX_SUPPLIER_IMPORT_ROWS) })

// Each row uses the existing local transaction, audit and outbox. Replays never overwrite.
export async function applySupplierImport(rows: ResolvedSupplierImportRow[], effects: {
  create: (row: ResolvedSupplierImportRow) => Promise<unknown>
  findExisting: (name: string, supplierCode?: string) => Promise<Array<{ purchaser: string; supplierCode: string | null; nameMatches: boolean }>>
  reportError: (error: unknown, rowNumber: number) => void
}): Promise<SupplierImportResult[]> {
  const results: SupplierImportResult[] = []
  for (const row of rows) {
    const base = { rowNumber: row.rowNumber, supplierName: row.supplierName }
    try {
      const existing = await effects.findExisting(row.supplierName, row.supplierCode)
      if (row.supplierCode && existing.length && existing.some(item => item.supplierCode === row.supplierCode && !item.nameMatches)) {
        results.push({ ...base, status: 'failed', message: '永久编码与供应商名称不匹配；请核对唯一编号。' })
        continue
      }
      if (existing.length) {
        const exact = row.supplierCode ? existing.filter(item => item.supplierCode === row.supplierCode) : existing
        const same = exact.length === 1 && existing.length === 1 && existing[0]!.purchaser === row.purchaserUnionId && existing[0]!.nameMatches
        results.push({ ...base, status: same ? 'existing' : 'failed', message: same ? '已存在相同供应商及采购员，已跳过。' : '供应商已存在、编码不匹配或名称存在重名记录；请使用永久编码核对。' })
        continue
      }
      await effects.create(row)
      results.push({ ...base, status: 'created', message: '已保存到本地，外部同步沿用当前状态。' })
    } catch (error) {
      effects.reportError(error, row.rowNumber)
      results.push({ ...base, status: 'failed', message: '此行未确认保存成功，请重试；已存在的相同记录会自动跳过。' })
    }
  }
  return results
}

export async function registerSupplierRosterImportRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/data/suppliers/import', async (request, reply) => {
    const access = await requireDataTableAccess(request, reply, config, pool, SUPPLIER_ROSTER_TABLE, true)
    if (!access) return
    const parsed = bodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'supplier_import_invalid', message: '导入格式错误，一次最多 200 行。', requestId: request.id })
    let rows: ResolvedSupplierImportRow[]
    try {
      const directory = await listPurchaserUsers(access.pool)
      try { rows = resolveSupplierImportRows(parsed.data.rows, directory.users) } catch (error) {
        return reply.code(400).send({ error: 'supplier_import_invalid', details: error instanceof Error ? error.message : '导入内容无效。', requestId: request.id })
      }
      const results = await applySupplierImport(rows, {
        findExisting: async (name, supplierCode) => {
          const found = await access.pool.query<{ purchaser: string; supplierCode: string | null; nameMatches: boolean }>(
            `SELECT COALESCE(r.payload #>> '{fields,采购员,0}', r.payload #>> '{fields,采购员}', '') AS purchaser,
                    r.supplier_code AS "supplierCode",
                    (BTRIM(COALESCE(r.payload #>> '{fields,供应商名称}', '')) = $3 OR EXISTS(
                      SELECT 1 FROM supplier_name_history h WHERE h.supplier_code = r.supplier_code AND h.name = $3
                    )) AS "nameMatches"
               FROM reference_records r
              WHERE r.category = $1 AND r.deleted_at IS NULL AND (
                ($2::text IS NOT NULL AND r.supplier_code = $2) OR
                ($2::text IS NULL AND (BTRIM(COALESCE(r.payload #>> '{fields,供应商名称}', '')) = $3 OR r.supplier_code IN (SELECT supplier_code FROM supplier_name_history WHERE name = $3)))
              ) ORDER BY r.supplier_code LIMIT 3`,
            [SUPPLIER_ROSTER_TABLE, supplierCode ?? null, name],
          )
          if (!supplierCode) {
            const history = await access.pool.query<{ identities: string }>(
              'SELECT COUNT(DISTINCT supplier_code)::text AS identities FROM supplier_name_history WHERE name = $1', [name])
            if (Number(history.rows[0]?.identities ?? 0) > 1) return [{ purchaser: '', supplierCode: null, nameMatches: false }]
          }
          return found.rows
        },
        create: async row => {
          if (row.supplierCode) throw new Error('supplier_import_code_not_found')
          if (!row.supplierCode) {
            const collision = await access.pool.query<{ code: string }>(
              'SELECT supplier_code AS code FROM supplier_name_history WHERE name = $1 LIMIT 1', [row.supplierName])
            if (collision.rows.length) throw new Error('supplier_import_name_ambiguous_code_required')
          }
          return createReferenceDataRecord(access.pool, {
            category: SUPPLIER_ROSTER_TABLE, fields: { 供应商名称: row.supplierName, 采购员: row.purchaserUnionId },
            actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
          })
        },
        reportError: (error, rowNumber) => request.log.error({ err: error, rowNumber, requestId: request.id }, 'Supplier import row failed'),
      })
      return { results }
    } catch (error) {
      request.log.error({ err: error }, 'Supplier import failed')
      return reply.code(503).send({ error: 'supplier_import_unavailable', message: '导入服务暂不可用，请稍后重试。', requestId: request.id })
    }
  })
}
