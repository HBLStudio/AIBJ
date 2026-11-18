import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { CONTRACT_EXPORT_XLSX_TYPE } from './contract-export-records.js'
import { requireVisibleContract } from './contract-read.js'
import { canDownloadContractArchive } from './contract-export-isolation.js'
import { loadContractArchiveFile, sameContractArchiveFile } from './contract-export-file.js'

const EXPORT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function resolveBusinessFile(rootDir: string, storagePath: string) {
  const root = path.resolve(rootDir)
  const absolute = path.resolve(root, storagePath)
  const relative = path.relative(root, absolute)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
  return absolute
}

function contentDisposition(fileName: string) {
  return `attachment; filename="contract-export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

export async function registerContractExportDownloadRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string; exportId: string } }>(
    '/api/supplier-contracts/:recordId/exports/:exportId/file',
    async (request, reply) => {
      const loaded = await requireVisibleContract(request, reply, config, pool)
      if (!loaded) return
      const exportId = request.params.exportId.trim()
      if (!EXPORT_ID_RE.test(exportId)) return reply.code(404).send({ error: 'export_not_found' })
      try {
        const row = await loadContractArchiveFile(loaded.pool, exportId, loaded.row.id)
        if (!row) return reply.code(404).send({ error: 'export_not_found' })
        if (!await canDownloadContractArchive(loaded.pool, exportId, loaded.session.unionId, loaded.roles)) {
          return reply.code(404).send({ error: 'export_not_found' })
        }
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
        // Disk reads may wait. Re-read the session, current roles and every
        // contract's scope before returning any of the saved batch's bytes.
        const current = await requireVisibleContract(request, reply, config, pool)
        if (!current) return
        if (!await canDownloadContractArchive(current.pool, exportId, current.session.unionId, current.roles)) {
          return reply.code(404).send({ error: 'export_not_found' })
        }
        if (!sameContractArchiveFile(row, await loadContractArchiveFile(current.pool, exportId, current.row.id))) {
          return reply.code(404).send({ error: 'export_not_found' })
        }
        return reply
          .header('cache-control', 'private, no-store')
          .type(row.content_type || CONTRACT_EXPORT_XLSX_TYPE)
          .header('content-disposition', contentDisposition(row.original_name?.trim() || row.file_name))
          .send(buffer)
      } catch (error) {
        request.log.error({ err: error, exportId, recordId: loaded.recordId }, 'Contract export file download failed')
        return reply.code(500).send({ error: 'admin_export_file_unavailable', requestId: request.id })
      }
    },
  )
}
