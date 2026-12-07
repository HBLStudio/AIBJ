import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { requireDataTableAccess } from './data-table-permissions.js'

export type SupplierRosterExportRow = {
  supplier_code: string | null
  supplier_name: string
  name_history: string[]
  purchaser_union_id: string | null
  purchaser_name: string | null
  lead_time: string | null
  is_active: boolean
  identity_status?: string
}

export async function buildSupplierRosterWorkbook(rows: readonly SupplierRosterExportRow[]) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = '尚达 PCM'
  workbook.created = new Date()
  const sheet = workbook.addWorksheet('供应商花名册')
  sheet.columns = [
    { header: '供应商唯一编号', key: 'code', width: 18 },
    { header: '供应商名称', key: 'name', width: 32 },
    { header: '历史曾用名', key: 'history', width: 40 },
    { header: '采购员', key: 'purchaser', width: 24 },
    { header: '采购员飞书统一身份', key: 'purchaserId', width: 34 },
    { header: '货期', key: 'leadTime', width: 18 },
    { header: '状态', key: 'status', width: 14 },
    { header: '名称核对状态', key: 'identityStatus', width: 32 },
  ]
  sheet.getRow(1).font = { bold: true }
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  for (const row of rows) sheet.addRow({
    code: row.supplier_code ?? '', name: row.supplier_name,
    history: row.name_history.join('；'), purchaser: row.purchaser_name ?? '',
    purchaserId: row.purchaser_union_id ?? '', leadTime: row.lead_time ?? '',
    status: row.is_active ? '有效' : '已删除',
    identityStatus: row.identity_status ?? '待核对',
  })
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

export async function loadSupplierRosterExportRows(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<SupplierRosterExportRow>(
    `SELECT r.supplier_code, BTRIM(COALESCE(r.payload #>> '{fields,供应商名称}', '')) AS supplier_name,
            COALESCE(h.names, ARRAY[]::text[]) AS name_history,
            NULLIF(BTRIM(COALESCE(r.payload #>> '{fields,采购员,0}', r.payload #>> '{fields,采购员}', '')), '') AS purchaser_union_id,
            u.name AS purchaser_name,
            NULLIF(BTRIM(COALESCE(r.payload #>> '{fields,货期,0}', r.payload #>> '{fields,货期}', '')), '') AS lead_time,
            r.deleted_at IS NULL AS is_active,
            CASE WHEN r.supplier_code IS NULL THEN '尚未分配唯一编号'
                 WHEN (SELECT COUNT(DISTINCT h2.supplier_code) FROM supplier_name_history h2 WHERE h2.name = BTRIM(COALESCE(r.payload #>> '{fields,供应商名称}', ''))) > 1 THEN '同名或历史名称重叠，待核对'
                 ELSE '名称对应单一编号' END AS identity_status
       FROM reference_records r
       LEFT JOIN users u ON u.feishu_union_id = NULLIF(BTRIM(COALESCE(r.payload #>> '{fields,采购员,0}', r.payload #>> '{fields,采购员}', '')), '')
       LEFT JOIN LATERAL (SELECT array_agg(x.name ORDER BY x.first_seen) AS names FROM (
          SELECT name, MIN(recorded_at) AS first_seen FROM supplier_name_history WHERE supplier_code = r.supplier_code GROUP BY name
       ) x) h ON true
      WHERE r.category = $1
      ORDER BY r.created_at, r.id`, [SUPPLIER_ROSTER_TABLE],
  )
  return result.rows
}

export async function registerSupplierRosterExportRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/data/suppliers/export.xlsx', async (request, reply) => {
    const access = await requireDataTableAccess(request, reply, config, pool, SUPPLIER_ROSTER_TABLE)
    if (!access) return
    try {
      const rows = await loadSupplierRosterExportRows(access.pool)
      const buffer = await buildSupplierRosterWorkbook(rows)
      return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', 'attachment; filename="supplier-roster.xlsx"; filename*=UTF-8\'\'%E4%BE%9B%E5%BA%94%E5%95%86%E8%8A%B1%E5%90%8D%E5%86%8C.xlsx')
        .header('cache-control', 'no-store').send(buffer)
    } catch (error) {
      request.log.error({ err: error, requestId: request.id }, 'Supplier roster export failed')
      return reply.code(503).send({ error: 'supplier_roster_export_unavailable', requestId: request.id })
    }
  })
}
