import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import { parseJsonArray } from '../../shared/json.js'
import { privateCommentVisibleSql, type CommentType, type PrivateCommentVisibleSqlExtras } from './comment-privacy.js'

const LOCKED_CONTENT_TYPES = new Set(['business_note', 'follower_note'])
const ATTACHMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type MentionInput = { unionId: string; name?: string }
export type CommentFile = { filename: string; mimetype: string; buffer: Buffer }

type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
}

export function readIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('quote_comment_idempotency_key_invalid')
  return value.trim()
}

export function commentFingerprint(body: string, commentType: CommentType, mentions: MentionInput[], files: CommentFile[]) {
  const normalized = {
    body,
    commentType,
    mentions: mentions.map(({ unionId, name }) => ({ unionId, name: name ?? '' })),
    files: files.map((file) => ({ filename: file.filename, mimetype: file.mimetype, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex') })),
  }
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

export function commentEditFingerprint(
  commentId: string,
  body: string,
  mentions: MentionInput[],
  keepAttachmentIds: string[] | undefined,
  files: CommentFile[],
) {
  const normalized = {
    commentId,
    body,
    mentions: mentions.map(({ unionId, name }) => ({ unionId, name: name ?? '' })),
    keepAttachmentIds: keepAttachmentIds ?? null,
    files: files.map((file) => ({
      filename: file.filename,
      mimetype: file.mimetype,
      sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
    })),
  }
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

export function commentApprovalLabel(action: string | null | undefined, source: 'quote' | 'labor' | 'production' = 'quote') {
  if (!action) return null
  if (source === 'production') {
    return ({
      submit_cad: '跟单提交CAD图 · 提交CAD图',
      confirm_cad: '业务确认CAD图 · 确认CAD图',
      'confirm_cad:可生产': '业务确认CAD图 · 确认可生产',
      'confirm_cad:重画': '业务确认CAD图 · 退回重画',
      'confirm_cad:作废': '业务确认CAD图 · 申请作废',
      return: '业务确认CAD图 · 退回重画',
      return_to_step: '生产单退回 · 退回前置节点',
      void: '生产单作废 · 申请作废',
      'void:direct': '生产单作废 · 直接作废',
      confirm_void: '跟单确认是否作废 · 确认作废',
      request_pause: '暂停生产 · 业务发起暂停',
      confirm_pause: '暂停生产 · 跟单确认暂停',
      request_resume: '启用生产 · 业务发起启用',
      confirm_resume: '启用生产 · 跟单确认启用',
      confirm_supplier: '跟单确认供应商 · 确认供应商',
      confirm_sample: '业务确认样品 · 确认样品',
      'confirm_sample:退回重交影像': '业务确认产品 · 退回重交影像',
      confirm_mold: '业务确认版种影像 · 确认版种',
      confirm_remake: '跟单确认是否重做 · 重新做判断',
      submit_sample_photos: '跟单提交产品影像 · 提交影像',
      // Historical comments have no workflow snapshot to distinguish sales from follower submissions.
      submit_mold_photos: '版种影像 · 提交影像',
    } as Record<string, string>)[action] ?? null
  }
  if (source === 'labor') {
    return ({
      submit_review: '工费审核 · 提交审核',
      withdraw_review: '工费审核 · 撤回审核',
      withdraw_approval: '工费审核 · 撤回审核通过',
      approve: '工费审核 · 审核通过',
      return: '工费审核 · 退回报价',
      return_to_follower: '工费审核 · 退回跟单',
      update_labor: '工费审核 · 更新工费',
    } as Record<string, string>)[action] ?? null
  }
  return ({
    submit_review: '报价审核 · 提交审核',
    approve: '报价审核 · 审核通过',
    return: '报价审核 · 退回业务',
    transfer: '报价审核 · 转交报价员',
  } as Record<string, string>)[action] ?? null
}

export function parseMentionInputs(value: unknown): MentionInput[] | null {
  const parsed = parseJsonArray(value, { maxItems: 20, maxChars: 8_000 })
  if (!parsed) return null
  const mentions = parsed.map((item): MentionInput | null => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const record = item as Record<string, unknown>
    if (typeof record.unionId !== 'string' || !record.unionId.trim() || record.unionId.length > 200) return null
    if (record.name !== undefined && (typeof record.name !== 'string' || record.name.length > 200)) return null
    const unionId = record.unionId.trim()
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    return name ? { unionId, name } : { unionId }
  })
  return mentions.every((item): item is MentionInput => Boolean(item)) ? mentions : null
}

export function parseKeepAttachmentIds(value: unknown): string[] | undefined | null {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = parseJsonArray(value, { maxItems: 9, maxChars: 2_000 })
  if (!parsed) return null
  const ids: string[] = []
  for (const item of parsed) {
    if (typeof item !== 'string' || !ATTACHMENT_ID_PATTERN.test(item.trim())) return null
    ids.push(item.trim())
  }
  return ids
}

export function withdrawnCommentVisibleSql(alias: string, viewerParam: string, superAdminParam: string) {
  return `(${alias}.withdrawn_at IS NULL OR ${alias}.author_union_id = ${viewerParam} OR ${superAdminParam}::boolean)`
}

export function commentListVisibleSql(
  alias: string,
  viewerParam: string,
  superAdminParam: string,
  extras?: PrivateCommentVisibleSqlExtras,
) {
  return `${privateCommentVisibleSql(alias, viewerParam, superAdminParam, extras)} AND ${withdrawnCommentVisibleSql(alias, viewerParam, superAdminParam)}`
}

export function isWithdrawnCommentVisible(
  withdrawnAt: Date | string | null | undefined,
  authorUnionId: string | null | undefined,
  viewerUnionId: string | null | undefined,
  isActualSuperAdmin: boolean,
) {
  if (!withdrawnAt) return true
  if (isActualSuperAdmin || (viewerUnionId && authorUnionId === viewerUnionId)) return true
  return false
}

export function commentContentMutationError(input: {
  isAuthor: boolean
  approvalAction?: string | null
  commentType?: string | null
  sourceKey?: string | null
}) {
  if (!input.isAuthor) return 'comment_update_forbidden'
  const copiedSyncNote = input.sourceKey?.startsWith('quote_sync:')
    && (input.commentType === 'quoter_note' || input.commentType === 'private')
  if (input.approvalAction || LOCKED_CONTENT_TYPES.has(input.commentType ?? '') || (input.sourceKey && !copiedSyncNote)) return 'comment_not_editable'
  return null
}

export function commentArchiveRevision(kind: 'edit' | 'withdraw', at: Date | string) {
  const stamp = at instanceof Date ? at.toISOString() : at
  return `${kind}:${stamp}`
}

export async function withdrawOwnedComment(
  pool: Pick<Pool, 'query'>,
  input: {
    table: 'quote_comments' | 'labor_comments' | 'production_order_comments'
    recordColumn: 'quote_id' | 'labor_fee_confirmation_id' | 'production_order_id'
    commentId: string
    recordId: string
    authorUnionId: string
  },
): Promise<{ status: number; error?: string; withdrawnAt?: Date | null; commentType?: string; changed?: boolean; createdAt?: Date }> {
  const result = await pool.query<{
    author_union_id: string
    approval_action: string | null
    comment_type: string
    source_key?: string | null
    withdrawn_at: Date | null
  }>(
    `SELECT author_union_id, approval_action, comment_type, withdrawn_at, source_key
       FROM ${input.table}
      WHERE id = $1 AND ${input.recordColumn} = $2
      LIMIT 1`,
    [input.commentId, input.recordId],
  )
  const row = result.rows[0]
  if (!row) return { status: 404, error: 'comment_not_found' }
  const error = commentContentMutationError({
    isAuthor: row.author_union_id === input.authorUnionId,
    approvalAction: row.approval_action,
    commentType: row.comment_type,
    sourceKey: row.source_key,
  })
  if (error) return { status: error === 'comment_update_forbidden' ? 403 : 400, error }
  if (row.withdrawn_at) return { status: 200, withdrawnAt: row.withdrawn_at, commentType: row.comment_type }
  const updated = await pool.query<{ withdrawn_at: Date; comment_type: string; created_at: Date }>(
    `UPDATE ${input.table}
        SET withdrawn_at = now()
      WHERE id = $1 AND ${input.recordColumn} = $2 AND withdrawn_at IS NULL
      RETURNING withdrawn_at, comment_type, created_at`,
    [input.commentId, input.recordId],
  )
  const next = updated.rows[0]
  if (!next) return { status: 200, withdrawnAt: row.withdrawn_at, commentType: row.comment_type }
  return { status: 200, withdrawnAt: next.withdrawn_at, commentType: next.comment_type, changed: true, createdAt: next.created_at }
}

export async function replaceCommentAttachments(
  client: QueryClient,
  input: {
    attachmentTable: 'quote_comment_attachments' | 'labor_comment_attachments' | 'production_order_comment_attachments'
    commentId: string
    keepAttachmentIds: string[] | undefined
    files: CommentFile[]
    storageDirId: string
    businessDataDir: string
    writtenPaths: string[]
  },
): Promise<{ status: number; error?: string }> {
  const current = await client.query(
    `SELECT asset_id FROM ${input.attachmentTable} WHERE comment_id = $1`,
    [input.commentId],
  )
  const currentIds = current.rows.flatMap((row) => (typeof row.asset_id === 'string' ? [row.asset_id] : []))
  const keepIds = input.keepAttachmentIds === undefined ? currentIds : input.keepAttachmentIds
  if (keepIds.some((id) => !currentIds.includes(id))) return { status: 400, error: 'comment_images_invalid' }
  if (keepIds.length + input.files.length > 9) return { status: 413, error: 'too_many_comment_images' }
  const keepSet = new Set(keepIds)
  const removed = currentIds.filter((id) => !keepSet.has(id))
  if (removed.length) {
    await client.query(
      `DELETE FROM ${input.attachmentTable} WHERE comment_id = $1 AND asset_id = ANY($2::uuid[])`,
      [input.commentId, removed],
    )
    await client.query(
      `UPDATE file_assets SET deleted_at = now() WHERE id = ANY($1::uuid[]) AND access_scope = 'comment' AND deleted_at IS NULL`,
      [removed],
    )
  }
  for (const file of input.files) {
    const assetId = crypto.randomUUID()
    const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'image.png'
    const storagePath = path.posix.join('comment-assets', input.storageDirId, `${assetId}-${safeName}`)
    const absolutePath = path.resolve(input.businessDataDir, storagePath)
    await fs.mkdir(path.dirname(absolutePath), { recursive: true })
    await fs.writeFile(absolutePath, file.buffer)
    input.writtenPaths.push(absolutePath)
    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex')
    await client.query(
      `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
       VALUES ($1, $2, $3, $4, $5, $6, 'comment')`,
      [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, sha256],
    )
    await client.query(
      `INSERT INTO ${input.attachmentTable} (comment_id, asset_id) VALUES ($1, $2)`,
      [input.commentId, assetId],
    )
  }
  return { status: 200 }
}

export async function replaceCommentMentions(
  client: QueryClient,
  input: {
    mentionTable: 'quote_comment_mentions' | 'labor_comment_mentions' | 'production_order_comment_mentions'
    commentId: string
    mentions: Array<{ unionId: string; name: string }>
  },
) {
  await client.query(`DELETE FROM ${input.mentionTable} WHERE comment_id = $1`, [input.commentId])
  for (const mention of input.mentions) {
    await client.query(
      `INSERT INTO ${input.mentionTable} (comment_id, mentioned_union_id, mentioned_name) VALUES ($1, $2, $3)`,
      [input.commentId, mention.unionId, mention.name],
    )
  }
}

export async function updateOwnedCommentContent(
  client: QueryClient,
  input: {
    table: 'quote_comments' | 'labor_comments' | 'production_order_comments'
    recordColumn: 'quote_id' | 'labor_fee_confirmation_id' | 'production_order_id'
    attachmentTable: 'quote_comment_attachments' | 'labor_comment_attachments' | 'production_order_comment_attachments'
    mentionTable: 'quote_comment_mentions' | 'labor_comment_mentions' | 'production_order_comment_mentions'
    commentId: string
    recordId: string
    authorUnionId: string
    body: string
    mentions: Array<{ unionId: string; name: string }>
    keepAttachmentIds: string[] | undefined
    files: CommentFile[]
    storageDirId: string
    businessDataDir: string
    writtenPaths: string[]
  },
): Promise<{ status: number; error?: string; commentType?: string; editedAt?: Date }> {
  const result = await client.query(
    `SELECT author_union_id, approval_action, comment_type, source_key
       FROM ${input.table}
      WHERE id = $1 AND ${input.recordColumn} = $2
      LIMIT 1`,
    [input.commentId, input.recordId],
  )
  const row = result.rows[0]
  if (!row) return { status: 404, error: 'comment_not_found' }
  const error = commentContentMutationError({
    isAuthor: row.author_union_id === input.authorUnionId,
    approvalAction: typeof row.approval_action === 'string' ? row.approval_action : null,
    commentType: typeof row.comment_type === 'string' ? row.comment_type : null,
    sourceKey: typeof row.source_key === 'string' ? row.source_key : null,
  })
  if (error) return { status: error === 'comment_update_forbidden' ? 403 : 400, error }
  const attachments = await replaceCommentAttachments(client, {
    attachmentTable: input.attachmentTable,
    commentId: input.commentId,
    keepAttachmentIds: input.keepAttachmentIds,
    files: input.files,
    storageDirId: input.storageDirId,
    businessDataDir: input.businessDataDir,
    writtenPaths: input.writtenPaths,
  })
  if (attachments.error) return attachments
  if (!input.body) {
    const remaining = await client.query(
      `SELECT 1 FROM ${input.attachmentTable} WHERE comment_id = $1 LIMIT 1`,
      [input.commentId],
    )
    if (!remaining.rows[0]) return { status: 400, error: 'comment_content_required' }
  }
  await replaceCommentMentions(client, {
    mentionTable: input.mentionTable,
    commentId: input.commentId,
    mentions: input.mentions,
  })
  const updated = await client.query(
    `UPDATE ${input.table}
        SET body = $2, edited_at = now(), withdrawn_at = NULL
      WHERE id = $1
      RETURNING edited_at, comment_type`,
    [input.commentId, input.body],
  )
  const next = updated.rows[0]
  return {
    status: 200,
    commentType: typeof next?.comment_type === 'string' ? next.comment_type : String(row.comment_type ?? 'general'),
    editedAt: next?.edited_at instanceof Date ? next.edited_at : undefined,
  }
}
