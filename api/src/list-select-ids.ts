import type { Pool } from 'pg'

export const MAX_LIST_SELECT_ALL_IDS = 5000

export function parseIdsOnly(value?: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value
  return raw === '1' || raw === 'true'
}

export async function loadListSelectionIds(
  pool: Pool,
  input: { idSql: string; fromSql: string; whereSql: string; values: Array<string | number | string[]> },
): Promise<{ ok: true; ids: string[]; total: number } | { ok: false; error: 'select_all_too_many'; max: number }> {
  const count = await pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM ${input.fromSql} WHERE ${input.whereSql}`,
    input.values,
  )
  const total = Number(count.rows[0]?.total ?? 0)
  if (!Number.isFinite(total) || total <= 0) return { ok: true, ids: [], total: 0 }
  if (total > MAX_LIST_SELECT_ALL_IDS) return { ok: false, error: 'select_all_too_many', max: MAX_LIST_SELECT_ALL_IDS }
  const limitParam = `$${input.values.length + 1}`
  const rows = await pool.query<{ id: string | null }>(
    `SELECT ${input.idSql} AS id FROM ${input.fromSql} WHERE ${input.whereSql} LIMIT ${limitParam}`,
    [...input.values, MAX_LIST_SELECT_ALL_IDS + 1],
  )
  if (rows.rows.length > MAX_LIST_SELECT_ALL_IDS) return { ok: false, error: 'select_all_too_many', max: MAX_LIST_SELECT_ALL_IDS }
  return {
    ok: true,
    ids: rows.rows.map((row) => row.id).filter((id): id is string => Boolean(id && String(id).trim())),
    total,
  }
}
