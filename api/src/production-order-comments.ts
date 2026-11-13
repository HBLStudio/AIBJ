import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import {
  commentListVisibleSql,
  commentApprovalLabel,
  parseKeepAttachmentIds,
  parseMentionInputs,
  updateOwnedCommentContent,
  withdrawOwnedComment,
  type MentionInput,
} from './comment-lifecycle.js'
import { canReadPrivateCommentsAcrossScope, parseCommentType, parseRequiredCommentType, updateOwnedCommentType, type CommentType } from './comment-privacy.js'
import { enqueueCommentFeishuNotifications } from './comment-notifications.js'
import { PRODUCTION_MENTION_ROLE_CODES, allowedMentionNames, listMentionCandidates, validMentionUnionIds } from './comment-mentions.js'
import { getSessionUser } from './feishu-auth.js'
import {
  applyProductionVisibility,
  canWriteProductionData,
  getProductionWorkspaceRoles,
  hasProductionWorkspaceAccess,
  productionAssignmentSubmitted,
} from './production-order-access.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-order-workflow.js'
import { productionEntityUrl } from './production-order-notifications.js'

const COMMENT_SELECT = `SELECT c.id, c.author_union_id, c.author_name, u.avatar_url AS author_avatar_url, c.body,
              c.comment_type, c.source_key, c.approval_action, c.created_at, c.withdrawn_at, c.edited_at,
              COALESCE(json_agg(json_build_object('asset_id', a.id, 'original_name', a.original_name, 'content_type', a.content_type)
                ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments,
              COALESCE((SELECT json_agg(json_build_object('unionId', cm.mentioned_union_id, 'name', cm.mentioned_name) ORDER BY cm.created_at)
                FROM production_order_comment_mentions cm WHERE cm.comment_id = c.id), '[]'::json) AS mentions
       FROM production_order_comments c
       LEFT JOIN users u ON u.feishu_union_id = c.author_union_id
       LEFT JOIN production_order_comment_attachments ca ON ca.comment_id = c.id
       LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL`

const COMMENT_GROUP = 'c.id, c.author_union_id, c.author_name, c.body, c.comment_type, c.source_key, c.approval_action, c.created_at, c.withdrawn_at, c.edited_at, u.avatar_url'

type CommentRow = {
  id: string
  author_union_id: string
  author_name: string
  author_avatar_url: string | null
  body: string
  comment_type: CommentType
  source_key: string | null
  approval_action: string | null
  created_at: Date
  withdrawn_at: Date | null
  edited_at: Date | null
  attachments: Array<{ asset_id: string; original_name: string; content_type: string | null }>
  mentions: Array<{ unionId: string; name: string }>
}

type VisibleOrder = { id: string; feishu_record_id: string | null; salesperson_union_id: string | null; handler_union_id: string | null; workflow_status: string | null }

function mapComment(row: CommentRow, recordId: string) {
  return {
    id: row.id,
    authorUnionId: row.author_union_id,
    authorName: row.author_name,
    authorAvatarUrl: row.author_avatar_url,
    body: row.body,
    commentType: row.comment_type ?? 'general',
    sourceKey: row.source_key,
    approvalAction: row.approval_action,
    approvalLabel: commentApprovalLabel(row.approval_action, 'production'),
    createdAt: row.created_at,
    withdrawnAt: row.withdrawn_at,
    editedAt: row.edited_at,
    mentions: row.mentions ?? [],
    attachments: (row.attachments ?? []).map((attachment) => ({
      id: attachment.asset_id,
      name: attachment.original_name,
      contentType: attachment.content_type,
      url: `/api/production-workspace/${encodeURIComponent(recordId)}/comments/assets/${encodeURIComponent(attachment.asset_id)}`,
    })),
  }
}

async function loadVisibleOrder(
  pool: Pool,
  config: AppConfig,
  session: { userId: string | null; unionId: string; actingAsRole?: string | null },
  recordId: string,
  forMutation = false,
): Promise<VisibleOrder | null> {
  const assigned = await getProductionWorkspaceRoles(pool, session)
  // Full-read roles do not grant comment writes, including on historical own comments.
  const roles = forMutation ? new Set([...assigned].filter(role => canWriteProductionData([role]))) : assigned
  if (!hasProductionWorkspaceAccess(roles)) return null
  const conditions = ['po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY), '(po.id::text = $1 OR po.feishu_record_id = $1)']
  const values: Array<string | number | string[]> = [recordId]
  applyProductionVisibility(conditions, values, roles, session.unionId)
  const result = await pool.query<VisibleOrder>(
    `SELECT po.id, po.feishu_record_id, po.salesperson_union_id, po.handler_union_id, po.workflow_status
       FROM production_orders po
      WHERE ${conditions.join(' AND ')}
      LIMIT 1`,
    values,
  )
  return result.rows[0] ?? null
}

async function loadMappedComment(pool: Pool, commentId: string, recordId: string) {
  const result = await pool.query<CommentRow>(
    `${COMMENT_SELECT} WHERE c.id = $1 GROUP BY ${COMMENT_GROUP}`,
    [commentId],
  )
  const row = result.rows[0]
  return row ? mapComment(row, recordId) : null
}

export async function registerProductionOrderCommentRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/comments', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId)
    if (!order) return reply.code(404).send({ error: 'production_order_not_found' })
    const canReadAllComments = await canReadPrivateCommentsAcrossScope(pool, session, 'production')
    const result = await pool.query<CommentRow>(
      `${COMMENT_SELECT}
        WHERE c.production_order_id = $1 AND ${commentListVisibleSql('c', '$2', '$3')}
        GROUP BY ${COMMENT_GROUP}
        ORDER BY c.created_at ASC`,
      [order.id, session.unionId, canReadAllComments],
    )
    return { comments: result.rows.map((row) => mapComment(row, request.params.orderId)) }
  })

  app.get<{ Params: { orderId: string }; Querystring: { query?: string } }>('/api/production-workspace/:orderId/comments/mention-candidates', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId)
    if (!order) return reply.code(404).send({ error: 'production_order_not_found' })
    return { users: await listMentionCandidates(pool, PRODUCTION_MENTION_ROLE_CODES, request.query.query ?? '') }
  })

  app.post<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/comments', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!canWriteProductionData(await getProductionWorkspaceRoles(pool, session))) return reply.code(403).send({ error: 'production_order_read_only' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId, true)
    if (!order) return reply.code(404).send({ error: 'production_order_not_found' })
    let body = ''
    let commentType: CommentType = 'general'
    let mentions: MentionInput[] = []
    const files: Array<{ filename: string; mimetype: string; buffer: Buffer }> = []
    let fileBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'body') body = String(part.value ?? '').trim()
        if (part.type === 'field' && part.fieldname === 'commentType') {
          const parsed = parseCommentType(String(part.value ?? ''))
          if (!parsed) return reply.code(400).send({ error: 'invalid_comment_type' })
          commentType = parsed
        }
        if (part.type === 'field' && part.fieldname === 'mentions') {
          const parsed = parseMentionInputs(String(part.value ?? '[]'))
          if (!parsed) return reply.code(400).send({ error: 'invalid_mentions' })
          mentions = parsed
        }
        if (part.type === 'file') {
          if (files.length >= 9) return reply.code(413).send({ error: 'too_many_comment_images' })
          if (!part.mimetype.startsWith('image/')) return reply.code(400).send({ error: 'comment_images_only' })
          const buffer = await part.toBuffer()
          fileBytes += buffer.byteLength
          if (fileBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          files.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'image_too_large' })
      throw error
    }
    if (!body && files.length === 0) return reply.code(400).send({ error: 'comment_content_required' })
    const commentId = crypto.randomUUID()
    const writtenPaths: string[] = []
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO production_order_comments (id, production_order_id, author_union_id, author_name, body, comment_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [commentId, order.id, session.unionId, session.name, body, commentType],
      )
      for (const file of files) {
        const assetId = crypto.randomUUID()
        const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'image.png'
        const storagePath = path.posix.join('comment-assets', order.id, `${assetId}-${safeName}`)
        const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
        await fs.mkdir(path.dirname(absolutePath), { recursive: true })
        await fs.writeFile(absolutePath, file.buffer)
        writtenPaths.push(absolutePath)
        await client.query(
          `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
           VALUES ($1, $2, $3, $4, $5, $6, 'comment')`,
          [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, crypto.createHash('sha256').update(file.buffer).digest('hex')],
        )
        await client.query('INSERT INTO production_order_comment_attachments (comment_id, asset_id) VALUES ($1, $2)', [commentId, assetId])
      }
      const allowed = await allowedMentionNames(client, PRODUCTION_MENTION_ROLE_CODES, mentions.map((item) => item.unionId))
      const validMentions = validMentionUnionIds(mentions, allowed)
      for (const unionId of validMentions) {
        await client.query(
          'INSERT INTO production_order_comment_mentions (comment_id, mentioned_union_id, mentioned_name) VALUES ($1, $2, $3)',
          [commentId, unionId, allowed.get(unionId)],
        )
      }
      await enqueueCommentFeishuNotifications(client, {
        kind: 'production',
        authorUnionId: session.unionId,
        authorName: session.name,
        body,
        entityId: order.id,
        actionUrl: productionEntityUrl(config, order.feishu_record_id ?? order.id),
        commentId,
        recipients: [...validMentions, order.salesperson_union_id, productionAssignmentSubmitted(order.workflow_status, order.salesperson_union_id, order.handler_union_id) ? order.handler_union_id : null],
      })
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      await Promise.all(writtenPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
      request.log.error({ err: error }, 'Production comment create failed')
      return reply.code(500).send({ error: 'comment_create_failed' })
    } finally {
      client.release()
    }
    const comment = await loadMappedComment(pool, commentId, request.params.orderId)
    if (!comment) return reply.code(500).send({ error: 'comment_create_failed' })
    return { comment }
  })

  app.patch<{ Params: { orderId: string; commentId: string }; Body: { commentType?: unknown } }>('/api/production-workspace/:orderId/comments/:commentId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!canWriteProductionData(await getProductionWorkspaceRoles(pool, session))) return reply.code(403).send({ error: 'production_order_read_only' })
    const nextType = parseRequiredCommentType(request.body?.commentType)
    if (!nextType) return reply.code(400).send({ error: 'invalid_comment_type' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId, true)
    if (!order) return reply.code(404).send({ error: 'production_order_not_found' })
    const updated = await updateOwnedCommentType(pool, {
      table: 'production_order_comments',
      recordColumn: 'production_order_id',
      commentId: request.params.commentId,
      recordId: order.id,
      authorUnionId: session.unionId,
      nextType,
      canMarkQuoterNote: false,
    })
    if (updated.error) return reply.code(updated.status).send({ error: updated.error })
    const comment = await loadMappedComment(pool, request.params.commentId, request.params.orderId)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.put<{ Params: { orderId: string; commentId: string } }>('/api/production-workspace/:orderId/comments/:commentId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!canWriteProductionData(await getProductionWorkspaceRoles(pool, session))) return reply.code(403).send({ error: 'production_order_read_only' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId, true)
    if (!order) return reply.code(404).send({ error: 'production_order_not_found' })
    let body = ''
    let mentions: MentionInput[] = []
    let keepAttachmentIds: string[] | undefined
    const files: Array<{ filename: string; mimetype: string; buffer: Buffer }> = []
    let fileBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'body') body = String(part.value ?? '').trim()
        if (part.type === 'field' && part.fieldname === 'mentions') {
          const parsed = parseMentionInputs(String(part.value ?? '[]'))
          if (!parsed) return reply.code(400).send({ error: 'invalid_mentions' })
          mentions = parsed
        }
        if (part.type === 'field' && part.fieldname === 'keepAttachmentIds') {
          const parsed = parseKeepAttachmentIds(String(part.value ?? ''))
          if (parsed === null) return reply.code(400).send({ error: 'comment_images_invalid' })
          keepAttachmentIds = parsed
        }
        if (part.type === 'file') {
          if (files.length >= 9) return reply.code(413).send({ error: 'too_many_comment_images' })
          if (!part.mimetype.startsWith('image/')) return reply.code(400).send({ error: 'comment_images_only' })
          const buffer = await part.toBuffer()
          fileBytes += buffer.byteLength
          if (fileBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          files.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'image_too_large' })
      throw error
    }
    const client = await pool.connect()
    const writtenPaths: string[] = []
    try {
      await client.query('BEGIN')
      const allowed = await allowedMentionNames(client, PRODUCTION_MENTION_ROLE_CODES, mentions.map((item) => item.unionId))
      const updated = await updateOwnedCommentContent(client, {
        table: 'production_order_comments',
        recordColumn: 'production_order_id',
        attachmentTable: 'production_order_comment_attachments',
        mentionTable: 'production_order_comment_mentions',
        commentId: request.params.commentId,
        recordId: order.id,
        authorUnionId: session.unionId,
        body,
        mentions: validMentionUnionIds(mentions, allowed).map((unionId) => ({ unionId, name: allowed.get(unionId) ?? unionId })),
        keepAttachmentIds,
        files,
        storageDirId: order.id,
        businessDataDir: config.BUSINESS_DATA_DIR,
        writtenPaths,
      })
      if (updated.error) {
        await client.query('ROLLBACK')
        return reply.code(updated.status).send({ error: updated.error })
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      await Promise.all(writtenPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
      request.log.error({ err: error }, 'Production comment edit failed')
      return reply.code(500).send({ error: 'comment_update_failed' })
    } finally {
      client.release()
    }
    const comment = await loadMappedComment(pool, request.params.commentId, request.params.orderId)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.post<{ Params: { orderId: string; commentId: string } }>('/api/production-workspace/:orderId/comments/:commentId/withdraw', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!canWriteProductionData(await getProductionWorkspaceRoles(pool, session))) return reply.code(403).send({ error: 'production_order_read_only' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId, true)
    if (!order) return reply.code(404).send({ error: 'production_order_not_found' })
    const withdrawn = await withdrawOwnedComment(pool, {
      table: 'production_order_comments',
      recordColumn: 'production_order_id',
      commentId: request.params.commentId,
      recordId: order.id,
      authorUnionId: session.unionId,
    })
    if (withdrawn.error) return reply.code(withdrawn.status).send({ error: withdrawn.error })
    const comment = await loadMappedComment(pool, request.params.commentId, request.params.orderId)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.get<{ Params: { orderId: string; assetId: string } }>('/api/production-workspace/:orderId/comments/assets/:assetId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const order = await loadVisibleOrder(pool, config, session, request.params.orderId)
    if (!order) return reply.code(404).send({ error: 'comment_asset_not_found' })
    const canReadAllComments = await canReadPrivateCommentsAcrossScope(pool, session, 'production')
    const result = await pool.query<{ storage_path: string; content_type: string | null }>(
      `SELECT a.storage_path, a.content_type
         FROM file_assets a
         JOIN production_order_comment_attachments ca ON ca.asset_id = a.id
         JOIN production_order_comments c ON c.id = ca.comment_id
        WHERE a.id = $1 AND c.production_order_id = $2 AND a.access_scope = 'comment' AND a.deleted_at IS NULL
          AND ${commentListVisibleSql('c', '$3', '$4')}`,
      [request.params.assetId, order.id, session.unionId, canReadAllComments],
    )
    const asset = result.rows[0]
    if (!asset) return reply.code(404).send({ error: 'comment_asset_not_found' })
    try {
      reply.header('cache-control', 'private, max-age=300').type(asset.content_type || 'application/octet-stream')
      return reply.send(await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, asset.storage_path)))
    } catch {
      return reply.code(404).send({ error: 'comment_asset_not_found' })
    }
  })
}
