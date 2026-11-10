import type { Pool } from 'pg'

export async function loadLocalLaborQuote(pool: Pick<Pool, 'query'>, laborId: string | null | undefined) {
  if (!laborId) return null
  const result = await pool.query<{ id: string; feishu_record_id: string | null; payload: unknown }>(
    `SELECT q.id, q.feishu_record_id, q.payload
       FROM labor_fee_confirmations l
       JOIN quotes q ON q.id = l.quote_id AND q.deleted_at IS NULL
      WHERE l.id = $1::uuid AND l.deleted_at IS NULL
      LIMIT 1`,
    [laborId],
  )
  return result.rows[0] ?? null
}
