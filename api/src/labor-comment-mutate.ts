import { laborJobRoles } from './labor-workspace-access.js'
import fs from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import { LABOR_MENTION_ROLE_CODES, QUOTE_MENTION_ROLE_CODES, allowedMentionNames, validMentionUnionIds } from './comment-mentions.js'
import { commentBroadcasts } from './comment-privacy.js'
import { getSessionUser } from './feishu-auth.js'
import {
  commentArchiveRevision,
  commentEditFingerprint,
  parseKeepAttachmentIds,
  parseMentionInputs,
  readIdempotencyKey,
  updateOwnedCommentContent,
  withdrawOwnedComment,
  type CommentFile,
  type MentionInput,
} from './comment-lifecycle.js'
import { enqueueLaborCommentArchive } from './labor-comment-archive.js'
import {
  findLaborCommentMutationTarget,
  loadMappedLaborWorkspaceComment,
  type LaborCommentMutationTarget,
} from './labor-comment-list.js'
import { enqueueQuoteCommentArchive } from './quote-save-records.js'
import {
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
  laborCanWriteComments,
  loadVisibleLaborRow,
} from './labor-workspace-access.js'

async function claimLaborWorkspaceCommentEdit(
  client: PoolClient,
  input: {
    idempotencyKey: string
    target: LaborCommentMutationTarget
    laborId: string
    commentId: string
    ownerUnionId: string
    fingerprint: string
  },
): Promise<'reuse' | 'proceed'> {
  if (input.target.source === 'quote') {
    const claimed = await client.query<{ quote_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
      `INSERT INTO quote_comment_requests (idempotency_key, quote_id, owner_union_id, request_fingerprint)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING quote_id, owner_union_id, request_fingerprint, comment_id`,
      [input.idempotencyKey, input.target.quoteId, input.ownerUnionId, input.fingerprint],
    )
    const inserted = Boolean(claimed.rows[0])
    const existing = claimed.rows[0] ?? (await client.query<{ quote_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
      `SELECT quote_id, owner_union_id, request_fingerprint, comment_id
         FROM quote_comment_requests
        WHERE idempotency_key = $1
        FOR UPDATE`,
      [input.idempotencyKey],
    )).rows[0]
    if (!existing) throw new Error('quote_comment_idempotency_claim_missing')
    if (existing.quote_id !== input.target.quoteId || existing.owner_union_id !== input.ownerUnionId || existing.request_fingerprint !== input.fingerprint) {
      throw new Error('quote_comment_idempotency_key_reused')
    }
    if (existing.comment_id) {
      if (existing.comment_id !== input.commentId) throw new Error('quote_comment_idempotency_key_reused')
      return 'reuse'
    }
    if (!inserted) throw new Error('quote_comment_idempotency_in_progress')
    return 'proceed'
  }

  const claimed = await client.query<{ labor_fee_confirmation_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
    `INSERT INTO labor_comment_requests (idempotency_key, labor_fee_confirmation_id, owner_union_id, request_fingerprint)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING labor_fee_confirmation_id, owner_union_id, request_fingerprint, comment_id`,
    [input.idempotencyKey, input.laborId, input.ownerUnionId, input.fingerprint],
  )
  const inserted = Boolean(claimed.rows[0])
  const existing = claimed.rows[0] ?? (await client.query<{ labor_fee_confirmation_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
    `SELECT labor_fee_confirmation_id, owner_union_id, request_fingerprint, comment_id
       FROM labor_comment_requests
      WHERE idempotency_key = $1
      FOR UPDATE`,
    [input.idempotencyKey],
  )).rows[0]
  if (!existing) throw new Error('quote_comment_idempotency_claim_missing')
  if (existing.labor_fee_confirmation_id !== input.laborId || existing.owner_union_id !== input.ownerUnionId || existing.request_fingerprint !== input.fingerprint) {
    throw new Error('quote_comment_idempotency_key_reused')
  }
  if (existing.comment_id) {
    if (existing.comment_id !== input.commentId) throw new Error('quote_comment_idempotency_key_reused')
    return 'reuse'
  }
  if (!inserted) throw new Error('quote_comment_idempotency_in_progress')
  return 'proceed'
}

async function bindLaborWorkspaceCommentEdit(
  client: PoolClient,
  target: LaborCommentMutationTarget,
  idempotencyKey: string,
  commentId: string,
) {
  if (target.source === 'quote') {
    await client.query('UPDATE quote_comment_requests SET comment_id = $2 WHERE idempotency_key = $1', [idempotencyKey, commentId])
    return
  }
  await client.query('UPDATE labor_comment_requests SET comment_id = $2 WHERE idempotency_key = $1', [idempotencyKey, commentId])
}

function laborCommentMutationTables(target: LaborCommentMutationTarget) {
  if (target.source === 'quote') {
    return {
      table: 'quote_comments' as const,
      recordColumn: 'quote_id' as const,
      attachmentTable: 'quote_comment_attachments' as const,
      mentionTable: 'quote_comment_mentions' as const,
      recordId: target.quoteId,
      storageDirId: target.quoteId,
      mentionRoleCodes: QUOTE_MENTION_ROLE_CODES,
    }
  }
  return {
    table: 'labor_comments' as const,
    recordColumn: 'labor_fee_confirmation_id' as const,
    attachmentTable: 'labor_comment_attachments' as const,
    mentionTable: 'labor_comment_mentions' as const,
    recordId: target.recordId,
    storageDirId: target.recordId,
    mentionRoleCodes: LABOR_MENTION_ROLE_CODES,
  }
}

export function registerLaborCommentMutateRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.put<{ Params: { recordId: string; commentId: string } }>('/api/labor-fee-confirmations/:recordId/comments/:commentId', async (request, reply) => {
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
    let mentions: MentionInput[] = []
    let keepAttachmentIds: string[] | undefined
    const files: CommentFile[] = []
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
    if (!body && files.length === 0 && keepAttachmentIds?.length === 0) return reply.code(400).send({ error: 'comment_content_required' })

    const target = await findLaborCommentMutationTarget(pool, row.id, row.fields, request.params.commentId)
    if (!target) return reply.code(404).send({ error: 'comment_not_found' })
    const tables = laborCommentMutationTables(target)

    const client = await pool.connect()
    let reuseExisting = false
    const writtenPaths: string[] = []
    try {
      await client.query('BEGIN')
      if (idempotencyKey) {
        const fingerprint = commentEditFingerprint(request.params.commentId, body, mentions, keepAttachmentIds, files)
        reuseExisting = (await claimLaborWorkspaceCommentEdit(client, {
          idempotencyKey,
          target,
          laborId: row.id,
          commentId: request.params.commentId,
          ownerUnionId: sessionUser.unionId,
          fingerprint,
        })) === 'reuse'
      }
      if (!reuseExisting) {
        const allowed = await allowedMentionNames(client, tables.mentionRoleCodes, mentions.map((item) => item.unionId))
        const validMentions = validMentionUnionIds(mentions, allowed)
        const updated = await updateOwnedCommentContent(client, {
          table: tables.table,
          recordColumn: tables.recordColumn,
          attachmentTable: tables.attachmentTable,
          mentionTable: tables.mentionTable,
          commentId: request.params.commentId,
          recordId: tables.recordId,
          authorUnionId: sessionUser.unionId,
          body,
          mentions: validMentions.map((unionId) => ({ unionId, name: allowed.get(unionId) ?? '' })),
          keepAttachmentIds,
          files,
          storageDirId: tables.storageDirId,
          businessDataDir: config.BUSINESS_DATA_DIR,
          writtenPaths,
        })
        if (updated.error) {
          await client.query('ROLLBACK')
          return reply.code(updated.status).send({ error: updated.error })
        }
        if (commentBroadcasts(updated.commentType) && updated.editedAt) {
          if (target.source === 'quote') {
            await enqueueQuoteCommentArchive(client, target.quoteId, request.params.commentId, commentArchiveRevision('edit', updated.editedAt))
          } else {
            await enqueueLaborCommentArchive(client, row.id, request.params.commentId, row.feishu_record_id, commentArchiveRevision('edit', updated.editedAt))
          }
        }
        if (idempotencyKey) {
          await bindLaborWorkspaceCommentEdit(client, target, idempotencyKey, request.params.commentId)
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, laborId: row.id }, 'Labor comment edit rollback failed'))
      await Promise.all(writtenPaths.map(async (filePath) => {
        try { await fs.unlink(filePath) } catch { /* database rollback may leave no file to remove */ }
      }))
      request.log.error({ err: error, laborId: row.id }, 'Labor comment edit failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_comment_idempotency_key_reused' || code === 'quote_comment_idempotency_in_progress') return reply.code(409).send({ error: code })
      return reply.code(500).send({ error: 'comment_update_failed' })
    } finally {
      client.release()
    }
    const comment = await loadMappedLaborWorkspaceComment(pool, request.params.commentId, request.params.recordId, target)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.post<{ Params: { recordId: string; commentId: string } }>('/api/labor-fee-confirmations/:recordId/comments/:commentId/withdraw', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = laborJobRoles(await getWorkspaceRoles(pool, sessionUser))
    if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!laborCanWriteComments(roles)) return reply.code(403).send({ error: 'labor_comment_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, sessionUser.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const target = await findLaborCommentMutationTarget(pool, row.id, row.fields, request.params.commentId)
    if (!target) return reply.code(404).send({ error: 'comment_not_found' })
    const tables = laborCommentMutationTables(target)
    const withdrawn = await withdrawOwnedComment(pool, {
      table: tables.table,
      recordColumn: tables.recordColumn,
      commentId: request.params.commentId,
      recordId: tables.recordId,
      authorUnionId: sessionUser.unionId,
    })
    if (withdrawn.error) return reply.code(withdrawn.status).send({ error: withdrawn.error })
    if (commentBroadcasts(withdrawn.commentType) && withdrawn.withdrawnAt) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        if (target.source === 'quote') {
          await enqueueQuoteCommentArchive(client, target.quoteId, request.params.commentId, commentArchiveRevision('withdraw', withdrawn.withdrawnAt))
        } else {
          await enqueueLaborCommentArchive(client, row.id, request.params.commentId, row.feishu_record_id, commentArchiveRevision('withdraw', withdrawn.withdrawnAt))
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, laborId: row.id }, 'Labor comment withdraw archive rollback failed'))
        request.log.error({ err: error, laborId: row.id }, 'Labor comment withdraw archive failed')
      } finally {
        client.release()
      }
    }
    const comment = await loadMappedLaborWorkspaceComment(pool, request.params.commentId, request.params.recordId, target)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })
}
