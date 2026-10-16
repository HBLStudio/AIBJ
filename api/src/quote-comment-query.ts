import type { Pool } from 'pg'
import { getQuoteByIdOrFeishu } from './quote-store.js'
import { commentApprovalLabel } from './comment-lifecycle.js'
import type { CommentType } from './comment-privacy.js'

export type QuoteCommentRow = {
  id: string
  author_union_id: string
  author_name: string
  author_avatar_url: string | null
  body: string
  comment_type: CommentType
  source_key: string | null
  approval_action: 'submit_review' | 'approve' | 'return' | 'transfer' | null
  created_at: Date
  withdrawn_at: Date | null
  edited_at: Date | null
  attachments: Array<{ asset_id: string; original_name: string; content_type: string | null }>
  mentions: Array<{ unionId: string; name: string }>
}

export const QUOTE_COMMENT_SELECT = `SELECT c.id, c.author_union_id, c.author_name, u.avatar_url AS author_avatar_url, c.body, c.approval_action, c.created_at,
              c.comment_type, c.source_key, c.withdrawn_at, c.edited_at,
              COALESCE(json_agg(json_build_object('asset_id', a.id, 'original_name', a.original_name, 'content_type', a.content_type)
                ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments
              ,COALESCE((SELECT json_agg(json_build_object('unionId', cm.mentioned_union_id, 'name', cm.mentioned_name) ORDER BY cm.created_at)
                FROM quote_comment_mentions cm WHERE cm.comment_id = c.id), '[]'::json) AS mentions
       FROM quote_comments c
       LEFT JOIN users u ON u.feishu_union_id = c.author_union_id
       LEFT JOIN quote_comment_attachments ca ON ca.comment_id = c.id
       LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL`

export const QUOTE_COMMENT_GROUP_BY = 'c.id, c.author_union_id, c.author_name, c.body, c.comment_type, c.source_key, c.approval_action, c.created_at, c.withdrawn_at, c.edited_at, u.avatar_url'

export function mapQuoteComment(row: QuoteCommentRow, recordId: string) {
  return {
    id: row.id,
    authorUnionId: row.author_union_id,
    authorName: row.author_name,
    authorAvatarUrl: row.author_avatar_url,
    body: row.body,
    commentType: row.comment_type ?? 'general',
    sourceKey: row.source_key,
    approvalAction: row.approval_action,
    approvalLabel: commentApprovalLabel(row.approval_action),
    createdAt: row.created_at,
    withdrawnAt: row.withdrawn_at,
    editedAt: row.edited_at,
    mentions: row.mentions ?? [],
    attachments: (row.attachments ?? []).map((attachment) => ({
      id: attachment.asset_id,
      name: attachment.original_name,
      contentType: attachment.content_type,
      url: `/api/quotes/${encodeURIComponent(recordId)}/comments/assets/${encodeURIComponent(attachment.asset_id)}`,
    })),
  }
}

export async function findQuoteCommentQuote(pool: Pool, recordId: string) {
  return getQuoteByIdOrFeishu(pool, recordId)
}

export async function loadMappedQuoteComment(pool: Pool, commentId: string, recordId: string) {
  const result = await pool.query<QuoteCommentRow>(
    `${QUOTE_COMMENT_SELECT}
       WHERE c.id = $1
       GROUP BY ${QUOTE_COMMENT_GROUP_BY}`,
    [commentId],
  )
  const row = result.rows[0]
  return row ? mapQuoteComment(row, recordId) : null
}
