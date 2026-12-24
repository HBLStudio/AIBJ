import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { withTransaction } from '../../shared/db.js'
import { getSessionUser } from './feishu-auth.js'
import { getContractWorkspaceRoles } from './labor-workspace-access.js'
import {
  collectCollaborationAttachmentRefs,
  collaborationProductionJoin,
  collaborationScopeSql,
  enqueueSupplierCollaborationEvent,
  loadCollaborationContractData,
  resolveCollaborationAttachments,
  sha256Hex,
  verifyCollaborationSignature,
  type CollaborationConfig,
} from './supplier-collaboration-outbox.js'
import { loadExportImage } from './contract-export-media.js'
import { buildCollaborationContractSnapshot, collaborationDigest } from './supplier-collaboration-snapshot.js'
import type { CollaborationAttachment, CollaborationEventPayload } from './supplier-collaboration-snapshot.js'
import { listCollaborationImageApprovals, previewCollaborationReviewImage } from './supplier-collaboration-versioned-images.js'
import { insertContractSaveRecord } from './contract-save-records.js'
import { canViewTestRecords } from './test-record-scope.js'
import { lockProductionOrdersByQuoteIds } from './production-labor-entry.js'
import { pushCollaborationPersonnel } from './supplier-collaboration-personnel.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { isCollaborationActiveContractStatus } from '../../shared/collaboration-contract-status.js'

const approvedImages = z.array(z.object({
  attachmentId: z.string().regex(/^[a-f0-9]{64}$/),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()).max(30)

const redeliverySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('resend'), eventId: z.string().min(1).max(200) }),
  z.object({ mode: z.literal('backfill'), contractId: z.string().uuid(),
    supplierCode: z.string().regex(/^SUP-\d{5,}$/).optional(),
    expectedSequence: z.number().int().nonnegative().safe().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
    imagePolicy: z.literal('pending').optional(),
    approvedImages: approvedImages.optional(),
  }).strict(),
])

export async function registerSupplierCollaborationRoutes(
  app: FastifyInstance,
  config: AppConfig,
  pool: Pool | null,
  collaborationConfig?: CollaborationConfig,
) {
  const versioned = config.SUPPLIER_COLLABORATION_SNAPSHOT_V2 === 'true'
  const reviewImageInput = (loaded: NonNullable<Awaited<ReturnType<typeof loadCollaborationContractData>>>) => ({
    production: loaded.row.collaboration_production,
    contract: loaded.row,
    otherRefs: collectCollaborationAttachmentRefs(loaded.row, loaded.related, loaded.notes?.images ?? [])
      .filter(item => item.category === '供应商备注' || item.category === '包装' || item.category === 'LOGO'),
  })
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
      const loaded = await loadCollaborationContractData(pool, request.params.contractId, versioned)
      if (!loaded) return reply.code(404).send({ error: 'contract_not_found' })
      const dataScope = loaded.row.test_record_owner_union_id ? '隔离测试' : '正式业务'
      if (collaborationConfig.dataScope && collaborationConfig.dataScope !== dataScope) {
        return reply.code(403).send({ error: 'data_scope_mismatch' })
      }
      if (versioned) {
        const last = await pool.query<{ payload: CollaborationEventPayload }>(
          `SELECT payload FROM supplier_collaboration_outbox WHERE contract_id=$1 AND sync_seq=$2 AND data_scope=$3 AND payload->>'运行环境'=$4`,
          [loaded.row.id, Number(loaded.syncState?.last_sync_seq ?? 0), dataScope, collaborationConfig.env],
        )
        const payload = last.rows[0]?.payload
        if (!payload) return reply.code(404).send({ error: 'contract_snapshot_not_found' })
        return reply.send({ 合同永久编号: loaded.row.id, 当前同步序号: payload.同步序号, 数据范围: dataScope,
          内容摘要: payload.内容摘要, 合同快照: payload.合同快照 })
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
  app.get<{ Params: { contractId: string; attachmentId: string }; Querystring: { version?: string } }>(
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
      const loaded = await loadCollaborationContractData(pool, request.params.contractId, versioned)
      if (!loaded) return reply.code(404).send({ error: 'contract_not_found' })
      const dataScope = loaded.row.test_record_owner_union_id ? '隔离测试' : '正式业务'
      if (collaborationConfig.dataScope && collaborationConfig.dataScope !== dataScope) {
        return reply.code(403).send({ error: 'data_scope_mismatch' })
      }
      if ((versioned || request.query.version !== undefined) && (loaded.row.deleted_at
        || !isCollaborationActiveContractStatus(loaded.row.contract_status))) {
        return reply.code(404).send({ error: 'attachment_not_found' })
      }
      if (request.query.version !== undefined) {
        const version = z.string().min(1).max(200).safeParse(request.query.version)
        if (!version.success || !loaded.row.supplier_code || !loaded.row.purchaser_union_id) {
          return reply.code(404).send({ error: 'attachment_not_found' })
        }
        const result = await pool.query<{ manifest: CollaborationAttachment; content: Buffer }>(
          `SELECT manifest, content FROM supplier_collaboration_attachment_versions
           WHERE contract_id=$1 AND attachment_id=$2 AND version=$3 AND supplier_code=$4 AND data_scope=$5 AND revoked_at IS NULL`,
          [loaded.row.id, request.params.attachmentId, version.data, loaded.row.supplier_code, dataScope],
        )
        const file = result.rows[0]
        if (!file || file.content.length !== file.manifest.字节数 || sha256Hex(file.content) !== file.manifest.内容摘要) {
          return reply.code(404).send({ error: 'attachment_not_found' })
        }
        return reply.header('content-type', file.manifest.实际类型)
          .header('x-aibj-attachment-digest', file.manifest.内容摘要)
          .header('x-aibj-attachment-category', encodeURIComponent(file.manifest.分类))
          .header('cache-control', 'private, no-store').send(file.content)
      }
      const approved = collectCollaborationAttachmentRefs(loaded.row, loaded.related, loaded.notes?.images ?? [])
      const matched = approved.find((item) => item.attachmentId === request.params.attachmentId)
      if (!matched) return reply.code(404).send({ error: 'attachment_not_found' })
      const image = await loadExportImage(pool, config, matched.ref)
      if (!image?.buffer?.length) return reply.code(404).send({ error: 'attachment_unavailable' })
      const digest = sha256Hex(image.buffer)
      if (versioned) {
        const historical = await pool.query<{ manifest: CollaborationAttachment }>(
          `SELECT attachment AS manifest FROM supplier_collaboration_outbox event
           CROSS JOIN LATERAL jsonb_array_elements(event.payload #> '{合同快照,附件清单}') attachment
           WHERE event.contract_id=$1 AND event.data_scope=$2 AND event.payload->>'运行环境'=$3
             AND NOT ((event.payload->'合同快照') ? '图片栏状态')
             AND attachment->>'附件编号'=$4 AND attachment->>'内容摘要'=$5
             AND attachment->>'分类'=$6 AND event.payload #>> '{合同快照,供应商永久编号}' = $7
           LIMIT 1`,
          [loaded.row.id, dataScope, collaborationConfig.env, matched.attachmentId, digest, matched.category, loaded.row.supplier_code],
        )
        if (!historical.rowCount) return reply.code(404).send({ error: 'attachment_not_found' })
        return reply.header('content-type', historical.rows[0]!.manifest.实际类型)
          .header('x-aibj-attachment-digest', digest)
          .header('x-aibj-attachment-category', encodeURIComponent(matched.category))
          .header('cache-control', 'private, no-store').send(image.buffer)
      }
      return reply
        .header('content-type', image.contentType || 'application/octet-stream')
        .header('x-aibj-attachment-digest', digest)
        .header('x-aibj-attachment-category', encodeURIComponent(matched.category))
        .header('cache-control', 'private, no-store')
        .send(image.buffer)
    },
  )

  app.get<{ Params: { contractId: string } }>('/api/integrations/supplier-collaboration/review/:contractId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool || !collaborationConfig || !versioned) return reply.code(503).send({ error: 'collaboration_not_configured' })
    if (!(await getContractWorkspaceRoles(pool, session)).has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
    if (!z.string().uuid().safeParse(request.params.contractId).success) return reply.code(404).send({ error: 'contract_not_found' })
    const loaded = await loadCollaborationContractData(pool, request.params.contractId, versioned)
    if (!loaded || loaded.row.deleted_at || !isCollaborationActiveContractStatus(loaded.row.contract_status)
      || (loaded.row.test_record_owner_union_id && !canViewTestRecords(session.unionId))) return reply.code(404).send({ error: 'contract_not_found' })
    const scope = loaded.row.test_record_owner_union_id ? '隔离测试' : '正式业务'
    if (collaborationConfig.dataScope !== scope) return reply.code(404).send({ error: 'contract_not_found' })
    const attachments = await listCollaborationImageApprovals(pool, config, reviewImageInput(loaded))
    return { contractId: loaded.row.id, expectedSequence: Number(loaded.syncState?.last_sync_seq ?? 0), attachments }
  })

  app.get<{ Params: { contractId: string; attachmentId: string }; Querystring: { sourceDigest?: string } }>(
    '/api/integrations/supplier-collaboration/review/:contractId/attachments/:attachmentId', async (request, reply) => {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool || !collaborationConfig?.dataScope || !versioned) return reply.code(503).send({ error: 'collaboration_not_configured' })
      if (!(await getContractWorkspaceRoles(pool, session)).has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
      const { contractId, attachmentId } = request.params
      const sourceDigest = z.string().regex(/^[a-f0-9]{64}$/).safeParse(request.query.sourceDigest)
      if (!sourceDigest.success || !z.string().uuid().safeParse(contractId).success) return reply.code(404).send({ error: 'attachment_not_found' })
      const loaded = await loadCollaborationContractData(pool, contractId, true)
      const scope = loaded?.row.test_record_owner_union_id ? '隔离测试' : '正式业务'
      if (!loaded || loaded.row.deleted_at || !isCollaborationActiveContractStatus(loaded.row.contract_status)
        || scope !== collaborationConfig.dataScope || (scope === '隔离测试' && !canViewTestRecords(session.unionId))) {
        return reply.code(404).send({ error: 'attachment_not_found' })
      }
      const preview = await previewCollaborationReviewImage(pool, config, reviewImageInput(loaded), attachmentId, sourceDigest.data)
      if (!preview) return reply.code(404).send({ error: 'attachment_not_found' })
      return reply.header('content-type', preview.type).header('cache-control', 'private, no-store').send(preview.content)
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
          WHERE event_id = $1 AND ($2::text IS NULL OR payload->>'运行环境'=$2)
            AND ($3::text IS NULL OR data_scope=$3) AND ($4 OR data_scope='正式业务')
          RETURNING event_id, sync_seq`,
        [parsed.data.eventId, collaborationConfig?.env ?? null, collaborationConfig?.dataScope ?? null, canViewTestRecords(session.unionId)],
      )
      if (!updated.rowCount) return reply.code(404).send({ error: 'event_not_found' })
      return reply.send({ ok: true, mode: 'resend', eventId: updated.rows[0]!.event_id, syncSeq: Number(updated.rows[0]!.sync_seq) })
    }

    const client = await pool.connect()
    let discard = false
    const onError = () => { discard = true }
    client.on?.('error', onError)
    try {
      await client.query('BEGIN')
      const { contractId, supplierCode, expectedSequence, reason, approvedImages, imagePolicy } = parsed.data
      if (versioned) {
        if (!collaborationConfig?.dataScope || !supplierCode || expectedSequence === undefined || !reason) {
          await client.query('ROLLBACK')
          return reply.code(400).send({ error: 'collaboration_backfill_review_required' })
        }
        if (imagePolicy === 'pending' && approvedImages?.length) {
          await client.query('ROLLBACK')
          return reply.code(400).send({ error: 'collaboration_pending_images_cannot_include_approvals' })
        }
        const source = (await client.query<{ production_quote_id: string }>(
          'SELECT production_quote_id FROM supplier_contracts WHERE id=$1 AND deleted_at IS NULL', [contractId],
        )).rows[0]
        if (!source) throw new Error('collaboration_contract_changed')
        await lockProductionOrdersByQuoteIds(client, [source.production_quote_id])
        const quote = (await client.query<{
          purchaser_union_id: string | null; supplier_code: string | null; production_supplier_code: string | null
          data_scope: '隔离测试' | '正式业务'
        }>(
          `SELECT pq.purchaser_union_id, pq.supplier_code, collaboration_source.supplier_code AS production_supplier_code,
                  (${collaborationScopeSql}) AS data_scope
             FROM production_quotes pq JOIN supplier_contracts c ON c.production_quote_id=pq.id
             ${collaborationProductionJoin}
            WHERE pq.id=$1 AND pq.deleted_at IS NULL AND c.id=$2 FOR UPDATE OF pq`, [source.production_quote_id, contractId],
        )).rows[0]
        const contract = (await client.query<{ supplier_code: string | null; supplier_name: string; status: string }>(
          'SELECT supplier_code,supplier_name,status FROM supplier_contracts WHERE id=$1 AND production_quote_id=$2 AND deleted_at IS NULL FOR UPDATE',
          [contractId, source.production_quote_id],
        )).rows[0]
        if (!quote || !contract || !isCollaborationActiveContractStatus(contract.status)) throw new Error('collaboration_contract_changed')
        if (quote.data_scope !== collaborationConfig.dataScope || (quote.data_scope === '隔离测试' && !canViewTestRecords(session.unionId))) {
          throw new Error('collaboration_contract_changed')
        }
        const roster = (await client.query<{ purchaser: string }>(
          `SELECT u.feishu_union_id AS purchaser FROM reference_records r
           JOIN users u ON u.feishu_union_id=BTRIM(COALESCE(r.payload#>>'{fields,采购员,0}',r.payload#>>'{fields,采购员}')) AND u.is_active
           JOIN supplier_name_history h ON h.supplier_code=r.supplier_code AND h.name=$2
           WHERE r.supplier_code=$1 AND r.category='供应商花名册' AND r.deleted_at IS NULL FOR SHARE OF r,u`,
          [supplierCode, contract.supplier_name],
        )).rows[0]
        const existingCodes = [contract.supplier_code, quote.supplier_code, quote.production_supplier_code]
        if (!roster || roster.purchaser !== quote.purchaser_union_id || existingCodes.some(code => code && code !== supplierCode)) {
          throw new Error('collaboration_supplier_identity_unavailable')
        }
        if (!(await getContractWorkspaceRoles(client as unknown as Pool, session)).has('super_admin')) throw new Error('collaboration_review_forbidden')
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`collab:${contractId}`])
        const current = (await client.query<{ last_sync_seq: string }>(
          'SELECT last_sync_seq FROM supplier_contract_sync_state WHERE contract_id=$1', [contractId],
        )).rows[0]
        if (Number(current?.last_sync_seq ?? 0) !== expectedSequence) throw new Error('collaboration_contract_changed')
        if (!contract.supplier_code) {
          const approval = await client.query(
            `INSERT INTO supplier_collaboration_identity_approvals (contract_id, supplier_code, purchaser_union_id, approved_by)
             VALUES ($1,$2,$3,$4) ON CONFLICT (contract_id) DO NOTHING RETURNING supplier_code`,
            [contractId, supplierCode, roster.purchaser, session.userId],
          )
          if (!approval.rowCount && !(await client.query(
            'SELECT 1 FROM supplier_collaboration_identity_approvals WHERE contract_id=$1 AND supplier_code=$2 AND purchaser_union_id=$3',
            [contractId, supplierCode, roster.purchaser],
          )).rowCount) throw new Error('collaboration_supplier_identity_unavailable')
        }
      }
      const result = await enqueueSupplierCollaborationEvent(client, {
        contractId,
        env: collaborationConfig?.env ?? '开发',
        eventType: '历史补推',
        config,
        actorId: versioned ? session.userId ?? undefined : undefined,
        imageApprovals: versioned ? approvedImages : undefined,
        forcePendingImages: versioned && imagePolicy === 'pending',
      })
      if (!result && versioned) throw new Error('collaboration_contract_changed')
      if (versioned && result && !result.skipped) {
        await insertContractSaveRecord(client, {
          contractId, actorId: session.userId, action: 'contract.collaboration.backfill',
          beforeValue: { 同步序号: expectedSequence },
          afterValue: { 供应商唯一编号: supplierCode, 新同步序号: result.syncSeq, 核对依据: reason, 获准图片: approvedImages ?? [] },
        })
      }
      await client.query('COMMIT')
      if (!result) return reply.code(404).send({ error: 'contract_not_found' })
      return reply.send({ ok: true, mode: 'backfill', ...result })
    } catch (error) {
      try { await client.query('ROLLBACK') } catch { discard = true }
      const code = error instanceof Error ? error.message : ''
      if (code === 'collaboration_review_forbidden') return reply.code(403).send({ error: code })
      if (['collaboration_contract_changed', 'collaboration_supplier_identity_unavailable', 'collaboration_attachment_approval_changed'].includes(code)) return reply.code(409).send({ error: code })
      throw error
    } finally {
      client.removeListener?.('error', onError)
      client.release(discard)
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
      const rows = await pool.query(
          `SELECT o.event_id, o.contract_id, bri.business_id AS contract_business_id,
                  c.supplier_name, o.sync_seq, o.event_type, o.data_scope, o.status, o.attempts,
                  o.last_error, o.receipt_id, o.business_status, o.next_attempt_at, o.sent_at, o.created_at
             FROM supplier_collaboration_outbox o
             LEFT JOIN supplier_contracts c ON c.id = o.contract_id
             ${businessRecordIdJoin('bri', 'contract', 'o.contract_id')}
            WHERE ($1::text IS NULL OR o.status=$1) AND ($2::text IS NULL OR o.payload->>'运行环境'=$2)
              AND ($3::text IS NULL OR o.data_scope=$3) AND ($4 OR o.data_scope='正式业务')
            ORDER BY o.created_at DESC
            LIMIT $5`,
          [status && validStatuses.includes(status) ? status : null, collaborationConfig?.env ?? null,
            collaborationConfig?.dataScope ?? null, canViewTestRecords(session.unionId), limit],
        )
      return reply.send({ items: rows.rows })
    },
  )

  app.get('/api/integrations/supplier-collaboration/personnel-summary', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!roles.has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
    const counts = await pool.query<{ purchasers: string; followers: string; total: string }>(`
      SELECT
        count(*) FILTER (WHERE buyer)::text AS purchasers,
        count(*) FILTER (WHERE follower)::text AS followers,
        count(*)::text AS total
      FROM (
        SELECT u.feishu_union_id,
          bool_or(r.code = 'purchaser') AS buyer,
          bool_or(r.code = 'order_follower') AS follower
        FROM users u
        JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active
        JOIN roles r ON r.id = ra.role_id AND r.code IN ('purchaser', 'order_follower')
        WHERE u.is_active AND u.feishu_union_id ~ '^on_[A-Za-z0-9_-]+$'
        GROUP BY u.feishu_union_id
      ) roster`)
    const row = counts.rows[0]
    return reply.send({
      configured: Boolean(collaborationConfig?.targetBaseUrl && collaborationConfig?.dataScope),
      env: collaborationConfig?.env ?? null,
      dataScope: collaborationConfig?.dataScope ?? null,
      versionedSnapshot: versioned,
      purchasers: Number(row?.purchasers ?? 0),
      followers: Number(row?.followers ?? 0),
      total: Number(row?.total ?? 0),
    })
  })

  app.post('/api/integrations/supplier-collaboration/personnel-sync', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!roles.has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
    if (!collaborationConfig?.targetBaseUrl || !collaborationConfig?.dataScope) {
      return reply.code(503).send({ error: 'collaboration_not_configured' })
    }
    try {
      await pushCollaborationPersonnel(pool, collaborationConfig)
      return reply.send({ ok: true, syncedAt: new Date().toISOString() })
    } catch (error) {
      request.log.warn({ err: error }, 'Manual supplier collaboration personnel sync failed')
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'collaboration_personnel_sync_failed' })
    }
  })

  // 处理08：按已下发归档补漏入队（仅超管）
  app.post('/api/integrations/supplier-collaboration/reconcile', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!roles.has('super_admin')) return reply.code(403).send({ error: 'forbidden' })
    if (versioned) return reply.code(409).send({ error: 'collaboration_backfill_review_required' })
    const missing = await pool.query<{ contract_id: string }>(
      `SELECT c.id AS contract_id
         FROM supplier_contracts c
         JOIN production_quotes pq ON pq.id = c.production_quote_id
         LEFT JOIN supplier_contract_sync_state s ON s.contract_id = c.id
        WHERE c.deleted_at IS NULL
          AND pq.deleted_at IS NULL
          AND c.status IN ('已下发', '已变更', '已变更已下发', '合同已变更')
          AND s.contract_id IS NULL
        ORDER BY c.created_at ASC
        LIMIT 200`,
    )
    let reconciledCount = 0
    let skippedCount = 0
    for (const item of missing.rows) {
      const res = await withTransaction(pool, (client) =>
        enqueueSupplierCollaborationEvent(client, {
          contractId: item.contract_id,
          env: collaborationConfig?.env ?? '开发',
          eventType: '历史补推',
          config,
        }),
      )
      if (res && !res.skipped) reconciledCount += 1
      else skippedCount += 1
    }
    return reply.send({ ok: true, scanned: missing.rows.length, reconciledCount, skippedCount })
  })
}
