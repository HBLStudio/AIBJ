import type { Pool } from 'pg'
import { commentApprovalLabel, isWithdrawnCommentVisible } from './comment-lifecycle.js'
import { isPrivateCommentVisible, loadActiveQuoterUnionIds } from './comment-privacy.js'
import { applyLaborNoteAuthor, payloadFieldText, payloadFields } from './new-quote-fields.js'
import { loadMappedQuoteComment } from './quote-comment-query.js'
import { resolveLocalPeople } from './user-profiles.js'
import { loadLocalLaborQuote } from './labor-local-quote.js'
import { LEGACY_LABOR_QUOTER_NOTE_SOURCE, loadLegacyLaborQuoterNote } from './labor-legacy-quoter-note.js'

type AttachmentRow = { asset_id?: string; original_name?: string; content_type?: string | null }
type MentionRow = { unionId?: string; name?: string }

type LaborCommentRow = {
  id: string
  authorUnionId: string | null
  authorName: string
  body: string
  commentType: string | null
  approvalAction: string | null
  sourceKey: string | null
  createdAt: Date | string
  withdrawnAt?: Date | string | null
  editedAt?: Date | string | null
  source: 'labor' | 'quote'
  attachments?: AttachmentRow[] | string
  mentions?: MentionRow[] | string
}

function commentTimestamp(value: Date | string) {
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : 0
}

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      return Array.isArray(parsed) ? parsed as T[] : []
    } catch {
      return []
    }
  }
  return []
}

const DEFAULT_LABOR_COMMENT_ASSET_BASE = '/api/labor-fee-confirmations'

export type LaborCommentListOptions = {
  assetBase?: string
  hideInternalNotes?: boolean
  hideProjectedBusinessNote?: boolean
  viewerUnionId?: string | null
  isActualSuperAdmin?: boolean
  viewerIsBoss?: boolean
  assignedQuoterUnionId?: string | null
  quoterUnionIds?: Iterable<string>
}

export type LaborCommentMutationTarget =
  | { source: 'labor'; recordId: string }
  | { source: 'quote'; quoteId: string; quoteRecordId: string }

export function laborCommentAssetUrl(recordId: string, assetId: string, assetBase = DEFAULT_LABOR_COMMENT_ASSET_BASE) {
  return `${assetBase}/${encodeURIComponent(recordId)}/comments/assets/${encodeURIComponent(assetId)}`
}

export async function findLaborCommentMutationTarget(
  pool: Pool,
  laborId: string,
  fieldsPayload: unknown,
  commentId: string,
): Promise<LaborCommentMutationTarget | null> {
  if (commentId.startsWith('legacy-labor-quoter-note:')) return null
  const labor = await pool.query<{ id: string }>(
    `SELECT id FROM labor_comments WHERE id = $1 AND labor_fee_confirmation_id = $2 LIMIT 1`,
    [commentId, laborId],
  )
  if (labor.rows[0]) return { source: 'labor', recordId: laborId }
  const relatedId = payloadFieldText(payloadFields(fieldsPayload).关联报价ID)
    || (await loadLocalLaborQuote(pool, laborId))?.id
  if (!relatedId) return null
  const quote = await pool.query<{ id: string; feishu_record_id: string }>(
    `SELECT q.id, q.feishu_record_id
       FROM quotes q
       JOIN quote_comments c ON c.quote_id = q.id
      WHERE c.id = $1 AND q.deleted_at IS NULL AND (q.feishu_record_id = $2 OR q.id::text = $2)
      LIMIT 1`,
    [commentId, relatedId],
  )
  const row = quote.rows[0]
  return row ? { source: 'quote', quoteId: row.id, quoteRecordId: row.feishu_record_id || row.id } : null
}

export function mapLaborCommentAttachments(recordId: string, attachments: unknown, assetBase = DEFAULT_LABOR_COMMENT_ASSET_BASE) {
  return asArray<AttachmentRow>(attachments).flatMap((attachment) => {
    const assetId = typeof attachment.asset_id === 'string' ? attachment.asset_id : ''
    if (!assetId) return []
    return [{
      id: assetId,
      name: typeof attachment.original_name === 'string' ? attachment.original_name : assetId,
      contentType: attachment.content_type ?? null,
      url: laborCommentAssetUrl(recordId, assetId, assetBase),
    }]
  })
}

export function mapLaborCommentMentions(mentions: unknown) {
  return asArray<MentionRow>(mentions).flatMap((mention) => {
    const unionId = typeof mention.unionId === 'string' ? mention.unionId : ''
    const name = typeof mention.name === 'string' ? mention.name : ''
    return unionId && name ? [{ unionId, name }] : []
  })
}

export async function listLaborWorkspaceComments(
  pool: Pool,
  laborId: string | null | undefined,
  fieldsPayload: unknown,
  recordId?: string,
  options?: LaborCommentListOptions,
) {
  const fields = payloadFields(fieldsPayload)
  const relatedId = payloadFieldText(fields.关联报价ID)
  const assetBase = options?.assetBase ?? DEFAULT_LABOR_COMMENT_ASSET_BASE
  const commentRecordId = recordId ?? ''
  const laborComments = laborId
    ? await pool.query<LaborCommentRow>(
      `SELECT c.id, c.author_union_id AS "authorUnionId", c.author_name AS "authorName", c.body, c.comment_type AS "commentType",
              c.approval_action AS "approvalAction", c.source_key AS "sourceKey", c.created_at AS "createdAt",
              c.withdrawn_at AS "withdrawnAt", c.edited_at AS "editedAt", 'labor' AS source,
              COALESCE(json_agg(json_build_object('asset_id', a.id, 'original_name', a.original_name, 'content_type', a.content_type)
                ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments,
              COALESCE((SELECT json_agg(json_build_object('unionId', cm.mentioned_union_id, 'name', cm.mentioned_name) ORDER BY cm.created_at)
                FROM labor_comment_mentions cm WHERE cm.comment_id = c.id), '[]'::json) AS mentions
         FROM labor_comments c
         LEFT JOIN labor_comment_attachments ca ON ca.comment_id = c.id
         LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL
        WHERE c.labor_fee_confirmation_id = $1
        GROUP BY c.id`,
      [laborId],
    )
    : { rows: [] as LaborCommentRow[] }
  let relatedFields: Record<string, unknown> = {}
  let quoteComments: LaborCommentRow[] = []
  {
    const quote = relatedId
      ? (await pool.query<{ id: string; payload: unknown }>('SELECT id, payload FROM quotes WHERE deleted_at IS NULL AND feishu_record_id = $1 LIMIT 1', [relatedId])).rows[0]
      : await loadLocalLaborQuote(pool, laborId)
    if (quote) {
      relatedFields = payloadFields(quote.payload)
      const relatedComments = await pool.query<LaborCommentRow>(
        `SELECT c.id, c.author_union_id AS "authorUnionId", c.author_name AS "authorName", c.body, c.comment_type AS "commentType",
                c.approval_action AS "approvalAction", c.source_key AS "sourceKey", c.created_at AS "createdAt",
                c.withdrawn_at AS "withdrawnAt", c.edited_at AS "editedAt", 'quote' AS source,
                COALESCE(json_agg(json_build_object('asset_id', a.id, 'original_name', a.original_name, 'content_type', a.content_type)
                  ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments,
                COALESCE((SELECT json_agg(json_build_object('unionId', cm.mentioned_union_id, 'name', cm.mentioned_name) ORDER BY cm.created_at)
                  FROM quote_comment_mentions cm WHERE cm.comment_id = c.id), '[]'::json) AS mentions
           FROM quote_comments c
           LEFT JOIN quote_comment_attachments ca ON ca.comment_id = c.id
           LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL
          WHERE c.quote_id = $1
          GROUP BY c.id`,
        [quote.id],
      )
      quoteComments = relatedComments.rows
    }
  }
  const quoterUnionIds = options?.viewerIsBoss
    ? (options.quoterUnionIds ?? await loadActiveQuoterUnionIds(pool))
    : options?.quoterUnionIds
  const existingComments = [...laborComments.rows, ...quoteComments]
  const historicalNote = await loadLegacyLaborQuoterNote(pool, laborId, fields, laborComments.rows)
  const comments = [...existingComments, ...(historicalNote ? [historicalNote] : [])]
    .filter((comment) => !options?.hideInternalNotes || (comment.commentType !== 'business_note' && comment.commentType !== 'follower_note'))
    .filter((comment) => !options?.hideProjectedBusinessNote || comment.commentType !== 'business_note'
      || comment.sourceKey !== 'business_note' || asArray<AttachmentRow>(comment.attachments).length > 0)
    .filter((comment) => isPrivateCommentVisible(
      comment.commentType,
      comment.authorUnionId,
      options?.viewerUnionId,
      Boolean(options?.isActualSuperAdmin),
      {
        viewerIsBoss: options?.viewerIsBoss,
        assignedQuoterUnionId: options?.assignedQuoterUnionId,
        quoterUnionIds,
        sourceKey: comment.sourceKey,
      },
    ))
    .filter((comment) => isWithdrawnCommentVisible(
      comment.withdrawnAt,
      comment.authorUnionId,
      options?.viewerUnionId,
      Boolean(options?.isActualSuperAdmin),
    ))
    .map((comment) => {
      const source = comment.source === 'quote' ? 'quote' as const : 'labor' as const
      return {
        ...applyLaborNoteAuthor(comment, fields, relatedFields),
        source,
        approvalLabel: commentApprovalLabel(comment.approvalAction, source),
        attachments: mapLaborCommentAttachments(commentRecordId, comment.attachments, assetBase),
        mentions: mapLaborCommentMentions(comment.mentions),
      }
    })
    .sort((a, b) => commentTimestamp(a.createdAt) - commentTimestamp(b.createdAt) || a.id.localeCompare(b.id))
  const people = comments.map((comment) => comment.sourceKey === LEGACY_LABOR_QUOTER_NOTE_SOURCE
    ? null : { unionId: comment.authorUnionId, name: comment.authorName, avatarUrl: comment.authorAvatarUrl })
  await resolveLocalPeople(pool, people)
  comments.forEach((comment, index) => {
    comment.authorUnionId = people[index]?.unionId ?? null
    comment.authorName = people[index]?.name ?? comment.authorName
    comment.authorAvatarUrl = people[index]?.avatarUrl ?? null
  })
  return comments
}

export async function loadMappedLaborComment(pool: Pool, commentId: string, recordId: string) {
  const result = await pool.query<{
    id: string
    authorUnionId: string
    authorName: string
    authorAvatarUrl: string | null
    body: string
    commentType: string | null
    approvalAction: string | null
    sourceKey: string | null
    createdAt: Date
    withdrawnAt: Date | null
    editedAt: Date | null
    attachments: unknown
    mentions: unknown
  }>(
    `SELECT c.id, c.author_union_id AS "authorUnionId", c.author_name AS "authorName", u.avatar_url AS "authorAvatarUrl",
            c.body, c.comment_type AS "commentType", c.approval_action AS "approvalAction", c.source_key AS "sourceKey",
            c.created_at AS "createdAt", c.withdrawn_at AS "withdrawnAt", c.edited_at AS "editedAt",
            COALESCE(json_agg(json_build_object('asset_id', a.id, 'original_name', a.original_name, 'content_type', a.content_type)
              ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments,
            COALESCE((SELECT json_agg(json_build_object('unionId', cm.mentioned_union_id, 'name', cm.mentioned_name) ORDER BY cm.created_at)
              FROM labor_comment_mentions cm WHERE cm.comment_id = c.id), '[]'::json) AS mentions
       FROM labor_comments c
       LEFT JOIN users u ON u.feishu_union_id = c.author_union_id
       LEFT JOIN labor_comment_attachments ca ON ca.comment_id = c.id
       LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL
      WHERE c.id = $1
      GROUP BY c.id, c.author_union_id, c.author_name, c.body, c.comment_type, c.approval_action, c.source_key, c.created_at, c.withdrawn_at, c.edited_at, u.avatar_url`,
    [commentId],
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    id: row.id,
    authorUnionId: row.authorUnionId,
    authorName: row.authorName,
    authorAvatarUrl: row.authorAvatarUrl,
    body: row.body,
    commentType: row.commentType ?? 'general',
    approvalAction: row.approvalAction,
    sourceKey: row.sourceKey,
    source: 'labor' as const,
    createdAt: row.createdAt,
    withdrawnAt: row.withdrawnAt,
    editedAt: row.editedAt,
    attachments: mapLaborCommentAttachments(recordId, row.attachments),
    mentions: mapLaborCommentMentions(row.mentions),
  }
}

export async function loadMappedLaborWorkspaceComment(
  pool: Pool,
  commentId: string,
  laborRecordId: string,
  target: LaborCommentMutationTarget,
) {
  if (target.source === 'labor') return loadMappedLaborComment(pool, commentId, laborRecordId)
  const mapped = await loadMappedQuoteComment(pool, commentId, target.quoteRecordId)
  if (!mapped) return null
  return {
    ...mapped,
    source: 'quote' as const,
    attachments: mapped.attachments.map((attachment) => ({
      ...attachment,
      url: laborCommentAssetUrl(laborRecordId, attachment.id),
    })),
  }
}
