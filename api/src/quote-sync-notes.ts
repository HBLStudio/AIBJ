import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { canReadPrivateCommentsAcrossScope, privateCommentVisibleSql } from './comment-privacy.js'
import { getPolicyRoles, type PermissionSession } from './permission-policies.js'
import { applyLaborVisibility, type WorkspaceRole } from './labor-workspace-access.js'

type Queryable = Pick<PoolClient, 'query'>
export type SyncNoteRecord = { type: 'quote' | 'labor'; id: string }
export type SyncNoteViewer = { unionId: string; canReadAllPrivate: boolean; isBoss: boolean }
type SyncNote = {
  id: string
  origin_type: 'quote' | 'labor'
  origin_id: string
  source_key: string | null
  author_union_id: string
  author_name: string
  body: string
  comment_type: 'quoter_note' | 'private'
  asset_ids: string[]
}

export async function syncNoteViewer(pool: Pool, session: NonNullable<PermissionSession>, type: SyncNoteRecord['type']): Promise<SyncNoteViewer> {
  const workspace = type === 'labor' ? 'labor' : 'quotation'
  return {
    unionId: session.unionId ?? '',
    canReadAllPrivate: await canReadPrivateCommentsAcrossScope(pool, session, workspace),
    isBoss: type === 'labor' && (await getPolicyRoles(pool, session, ['labor'])).has('boss'),
  }
}

// Read current visibility at apply time; drafts never expose private bodies.
export async function loadSyncNotes(
  client: Queryable, source: SyncNoteRecord, viewer: SyncNoteViewer, laborRoles?: Set<WorkspaceRole>,
): Promise<SyncNote[]> {
  const visible = (labor: boolean) => privateCommentVisibleSql('c', '$2', '$3', labor
    ? { viewerIsBossParam: '$4', assignedQuoterParam: 'pq.effective_quoter_union_id' }
    : undefined)
  const selection = (type: SyncNoteRecord['type'], from: string, condition: string, recordId: string) => `
    SELECT c.id, '${type}' AS origin_type, ${recordId}::text AS origin_id, c.source_key,
           c.author_union_id, c.author_name, c.body, c.comment_type, c.created_at,
           ARRAY(SELECT ca.asset_id::text FROM ${type}_comment_attachments ca
                 JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL
                 WHERE ca.comment_id = c.id ORDER BY a.created_at, a.id) AS asset_ids
      FROM ${from}
     WHERE ${condition} AND c.comment_type IN ('quoter_note', 'private')
       AND c.withdrawn_at IS NULL AND c.approval_action IS NULL
       AND (c.source_key IS NULL OR c.source_key NOT LIKE 'notification:%')
       AND ${visible(source.type === 'labor')}`
  const sql = source.type === 'quote'
    ? selection('quote', 'quote_comments c JOIN quotes q ON q.id = c.quote_id', 'q.id = $1 AND q.deleted_at IS NULL', 'q.id')
    : `${selection('labor', 'labor_comments c JOIN labor_fee_confirmations l ON l.id = c.labor_fee_confirmation_id JOIN production_quotes pq ON pq.id = l.production_quote_id', 'l.id = $1 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL', 'l.id')}
       UNION ALL
       ${selection('quote', `quote_comments c JOIN quotes q ON q.id = c.quote_id
          JOIN production_quotes pq ON pq.payload #>> '{fields,关联报价ID}' IN (q.id::text, q.feishu_record_id)
          JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id`, 'l.id = $1 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL AND q.deleted_at IS NULL', 'q.id')}`
  const values = source.type === 'labor'
    ? [source.id, viewer.unionId, viewer.canReadAllPrivate, viewer.isBoss]
    : [source.id, viewer.unionId, viewer.canReadAllPrivate]
  if (source.type === 'labor' && laborRoles) {
    const conditions = ['l.id = $1', 'l.deleted_at IS NULL', 'pq.deleted_at IS NULL']
    // applyLaborVisibility binds the actor at $2, matching viewer.unionId above.
    applyLaborVisibility(conditions, [source.id], laborRoles, viewer.unionId)
    const result = await client.query<{ source_visible: boolean; notes: SyncNote[] }>(
      `WITH visible_labor_source AS (
         SELECT l.id FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
          WHERE ${conditions.join(' AND ')}
       )
       SELECT EXISTS (SELECT 1 FROM visible_labor_source) AS source_visible,
              COALESCE((SELECT jsonb_agg(notes ORDER BY notes.created_at, notes.id)
                          FROM (${sql}) notes
                         WHERE EXISTS (SELECT 1 FROM visible_labor_source)), '[]'::jsonb) AS notes`,
      values,
    )
    if (!result.rows[0]?.source_visible) throw new Error('labor_status_changed')
    return result.rows[0].notes
  }
  const result = await client.query<SyncNote>(`${sql} ORDER BY created_at, id`, values)
  return result.rows
}

// Keep original authors/private types and local assets; copying sends no messages.
export async function copySyncNotes(client: Queryable, target: SyncNoteRecord, notes: SyncNote[]) {
  const table = `${target.type}_comments`
  const column = target.type === 'quote' ? 'quote_id' : 'labor_fee_confirmation_id'
  let copied = 0
  for (const note of notes) {
    if (target.type === note.origin_type && target.id === note.origin_id) continue
    const sourceKey = note.source_key?.startsWith('quote_sync:') ? note.source_key : `quote_sync:${note.origin_type}:${note.id}`
    const originalId = sourceKey.split(':')[2] ?? note.id
    const relatedDuplicate = target.type === 'labor' ? `AND NOT EXISTS (
      SELECT 1 FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
      JOIN quotes q ON pq.payload #>> '{fields,关联报价ID}' IN (q.id::text, q.feishu_record_id)
      JOIN quote_comments c ON c.quote_id = q.id WHERE l.id = $1 AND c.id::text = $8)` : ''
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO ${table} (id, ${column}, author_union_id, author_name, body, comment_type, source_key)
       SELECT $2, $1, $3, $4, $5, $6, $7
        WHERE NOT EXISTS (SELECT 1 FROM ${table} c WHERE c.${column} = $1 AND c.id::text = $8) ${relatedDuplicate}
       ON CONFLICT (${column}, source_key)
       WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO NOTHING RETURNING id`,
      [target.id, randomUUID(), note.author_union_id, note.author_name, note.body, note.comment_type, sourceKey, originalId],
    )
    const id = inserted.rows[0]?.id
    if (!id) continue
    if (note.asset_ids.length) await client.query(
      `INSERT INTO ${target.type}_comment_attachments (comment_id, asset_id)
       SELECT $1, a.id FROM file_assets a WHERE a.id = ANY($2::uuid[]) AND a.deleted_at IS NULL
       ON CONFLICT DO NOTHING`, [id, note.asset_ids],
    )
    copied += 1
  }
  return copied
}
