import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { commentArchiveContent } from './comment-lifecycle.js'
import { createBitableRecord, findBitableRecordByField, updateBitableRecord, uploadBitableFile } from './feishu-base.js'


export async function archiveQuoteComment(pool: Pool, config: AppConfig, commentId: string) {
  const tableId = config.FEISHU_COMMENT_TABLE_ID
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN || config.FEISHU_QUOTE_BASE_TOKEN
  if (!tableId || !baseToken) throw new Error('feishu_comment_table_not_configured')
  const result = await pool.query<{ id: string; body: string; withdrawn_at: Date | null; author_union_id: string; author_name: string; quote_id: string; feishu_record_id: string | null; created_at: Date }>(
    `SELECT c.id, c.body, c.withdrawn_at, c.author_union_id, c.author_name, c.quote_id, q.feishu_record_id, c.created_at
     FROM quote_comments c JOIN quotes q ON q.id = c.quote_id WHERE c.id = $1`, [commentId],
  )
  const comment = result.rows[0]
  if (!comment) throw new Error('comment_not_found')
  if (!comment.feishu_record_id) throw new Error('quote_feishu_record_missing')
  const attachments = await pool.query<{ storage_path: string; original_name: string; content_type: string | null }>(
    `SELECT a.storage_path, a.original_name, a.content_type
     FROM quote_comment_attachments ca
     JOIN file_assets a ON a.id = ca.asset_id
     WHERE ca.comment_id = $1 AND a.access_scope = 'comment' AND a.deleted_at IS NULL
     ORDER BY a.created_at`, [commentId],
  )
  const attachmentTokens = [] as Array<{ file_token: string }>
  for (const attachment of attachments.rows) {
    const buffer = await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, attachment.storage_path))
    attachmentTokens.push({ file_token: await uploadBitableFile(config, {
      filename: attachment.original_name,
      mimetype: attachment.content_type || 'application/octet-stream',
      buffer,
    }, baseToken, 'bitable_file') })
  }
  const mentions = await pool.query<{ mentioned_union_id: string }>('SELECT mentioned_union_id FROM quote_comment_mentions WHERE comment_id = $1 ORDER BY created_at LIMIT 1', [commentId])
  const fields = {
    备注记录ID: comment.id,
    关联记录类型: '珠宝报价记录',
    备注时间: comment.created_at.getTime(),
    备注内容: commentArchiveContent(comment.body, comment.withdrawn_at),
    关联记录ID: comment.feishu_record_id,
    备注发起人: [{ id: comment.author_union_id }],
    ...(mentions.rows[0]?.mentioned_union_id ? { 备注接收人: [{ id: mentions.rows[0].mentioned_union_id }] } : {}),
    ...(attachmentTokens.length ? { 备注附件: attachmentTokens } : {}),
  }
  const existing = await pool.query<{ feishu_record_id: string }>('SELECT feishu_record_id FROM comment_feishu_links WHERE comment_id = $1', [commentId])
  if (existing.rows[0]) {
    await updateBitableRecord(config, baseToken, tableId, existing.rows[0].feishu_record_id, fields)
    return existing.rows[0].feishu_record_id
  }
  const remote = await findBitableRecordByField(config, baseToken, tableId, '备注记录ID', commentId)
  if (remote?.record_id) {
    await updateBitableRecord(config, baseToken, tableId, remote.record_id, fields)
    await pool.query('INSERT INTO comment_feishu_links (comment_id, feishu_record_id) VALUES ($1, $2) ON CONFLICT (comment_id) DO UPDATE SET feishu_record_id = EXCLUDED.feishu_record_id', [commentId, remote.record_id])
    return remote.record_id
  }
  const created = await createBitableRecord(config, baseToken, tableId, fields)
  await pool.query('INSERT INTO comment_feishu_links (comment_id, feishu_record_id) VALUES ($1, $2) ON CONFLICT (comment_id) DO UPDATE SET feishu_record_id = EXCLUDED.feishu_record_id', [commentId, created.record_id])
  return created.record_id
}


export async function archiveLaborComment(pool: Pool, config: AppConfig, commentId: string) {
  const tableId = config.FEISHU_COMMENT_TABLE_ID
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN || config.FEISHU_QUOTE_BASE_TOKEN
  if (!tableId || !baseToken) throw new Error('feishu_comment_table_not_configured')
  const result = await pool.query<{ id: string; body: string; withdrawn_at: Date | null; author_union_id: string; author_name: string; feishu_record_id: string | null; created_at: Date }>(
    `SELECT c.id, c.body, c.withdrawn_at, c.author_union_id, c.author_name, pq.feishu_record_id, c.created_at
       FROM labor_comments c
       JOIN labor_fee_confirmations l ON l.id = c.labor_fee_confirmation_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
      WHERE c.id = $1`,
    [commentId],
  )
  const comment = result.rows[0]
  if (!comment) throw new Error('comment_not_found')
  if (!comment.feishu_record_id) throw new Error('labor_feishu_record_missing')
  const attachments = await pool.query<{ storage_path: string; original_name: string; content_type: string | null }>(
    `SELECT a.storage_path, a.original_name, a.content_type
       FROM labor_comment_attachments ca
       JOIN file_assets a ON a.id = ca.asset_id
      WHERE ca.comment_id = $1 AND a.access_scope = 'comment' AND a.deleted_at IS NULL
      ORDER BY a.created_at`,
    [commentId],
  )
  const attachmentTokens = [] as Array<{ file_token: string }>
  for (const attachment of attachments.rows) {
    const buffer = await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, attachment.storage_path))
    attachmentTokens.push({ file_token: await uploadBitableFile(config, {
      filename: attachment.original_name,
      mimetype: attachment.content_type || 'application/octet-stream',
      buffer,
    }, baseToken, 'bitable_file') })
  }
  const mentions = await pool.query<{ mentioned_union_id: string }>('SELECT mentioned_union_id FROM labor_comment_mentions WHERE comment_id = $1 ORDER BY created_at LIMIT 1', [commentId])
  const fields = {
    备注记录ID: comment.id,
    关联记录类型: '工费确认记录',
    备注时间: comment.created_at.getTime(),
    备注内容: commentArchiveContent(comment.body, comment.withdrawn_at),
    关联记录ID: comment.feishu_record_id,
    备注发起人: [{ id: comment.author_union_id }],
    ...(mentions.rows[0]?.mentioned_union_id ? { 备注接收人: [{ id: mentions.rows[0].mentioned_union_id }] } : {}),
    ...(attachmentTokens.length ? { 备注附件: attachmentTokens } : {}),
  }
  const existing = await pool.query<{ feishu_record_id: string }>('SELECT feishu_record_id FROM labor_comment_feishu_links WHERE comment_id = $1', [commentId])
  if (existing.rows[0]) {
    await updateBitableRecord(config, baseToken, tableId, existing.rows[0].feishu_record_id, fields)
    return existing.rows[0].feishu_record_id
  }
  const remote = await findBitableRecordByField(config, baseToken, tableId, '备注记录ID', commentId)
  if (remote?.record_id) {
    await updateBitableRecord(config, baseToken, tableId, remote.record_id, fields)
    await pool.query('INSERT INTO labor_comment_feishu_links (comment_id, feishu_record_id) VALUES ($1, $2) ON CONFLICT (comment_id) DO UPDATE SET feishu_record_id = EXCLUDED.feishu_record_id', [commentId, remote.record_id])
    return remote.record_id
  }
  const created = await createBitableRecord(config, baseToken, tableId, fields)
  await pool.query('INSERT INTO labor_comment_feishu_links (comment_id, feishu_record_id) VALUES ($1, $2) ON CONFLICT (comment_id) DO UPDATE SET feishu_record_id = EXCLUDED.feishu_record_id', [commentId, created.record_id])
  return created.record_id
}
