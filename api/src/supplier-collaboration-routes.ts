import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getContractWorkspaceRoles } from './labor-workspace-access.js'
import {
  collectCollaborationAttachmentRefs,
  enqueueSupplierCollaborationEvent,
  loadCollaborationContractData,
  resolveCollaborationAttachments,
  sha256Hex,
  verifyCollaborationSignature,
  type CollaborationConfig,
} from './supplier-collaboration-outbox.js'
import { loadExportImage } from './contract-export-media.js'
import { buildCollaborationContractSnapshot, collaborationDigest } from './supplier-collaboration-snapshot.js'

const redeliverySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('resend'), eventId: z.string().min(1).max(200) }),
  z.object({ mode: z.literal('backfill'), contractId: z.string().uuid() }),
])

export async function registerSupplierCollaborationRoutes(
  app: FastifyInstance,
  config: AppConfig,
  pool: Pool | null,
  collaborationConfig?: CollaborationConfig,
) {
  // 接口003：单合同只读补查
  app.get<{ Params: { contractId: string } }>(
    '/api/integrations/supplier-collaboration/contracts/:contractId',
    async (request, reply) => {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      if (!collaborationConfig) return reply.code(503).send({ error: 'collaboration_not_configured' })
      if (!verifyCollaborationSignature(request, collaborationConfig, request.params.contractId)) {
        return reply.code(401).send({ error: 'invalid_collaboration_signature' })
      }
      if (!z.string().uuid().safeParse(request.params.contractId).success) {
        return reply.code(404).send({ error: 'contract_not_found' })
      }
      const loaded = await loadCollaborationContractData(pool, request.params.contractId)
      if (!loaded) return reply.code(404).send({ error: 'contract_not_found' })
      const dataScope = loaded.row.test_record_owner_union_id ? '隔离测试' : '正式业务'
      if (collaborationConfig.dataScope && collaborationConfig.dataScope !== dataScope) {
        return reply.code(403).send({ error: 'data_scope_mismatch' })
      }
      const attachmentRefs = collectCollaborationAttachmentRefs(loaded.row, loaded.related, loaded.notes?.images ?? [])
      const { attachments, attachmentsComplete } = await resolveCollaborationAttachments(
        pool,
        config,
        loaded.row.id,
        attachmentRefs,
      )
      const snapshot = buildCollaborationContractSnapshot({
        row: loaded.row,
        related: loaded.related,
        supplierNotes: loaded.notes?.text ?? '',
        supplierNoteImages: loaded.notes?.images ?? [],
        followerNames: loaded.followerNames,
        configuredDueDays: loaded.configuredDueDays,
        firstIssuedAt: loaded.syncState?.first_issued_at ? new Date(loaded.syncState.first_issued_at) : null,
        firstDueDate: loaded.syncState?.first_due_date ? String(loaded.syncState.first_due_date).slice(0, 10) : null,
        firstLeadTimeDays: loaded.syncState?.first_lead_time_days ?? null,
        firstDateBasis: loaded.syncState?.first_date_basis ?? null,
        attachments,
        attachmentsComplete,
      })
      return reply.send({
        合同永久编号: loaded.row.id,
        当前同步序号: Number(loaded.syncState?.last_sync_seq ?? 0),
        数据范围: dataScope,
        内容摘要: collaborationDigest(snapshot),
        合同快照: snapshot,
      })
    },
  )

  // 接口004：单合同获准附件读取
  app.get<{ Params: { contractId: string; attachmentId: string } }>(
    '/api/integrations/supplier-collaboration/contracts/:contractId/attachments/:attachmentId',
    async (request, reply) => {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      if (!collaborationConfig) return reply.code(503).send({ error: 'collaboration_not_configured' })
      if (!verifyCollaborationSignature(request, collaborationConfig, request.params.attachmentId)) {
        return reply.code(401).send({ error: 'invalid_collaboration_signature' })
      }
      if (!z.string().uuid().safeParse(request.params.contractId).success) {
        return reply.code(404).send({ error: 'contract_not_found' })
      }
      const loaded = await loadCollaborationContractData(pool, request.params.contractId)
      if (!loaded) return reply.code(404).send({ error: 'contract_not_found' })
      const dataScope = loaded.row.test_record_owner_union_id ? '隔离测试' : '正式业务'
      if (collaborationConfig.dataScope && collaborationConfig.dataScope !== dataScope) {
        return reply.code(403).send({ error: 'data_scope_mismatch' })
      }
      const approved = collectCollaborationAttachmentRefs(loaded.row, loaded.related, loaded.notes?.images ?? [])
      const matched = approved.find((item) => item.attachmentId === request.params.attachmentId)
      if (!matched) return reply.code(404).send({ error: 'attachment_not_found' })
      const image = await loadExportImage(pool, config, matched.ref)
      if (!image?.buffer?.length) return reply.code(404).send({ error: 'attachment_unavailable' })
      const digest = sha256Hex(image.buffer)
      return reply
        .header('content-type', image.contentType || 'application/octet-stream')
        .header('x-aibj-attachment-digest', digest)
        .header('x-aibj-attachment-category', encodeURIComponent(matched.category))
        .header('cache-control', 'private, no-store')
        .send(image.buffer)
    },
  )

  // 接口005：补推与原事件重发管理入口（仅超管内部调用）
  app.post('/api/integrations/supplier-collaboration/redeliveries', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!roles.has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
    const parsed = redeliverySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_redelivery_request' })

    if (parsed.data.mode === 'resend') {
      const updated = await pool.query<{ event_id: string; sync_seq: string }>(
        `UPDATE supplier_collaboration_outbox
            SET status = 'pending', next_attempt_at = now(), updated_at = now(), last_error = NULL
          WHERE event_id = $1
          RETURNING event_id, sync_seq`,
        [parsed.data.eventId],
      )
      if (!updated.rowCount) return reply.code(404).send({ error: 'event_not_found' })
      return reply.send({ ok: true, mode: 'resend', eventId: updated.rows[0]!.event_id, syncSeq: Number(updated.rows[0]!.sync_seq) })
    }

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await enqueueSupplierCollaborationEvent(client, {
        contractId: parsed.data.contractId,
        env: collaborationConfig?.env ?? '开发',
        eventType: '历史补推',
        config,
      })
      await client.query('COMMIT')
      if (!result) return reply.code(404).send({ error: 'contract_not_found' })
      return reply.send({ ok: true, mode: 'backfill', ...result })
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  })

  // 处理08：内部失败队列与发送凭证查看入口（仅超管）
  app.get<{ Querystring: { status?: string; limit?: string } }>(
    '/api/integrations/supplier-collaboration/outbox',
    async (request, reply) => {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const roles = await getContractWorkspaceRoles(pool, session)
      if (!roles.has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
      const status = request.query.status?.trim()
      const limit = Math.min(200, Math.max(1, Number(request.query.limit ?? 50) || 50))
      const validStatuses = ['pending', 'failed', 'dead', 'sent']
      const rows = status && validStatuses.includes(status)
        ? await pool.query(
          `SELECT event_id, contract_id, sync_seq, event_type, data_scope, status, attempts,
                  last_error, receipt_id, business_status, next_attempt_at, sent_at, created_at
             FROM supplier_collaboration_outbox
            WHERE status = $1
            ORDER BY created_at DESC
            LIMIT $2`,
          [status, limit],
        )
        : await pool.query(
          `SELECT event_id, contract_id, sync_seq, event_type, data_scope, status, attempts,
                  last_error, receipt_id, business_status, next_attempt_at, sent_at, created_at
             FROM supplier_collaboration_outbox
            ORDER BY created_at DESC
            LIMIT $1`,
          [limit],
        )
      return reply.send({ items: rows.rows })
    },
  )

  // 处理08：按已下发归档补漏入队（仅超管）
  app.post('/api/integrations/supplier-collaboration/reconcile', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!roles.has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
    const missing = await pool.query<{ contract_id: string }>(
      `SELECT c.id AS contract_id
         FROM supplier_contracts c
         JOIN production_quotes pq ON pq.id = c.production_quote_id
         LEFT JOIN supplier_contract_sync_state s ON s.contract_id = c.id
        WHERE c.deleted_at IS NULL
          AND pq.deleted_at IS NULL
          AND c.status IN ('已下发', '合同已变更')
          AND s.contract_id IS NULL
        ORDER BY c.created_at ASC
        LIMIT 200`,
    )
    let reconciledCount = 0
    let skippedCount = 0
    for (const item of missing.rows) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const res = await enqueueSupplierCollaborationEvent(client, {
          contractId: item.contract_id,
          env: collaborationConfig?.env ?? '开发',
          eventType: '历史补推',
          config,
        })
        await client.query('COMMIT')
        if (res && !res.skipped) reconciledCount += 1
        else skippedCount += 1
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }
    return reply.send({ ok: true, scanned: missing.rows.length, reconciledCount, skippedCount })
  })
}
