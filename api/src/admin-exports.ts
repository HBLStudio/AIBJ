import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { JOB_ID_RE, escapeLike, parseLimit, parsePage, requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { CONTRACT_EXPORT_XLSX_TYPE } from './contract-export-records.js'
import { archiveTestRecordSql } from './test-record-bypass-sql.js'
import { canDownloadContractArchive } from './contract-export-isolation.js'
import { getContractWorkspaceRoles, hasContractWorkspaceAccess } from './labor-workspace-access.js'
import { loadContractArchiveFile, sameContractArchiveFile } from './contract-export-file.js'

type ExportRow = {
  id: string
  file_name: string
  record_count: number
  actor_name: string | null
  exported_at: Date
  file_asset_id: string | null
  related_record_ids: string[] | null
  total: string
}

function contentDisposition(fileName: string) {
  return `attachment; filename="contract-export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

function resolveBusinessFile(rootDir: string, storagePath: string) {
  const root = path.resolve(rootDir)
  const absolute = path.resolve(root, storagePath)
  const relative = path.relative(root, absolute)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
  return absolute
}

function publicExport(row: ExportRow) {
  const relatedRecordIds = (row.related_record_ids ?? []).map((id) => id.trim()).filter(Boolean)
  const downloadable = Boolean(row.file_asset_id)
  return {
    id: row.id,
    fileName: row.file_name,
    recordCount: row.record_count,
    actorName: row.actor_name?.trim() || null,
    exportedAt: row.exported_at,
    relatedRecordIds,
    downloadable,
    href: downloadable ? `/api/admin/exports/${encodeURIComponent(row.id)}/file` : null,
  }
}

export async function registerAdminExportRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: { q?: string; page?: string; limit?: string } }>('/api/admin/exports', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const query = String(request.query.q ?? '').trim()
    const like = query ? `%${escapeLike(query)}%` : null
    const pageSize = parseLimit(request.query.limit, 50)
    const requestedPage = parsePage(request.query.page)
    try {
      const counted = await pool!.query<ExportRow>(
        `SELECT e.id, e.file_name, e.record_count, u.name AS actor_name, e.exported_at, e.file_asset_id,
                array_remove(array_agg(DISTINCT NULLIF(btrim(i.feishu_record_id), '')), NULL) AS related_record_ids,
                count(*) OVER()::text AS total
         FROM contract_export_records e
         LEFT JOIN users u ON u.id = e.actor_id
         LEFT JOIN contract_export_items i ON i.export_id = e.id
         WHERE NOT (${archiveTestRecordSql('e.id')}) AND ($1::text IS NULL
            OR e.file_name ILIKE $1 ESCAPE '\\'
            OR u.name ILIKE $1 ESCAPE '\\'
            OR i.feishu_record_id ILIKE $1 ESCAPE '\\')
         GROUP BY e.id, e.file_name, e.record_count, u.name, e.exported_at, e.file_asset_id
         ORDER BY e.exported_at DESC, e.id DESC
         LIMIT $2`,
        [like, pageSize],
      )
      const total = Number(counted.rows[0]?.total ?? 0)
      const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize) || 1))
      const offset = (page - 1) * pageSize
      const paged = counted.rows.length <= pageSize && page === 1
        ? counted
        : await pool!.query<ExportRow>(
          `SELECT e.id, e.file_name, e.record_count, u.name AS actor_name, e.exported_at, e.file_asset_id,
                  array_remove(array_agg(DISTINCT NULLIF(btrim(i.feishu_record_id), '')), NULL) AS related_record_ids,
                  count(*) OVER()::text AS total
           FROM contract_export_records e
           LEFT JOIN users u ON u.id = e.actor_id
           LEFT JOIN contract_export_items i ON i.export_id = e.id
           WHERE NOT (${archiveTestRecordSql('e.id')}) AND ($1::text IS NULL
              OR e.file_name ILIKE $1 ESCAPE '\\'
              OR u.name ILIKE $1 ESCAPE '\\'
              OR i.feishu_record_id ILIKE $1 ESCAPE '\\')
           GROUP BY e.id, e.file_name, e.record_count, u.name, e.exported_at, e.file_asset_id
           ORDER BY e.exported_at DESC, e.id DESC
           LIMIT $2 OFFSET $3`,
          [like, pageSize, offset],
        )
      return {
        total,
        page,
        pageSize,
        items: paged.rows.map(publicExport),
      }
    } catch (error) {
      request.log.error({ err: error }, 'Admin export list failed')
      return reply.code(500).send({ error: 'admin_exports_unavailable', requestId: request.id })
    }
  })

  app.get<{ Params: { id: string } }>('/api/admin/exports/:id/file', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const id = String(request.params.id ?? '').trim()
    if (!JOB_ID_RE.test(id)) return reply.code(400).send({ error: 'export_not_found' })
    try {
      const roles = await getContractWorkspaceRoles(pool!, access.session)
      if (!hasContractWorkspaceAccess(roles)) return reply.code(403).send({ error: 'contract_workspace_forbidden' })
      if (!await canDownloadContractArchive(pool!, id, access.session.unionId, roles)) {
        return reply.code(404).send({ error: 'export_not_found' })
      }
      const row = await loadContractArchiveFile(pool!, id)
      if (!row) return reply.code(404).send({ error: 'export_not_found' })
      if (!row.storage_path) return reply.code(409).send({ error: 'export_file_missing' })
      const absolute = resolveBusinessFile(config.BUSINESS_DATA_DIR, row.storage_path)
      if (!absolute) return reply.code(409).send({ error: 'export_file_missing' })
      let buffer: Buffer
      try {
        buffer = await fs.readFile(absolute)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return reply.code(409).send({ error: 'export_file_missing' })
        throw error
      }
      if (!buffer.length) return reply.code(409).send({ error: 'export_file_missing' })
      const current = await requireSuperAdmin(request, config, pool)
      if (current.status !== 200) return sendAdminAccessError(request, reply, current.status)
      const currentRoles = await getContractWorkspaceRoles(pool!, current.session)
      if (!hasContractWorkspaceAccess(currentRoles)) return reply.code(403).send({ error: 'contract_workspace_forbidden' })
      if (!await canDownloadContractArchive(pool!, id, current.session.unionId, currentRoles)
        || !sameContractArchiveFile(row, await loadContractArchiveFile(pool!, id))) {
        return reply.code(404).send({ error: 'export_not_found' })
      }
      const fileName = row.original_name?.trim() || row.file_name
      return reply
        .header('cache-control', 'private, no-store')
        .type(row.content_type || CONTRACT_EXPORT_XLSX_TYPE)
        .header('content-disposition', contentDisposition(fileName))
        .send(buffer)
    } catch (error) {
      request.log.error({ err: error, exportId: id }, 'Admin export file download failed')
      return reply.code(500).send({ error: 'admin_export_file_unavailable', requestId: request.id })
    }
  })
}
