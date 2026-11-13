import { laborJobRoles } from './labor-workspace-access.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import {
  commentFingerprint,
  commentListVisibleSql,
  parseMentionInputs,
  readIdempotencyKey,
} from './comment-lifecycle.js'
import { laborCanMarkQuoterNotes, hasLaborQuoterRole } from '../../shared/labor-actions.js'
import {
  commentBroadcasts,
  canReadPrivateCommentsAcrossScope,
  isQuoterMarkedCommentType,
  parseCommentType,
  parseRequiredCommentType,
  updateOwnedCommentType,
  type CommentType,
} from './comment-privacy.js'
import { getSessionUser } from './feishu-auth.js'
import { enqueueLaborCommentArchive } from './labor-comment-archive.js'
import { findLaborCommentMutationTarget, listLaborWorkspaceComments, loadMappedLaborComment, loadMappedLaborWorkspaceComment } from './labor-comment-list.js'
import { registerLaborCommentMutateRoutes } from './labor-comment-mutate.js'
import { loadLocalLaborQuote } from './labor-local-quote.js'
import { enqueueCommentFeishuNotifications, laborCommentRelatedRecipients } from './comment-notifications.js'
import { laborEntityUrl, loadActiveBossUnionIds } from './labor-notifications.js'
import {
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
  laborCanWriteComments,
  loadVisibleLaborRow,
} from './labor-workspace-access.js'
import { laborRelatedQuoteId } from './labor-workspace-map.js'
import { laborBusinessNote } from './labor-business-note.js'
import { payloadFields } from './new-quote-fields.js'
import { LABOR_MENTION_ROLE_CODES, allowedMentionNames, listMentionCandidates, validMentionUnionIds } from './comment-mentions.js'

type MentionInput = { unionId: string; name?: string }

export async function registerLaborCommentRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string } }>('/api/labor-fee-confirmations/:recordId/comments', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    return {
      comments: await listLaborWorkspaceComments(pool, row.id, row.fields, request.params.recordId, {
        hideProjectedBusinessNote: laborBusinessNote(row) !== null,
        viewerUnionId: session.unionId,
        isActualSuperAdmin: await canReadPrivateCommentsAcrossScope(pool, session, 'labor'),
        viewerIsBoss: roles.has('boss'),
        assignedQuoterUnionId: row.quoter_union_id,
      }),
    }
  })

  app.get<{ Params: { recordId: string }; Querystring: { query?: string } }>('/api/labor-fee-confirmations/:recordId/comments/mention-candidates', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    return { users: await listMentionCandidates(pool, LABOR_MENTION_ROLE_CODES, request.query.query ?? '') }
  })

  app.post<{ Params: { recordId: string } }>('/api/labor-fee-confirmations/:recordId/comments', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'quote_comment_idempotency_key_invalid' })
    }
    const roles = laborJobRoles(await getWorkspaceRoles(pool, sessionUser))
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!laborCanWriteComments(roles)) return reply.code(403).send({ error: 'labor_comment_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, sessionUser.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })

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
    if (isQuoterMarkedCommentType(commentType) && !laborCanMarkQuoterNotes(roles)) {
      return reply.code(403).send({ error: 'quoter_comment_forbidden' })
    }

    const client = await pool.connect()
    let commentId: string = crypto.randomUUID()
    let reuseExisting = false
    const writtenPaths: string[] = []
    try {
      await client.query('BEGIN')
      if (idempotencyKey) {
        const fingerprint = commentFingerprint(body, commentType, mentions, files)
        const claimed = await client.query<{ labor_fee_confirmation_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
          `INSERT INTO labor_comment_requests (idempotency_key, labor_fee_confirmation_id, owner_union_id, request_fingerprint)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING labor_fee_confirmation_id, owner_union_id, request_fingerprint, comment_id`,
          [idempotencyKey, row.id, sessionUser.unionId, fingerprint],
        )
        const inserted = Boolean(claimed.rows[0])
        const existing = claimed.rows[0] ?? (await client.query<{ labor_fee_confirmation_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
          `SELECT labor_fee_confirmation_id, owner_union_id, request_fingerprint, comment_id
             FROM labor_comment_requests
            WHERE idempotency_key = $1
            FOR UPDATE`,
          [idempotencyKey],
        )).rows[0]
        if (!existing) throw new Error('quote_comment_idempotency_claim_missing')
        if (existing.labor_fee_confirmation_id !== row.id || existing.owner_union_id !== sessionUser.unionId || existing.request_fingerprint !== fingerprint) {
          throw new Error('quote_comment_idempotency_key_reused')
        }
        if (existing.comment_id) {
          commentId = existing.comment_id
          reuseExisting = true
        } else if (!inserted) {
          throw new Error('quote_comment_idempotency_in_progress')
        }
      }
      if (!reuseExisting) {
        await client.query(
          `INSERT INTO labor_comments (id, labor_fee_confirmation_id, author_union_id, author_name, body, comment_type)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [commentId, row.id, sessionUser.unionId, sessionUser.name, body, commentType],
        )
        for (const file of files) {
          const assetId = crypto.randomUUID()
          const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'image.png'
          const storagePath = path.posix.join('comment-assets', row.id, `${assetId}-${safeName}`)
          const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
          await fs.mkdir(path.dirname(absolutePath), { recursive: true })
          await fs.writeFile(absolutePath, file.buffer)
          writtenPaths.push(absolutePath)
          const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex')
          await client.query(
            `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
             VALUES ($1, $2, $3, $4, $5, $6, 'comment')`,
            [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, sha256],
          )
          await client.query('INSERT INTO labor_comment_attachments (comment_id, asset_id) VALUES ($1, $2)', [commentId, assetId])
        }
        if (commentBroadcasts(commentType)) {
          const allowed = await allowedMentionNames(client, LABOR_MENTION_ROLE_CODES, mentions.map((item) => item.unionId))
          const validMentions = validMentionUnionIds(mentions, allowed)
          for (const unionId of validMentions) {
            await client.query('INSERT INTO labor_comment_mentions (comment_id, mentioned_union_id, mentioned_name) VALUES ($1, $2, $3)', [commentId, unionId, allowed.get(unionId)])
          }
          const relatedRecipients = laborCommentRelatedRecipients({
            authorUnionId: sessionUser.unionId,
            hasQuoterRole: hasLaborQuoterRole(roles),
            hasBossRole: roles.has('boss'),
            assignedQuoterUnionId: row.quoter_union_id,
            bossUnionIds: await loadActiveBossUnionIds(client),
          })
          await enqueueCommentFeishuNotifications(client, {
            kind: 'labor',
            authorUnionId: sessionUser.unionId,
            authorName: sessionUser.name,
            body,
            entityId: row.id,
            actionUrl: laborEntityUrl(config, request.params.recordId),
            commentId,
            recipients: [...relatedRecipients, ...validMentions],
          })
          await enqueueLaborCommentArchive(client, row.id, commentId, row.feishu_record_id)
        }
        if (idempotencyKey) {
          await client.query('UPDATE labor_comment_requests SET comment_id = $2 WHERE idempotency_key = $1', [idempotencyKey, commentId])
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, laborId: row.id }, 'Labor comment rollback failed'))
      await Promise.all(writtenPaths.map(async (filePath) => {
        try { await fs.unlink(filePath) } catch { /* database rollback may leave no file to remove */ }
      }))
      request.log.error({ err: error, laborId: row.id }, 'Labor comment creation failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_comment_idempotency_key_reused' || code === 'quote_comment_idempotency_in_progress') return reply.code(409).send({ error: code })
      return reply.code(500).send({ error: 'comment_create_failed' })
    } finally {
      client.release()
    }
    const comment = await loadMappedLaborComment(pool, commentId, request.params.recordId)
    if (!comment) return reply.code(500).send({ error: 'comment_create_failed' })
    return { comment }
  })

  app.patch<{ Params: { recordId: string; commentId: string }; Body: { commentType?: unknown } }>('/api/labor-fee-confirmations/:recordId/comments/:commentId', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const nextType = parseRequiredCommentType(request.body?.commentType)
    if (!nextType) return reply.code(400).send({ error: 'invalid_comment_type' })
    const roles = laborJobRoles(await getWorkspaceRoles(pool, sessionUser))
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!laborCanWriteComments(roles)) return reply.code(403).send({ error: 'labor_comment_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, sessionUser.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const target = await findLaborCommentMutationTarget(pool, row.id, row.fields, request.params.commentId)
    if (!target) return reply.code(404).send({ error: 'comment_not_found' })
    const updated = await updateOwnedCommentType(pool, {
      table: target.source === 'quote' ? 'quote_comments' : 'labor_comments',
      recordColumn: target.source === 'quote' ? 'quote_id' : 'labor_fee_confirmation_id',
      commentId: request.params.commentId,
      recordId: target.source === 'quote' ? target.quoteId : target.recordId,
      authorUnionId: sessionUser.unionId,
      nextType,
      canMarkQuoterNote: laborCanMarkQuoterNotes(roles),
    })
    if (updated.error) return reply.code(updated.status).send({ error: updated.error })
    const comment = await loadMappedLaborWorkspaceComment(pool, request.params.commentId, request.params.recordId, target)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.get<{ Params: { recordId: string; assetId: string } }>('/api/labor-fee-confirmations/:recordId/comments/assets/:assetId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'comment_asset_not_found' })
    const canReadAllComments = await canReadPrivateCommentsAcrossScope(pool, session, 'labor')
    const visibleSql = commentListVisibleSql('c', '$3', '$4', { viewerIsBossParam: '$5', assignedQuoterParam: '$6' })
    const laborAsset = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
      `SELECT a.storage_path, a.content_type, a.original_name
         FROM file_assets a
         JOIN labor_comment_attachments ca ON ca.asset_id = a.id
         JOIN labor_comments c ON c.id = ca.comment_id
        WHERE a.id = $1 AND c.labor_fee_confirmation_id = $2 AND a.access_scope = 'comment' AND a.deleted_at IS NULL
          AND ${visibleSql}`,
      [request.params.assetId, row.id, session.unionId, canReadAllComments, roles.has('boss'), row.quoter_union_id],
    )
    let asset = laborAsset.rows[0]
    if (!asset) {
      const relatedId = laborRelatedQuoteId(payloadFields(row.fields)) || (await loadLocalLaborQuote(pool, row.id))?.id
      if (relatedId) {
        const canReadAllQuoteComments = await canReadPrivateCommentsAcrossScope(pool, session, 'quotation')
        const quoteAsset = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
          `SELECT a.storage_path, a.content_type, a.original_name
             FROM file_assets a
             JOIN quote_comment_attachments ca ON ca.asset_id = a.id
             JOIN quote_comments c ON c.id = ca.comment_id
             JOIN quotes q ON q.id = c.quote_id
            WHERE a.id = $1 AND (q.feishu_record_id = $2 OR q.id::text = $2) AND q.deleted_at IS NULL AND a.access_scope = 'comment' AND a.deleted_at IS NULL
              AND ${visibleSql}`,
          [request.params.assetId, relatedId, session.unionId, canReadAllQuoteComments, roles.has('boss'), row.quoter_union_id],
        )
        asset = quoteAsset.rows[0]
      }
    }
    if (!asset) return reply.code(404).send({ error: 'comment_asset_not_found' })
    try {
      reply.header('cache-control', 'private, max-age=300').type(asset.content_type || 'application/octet-stream')
      return reply.send(await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, asset.storage_path)))
    } catch {
      return reply.code(404).send({ error: 'comment_asset_not_found' })
    }
  })

  registerLaborCommentMutateRoutes(app, config, pool)
}
