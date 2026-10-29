import type { Pool } from 'pg'
import { LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY } from '../../shared/legacy-quote.js'
import { hasPolicyAction, type PermissionSession } from './permission-policies.js'

export type CommentType = 'general' | 'quoter_note' | 'supplier_note' | 'private'

const WRITABLE_COMMENT_TYPES = new Set<CommentType>(['general', 'quoter_note', 'supplier_note', 'private'])
const LOCKED_COMMENT_TYPES = new Set(['business_note', 'follower_note'])

export function isQuoterMarkedCommentType(commentType: string | null | undefined) {
  return commentType === 'quoter_note' || commentType === 'supplier_note'
}

export function parseCommentType(value: unknown): CommentType | null {
  if (value === undefined || value === null || value === '') return 'general'
  if (typeof value === 'string' && WRITABLE_COMMENT_TYPES.has(value as CommentType)) return value as CommentType
  return null
}

export function parseRequiredCommentType(value: unknown): CommentType | null {
  if (typeof value === 'string' && WRITABLE_COMMENT_TYPES.has(value as CommentType)) return value as CommentType
  return null
}

export function commentBroadcasts(commentType: string | null | undefined) {
  return commentType !== 'private'
}

export type PrivateCommentViewer = {
  viewerIsBoss?: boolean
  assignedQuoterUnionId?: string | null
  quoterUnionIds?: Iterable<string>
  sourceKey?: string | null
  visibleToUnionId?: string | null
}

export type PrivateCommentVisibleSqlExtras = {
  viewerIsBossParam: string
  assignedQuoterParam?: string
}

function quoterAuthorExistsSql(alias: string) {
  return `EXISTS (
    SELECT 1 FROM users u
    JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
    JOIN roles r ON r.id = ra.role_id AND r.code IN ('quoter', 'design_dev')
    WHERE u.feishu_union_id = ${alias}.author_union_id
  )`
}

function authorIsQuoterForBoss(authorUnionId: string, extras?: PrivateCommentViewer) {
  if (!extras?.viewerIsBoss) return false
  if (extras.assignedQuoterUnionId && authorUnionId === extras.assignedQuoterUnionId) return true
  if (!extras.quoterUnionIds) return false
  const quoterUnionIds = extras.quoterUnionIds instanceof Set ? extras.quoterUnionIds : new Set(extras.quoterUnionIds)
  return quoterUnionIds.has(authorUnionId)
}

export function isPrivateCommentVisible(
  commentType: string | null | undefined,
  authorUnionId: string | null | undefined,
  viewerUnionId: string | null | undefined,
  isActualSuperAdmin: boolean,
  extras?: PrivateCommentViewer,
) {
  if (commentType !== 'private') return true
  if (extras?.sourceKey?.startsWith('notification:')) return Boolean(extras.visibleToUnionId && extras.visibleToUnionId === viewerUnionId)
  if (extras?.sourceKey === LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY) return true
  if (isActualSuperAdmin || (viewerUnionId && authorUnionId === viewerUnionId)) return true
  return Boolean(authorUnionId && authorIsQuoterForBoss(authorUnionId, extras))
}

export function privateCommentVisibleSql(
  alias: string,
  viewerParam: string,
  superAdminParam: string,
  extras?: PrivateCommentVisibleSqlExtras,
) {
  // During migration rollout, a missing recipient column must hide notifications, not break all comments.
  const systemNotification = `(${alias}.source_key LIKE 'notification:%' AND (to_jsonb(${alias})->>'visible_to_union_id') = ${viewerParam})`
  const regularPrivate = `(${alias}.source_key IS NULL OR ${alias}.source_key NOT LIKE 'notification:%')`
  const base = `(${alias}.comment_type <> 'private' AND ${regularPrivate}) OR ${systemNotification} OR (${regularPrivate} AND (${alias}.author_union_id = ${viewerParam} OR ${superAdminParam}::boolean OR ${alias}.source_key = '${LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY}'))`
  if (!extras?.viewerIsBossParam) return `(${base})`
  const assigned = extras.assignedQuoterParam
    ? `${alias}.author_union_id = ${extras.assignedQuoterParam} OR `
    : ''
  return `(${base} OR (${regularPrivate} AND (${extras.viewerIsBossParam}::boolean AND (${assigned}${quoterAuthorExistsSql(alias)}))))`
}

export async function loadActiveQuoterUnionIds(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<{ feishu_union_id: string }>(
    `SELECT DISTINCT u.feishu_union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code IN ('quoter', 'design_dev')
      WHERE u.feishu_union_id IS NOT NULL`,
  )
  return result.rows.map((row) => row.feishu_union_id)
}

export function commentTypeChangeError(input: {
  isAuthor: boolean
  currentType: string | null | undefined
  nextType: CommentType
  canMarkQuoterNote: boolean
  sourceKey?: string | null
}) {
  if (!input.isAuthor) return 'comment_update_forbidden'
  if (LOCKED_COMMENT_TYPES.has(input.currentType ?? '') || input.sourceKey) return 'comment_type_locked'
  if (isQuoterMarkedCommentType(input.nextType) && !input.canMarkQuoterNote) return 'quoter_comment_forbidden'
  return null
}

export async function canReadPrivateCommentsAcrossScope(pool: Pool, session: PermissionSession, workspace: string) {
  return hasPolicyAction(pool, session, workspace, 'comment.private.read')
}

export async function updateOwnedCommentType(
  pool: Pool,
  input: {
    table: 'quote_comments' | 'labor_comments' | 'production_order_comments'
    recordColumn: 'quote_id' | 'labor_fee_confirmation_id' | 'production_order_id'
    commentId: string
    recordId: string
    authorUnionId: string
    nextType: CommentType
    canMarkQuoterNote: boolean
  },
): Promise<{ status: number; error?: string }> {
  const result = await pool.query<{ author_union_id: string; comment_type: string; source_key: string | null }>(
    `SELECT author_union_id, comment_type, source_key FROM ${input.table} WHERE id = $1 AND ${input.recordColumn} = $2 LIMIT 1`,
    [input.commentId, input.recordId],
  )
  const row = result.rows[0]
  if (!row) return { status: 404, error: 'comment_not_found' }
  const error = commentTypeChangeError({
    isAuthor: row.author_union_id === input.authorUnionId,
    currentType: row.comment_type,
    nextType: input.nextType,
    canMarkQuoterNote: input.canMarkQuoterNote,
    sourceKey: row.source_key,
  })
  if (error) return { status: error === 'comment_update_forbidden' ? 403 : 400, error }
  if (row.comment_type === input.nextType) return { status: 200 }
  await pool.query(`UPDATE ${input.table} SET comment_type = $2 WHERE id = $1`, [input.commentId, input.nextType])
  return { status: 200 }
}
