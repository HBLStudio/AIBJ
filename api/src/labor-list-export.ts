import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { LABOR_LIST_EXPORT_PATH } from '../../shared/labor-list-export.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess, laborCanReaderExport } from './labor-workspace-access.js'
import { loadRemoteLaborListExportImage } from './labor-list-export-media.js'
import { isStoredFileAssetId, readStoredFileAsset } from './stored-file-asset.js'
import { loadLaborListExportRows, type LaborListExportImageRef } from './labor-list-export-query.js'
import { createLaborListExportWorkbook, LaborListExportError } from './labor-list-export-workbook.js'
import { resolveLaborImageDownloadExtra } from './labor-image-download-context.js'
import { testRecordScopeError } from './test-record-scope.js'

const emptyBody = z.object({}).strict()
const MAX_CONCURRENT_EXPORTS = 2
const MAX_FILE_BYTES = 120 * 1024 * 1024
const failureStatuses: Record<string, number> = {
  labor_list_export_forbidden: 403,
  labor_list_export_invalid: 400,
  labor_list_export_busy: 409,
  labor_list_export_empty: 400,
  labor_list_export_image_unavailable: 503,
  labor_list_export_too_large: 413,
  labor_list_export_invalid_data: 422,
}

async function exportAccess(request: FastifyRequest, reply: FastifyReply, config: AppConfig, pool: Pool) {
  const session = await getSessionUser(request, config, pool)
  if (!session) { reply.code(401).send({ error: 'unauthenticated' }); return null }
  const roles = await getWorkspaceRoles(pool, session)
  if (!hasLaborWorkspaceAccess(roles) || !laborCanReaderExport(roles)
    || !await hasPolicyAction(pool, session, 'labor', 'labor.reader_export')) {
    reply.code(403).send({ error: 'labor_list_export_forbidden' })
    return null
  }
  return { session, roles }
}

export async function loadLaborListExportImage(pool: Pool, config: AppConfig, ref: LaborListExportImageRef, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const token = ref.assetId || ref.fileToken
  // A missing local file stays a missing local file; its id is never sent to Feishu.
  if (isStoredFileAssetId(token)) return readStoredFileAsset(pool, config, token)
  const caller = signal ?? new AbortController().signal
  caller.throwIfAborted()
  // Field definitions may be shared with another reader; detach this export on
  // cancellation without cancelling that shared lookup or starting a late download.
  const extra = await new Promise<string | undefined>((resolve, reject) => {
    const abort = () => reject(caller.reason)
    caller.addEventListener('abort', abort, { once: true })
    if (caller.aborted) { abort(); return }
    void resolveLaborImageDownloadExtra(config, ref).then(
      value => { caller.removeEventListener('abort', abort); if (!caller.aborted) resolve(value) },
      error => { caller.removeEventListener('abort', abort); reject(caller.aborted ? caller.reason : error) },
    )
  })
  caller.throwIfAborted()
  return loadRemoteLaborListExportImage(config, { ...ref, extra }, caller)
}

export async function registerLaborListExportRoute(
  app: FastifyInstance,
  config: AppConfig,
  pool: Pool | null,
  dependencies: {
    createWorkbook?: typeof createLaborListExportWorkbook
    loadImage?: typeof loadLaborListExportImage
    exportTimeoutMs?: number
  } = {},
) {
  const activeUsers = new Set<string>()
  app.post(LABOR_LIST_EXPORT_PATH, async (request, reply) => {
    let lease: string | null = null
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => controller?.abort(new Error('labor_list_export_failed'))
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const access = await exportAccess(request, reply, config, pool)
      if (!access) return
      if (!emptyBody.safeParse(request.body ?? {}).success || Object.keys(request.query as object).some(key => key !== 'scope')) {
        return reply.code(400).send({ error: 'labor_list_export_invalid' })
      }
      const { session, roles } = access
      const scope = (request.query as { scope?: unknown }).scope
      const scopeError = testRecordScopeError(scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      if (activeUsers.has(session.unionId) || activeUsers.size >= MAX_CONCURRENT_EXPORTS) {
        return reply.code(409).send({ error: 'labor_list_export_busy' })
      }
      lease = session.unionId
      activeUsers.add(lease)
      controller = new AbortController()
      timer = setTimeout(cancel, dependencies.exportTimeoutMs ?? 840_000)
      request.raw.once('aborted', cancel)
      reply.raw.once('close', cancel)
      const snapshot = await loadLaborListExportRows(pool, { roles, unionId: session.unionId, scope })
      const createWorkbook = dependencies.createWorkbook ?? createLaborListExportWorkbook
      const loadImage = dependencies.loadImage ?? loadLaborListExportImage
      const imageKey = (_record: unknown, index: number) => {
        const ref = snapshot.imageRefs[index]
        return ref ? JSON.stringify([ref.assetId || ref.fileToken, ref.extra ?? null, ref.source ?? null]) : `empty-${index}`
      }
      const pendingImages = new Map<string, ReturnType<typeof loadLaborListExportImage>>()
      const workbook = await createWorkbook(snapshot.records, {
        exportedAt: snapshot.exportedAt,
        imageKey,
        loadImage: async (record, index) => {
          controller!.signal.throwIfAborted()
          if (request.raw.aborted || reply.raw.destroyed) throw new Error('labor_list_export_failed')
          if (!record.image) return null
          const ref = snapshot.imageRefs[index]
          if (!ref) throw new Error('labor_list_export_image_unavailable')
          const key = imageKey(record, index)
          let pending = pendingImages.get(key)
          if (!pending) {
            pending = loadImage(pool, config, ref, controller!.signal)
              .catch(() => { throw new Error('labor_list_export_image_unavailable') })
              .finally(() => { pendingImages.delete(key) })
            pendingImages.set(key, pending)
          }
          return pending
        },
      })
      if (workbook.buffer.byteLength > MAX_FILE_BYTES) throw new Error('labor_list_export_too_large')
      controller.signal.throwIfAborted()
      if (request.raw.aborted || reply.raw.destroyed) throw new Error('labor_list_export_failed')
      // Large image exports can outlive a session or permission change. Check again before sending data.
      const latest = await exportAccess(request, reply, config, pool)
      if (!latest) return
      if (latest.session.unionId !== session.unionId || latest.session.actingAsRole !== session.actingAsRole) {
        return reply.code(403).send({ error: 'labor_list_export_forbidden' })
      }
      if (session.userId) {
        await pool.query(
          `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
           SELECT $1, $2, 'labor.reader_export', 'labor_fee_confirmation', item.entity_id, '{}'::jsonb, $4::jsonb, 'web'
             FROM jsonb_to_recordset($3::jsonb) AS item(entity_id uuid)`,
          [
            session.userId, session.actingAsRole ?? null,
            JSON.stringify(snapshot.records.map(record => ({ entity_id: record.id }))),
            JSON.stringify({ 导出范围: '全部工费', 导出条数: snapshot.records.length, 导出文件: workbook.fileName, 导出时间: snapshot.exportedAt.toISOString() }),
          ],
        )
      }
      return reply
        .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', `attachment; filename="labor-all.xlsx"; filename*=UTF-8''${encodeURIComponent(workbook.fileName)}`)
        .send(workbook.buffer)
    } catch (error) {
      const name = error instanceof Error ? error.message : ''
      const code = name in failureStatuses ? name : 'labor_list_export_failed'
      request.log.error({ err: error, exportKind: 'labor_list_all' }, 'Labor full list export failed')
      if (!reply.sent) return reply.code(failureStatuses[code] ?? 503).send({
        error: code, requestId: request.id,
        ...(error instanceof LaborListExportError ? { details: error.detail } : {}),
      })
    } finally {
      if (timer) clearTimeout(timer)
      request.raw.off('aborted', cancel)
      reply.raw.off('close', cancel)
      cancel()
      if (lease) activeUsers.delete(lease)
    }
  })
}
