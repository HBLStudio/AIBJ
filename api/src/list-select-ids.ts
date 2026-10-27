import type { Pool } from 'pg'

export const MAX_LIST_SELECTION_PAGE_SIZE = 5000
export const LIST_SELECT_IDS_PAGE_SIZE = 1000

export function parseIdsOnly(value?: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value
  return raw === '1' || raw === 'true'
}

export function parseIdsPageSize(value?: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value
  if (raw === undefined || raw === '') return LIST_SELECT_IDS_PAGE_SIZE
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_LIST_SELECTION_PAGE_SIZE ? parsed : null
}

export async function loadListSelectionIds(
  pool: Pool,
  input: { idSql: string; cursorIdSql: string; fromSql: string; whereSql: string; values: Array<string | number | string[]>; afterId?: string; pageSize?: number },
): Promise<{ ok: true; ids: string[]; total: number; nextAfterId: string | null } | { ok: false; error: 'invalid_list_selection_cursor' }> {
  if (input.afterId !== undefined && (typeof input.afterId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.afterId))) {
    return { ok: false, error: 'invalid_list_selection_cursor' }
  }
  const count = await pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM ${input.fromSql} WHERE ${input.whereSql}`,
    input.values,
  )
  const total = Number(count.rows[0]?.total ?? 0)
  if (!Number.isFinite(total) || total <= 0) return { ok: true, ids: [], total: 0, nextAfterId: null }
  const pageSize = input.pageSize ?? LIST_SELECT_IDS_PAGE_SIZE
  const queryValues = [...input.values]
  const afterCondition = input.afterId ? ` AND ${input.cursorIdSql} > $${queryValues.push(input.afterId)}::uuid` : ''
  const limitParam = `$${queryValues.push(pageSize + 1)}`
  const rows = await pool.query<{ id: string | null; selection_cursor: string }>(
    `SELECT ${input.idSql} AS id, ${input.cursorIdSql}::text AS selection_cursor FROM ${input.fromSql} WHERE (${input.whereSql})${afterCondition} ORDER BY ${input.cursorIdSql} ASC LIMIT ${limitParam}`,
    queryValues,
  )
  const pageRows = rows.rows.slice(0, pageSize)
  const page = pageRows.map((row) => row.id).filter((id): id is string => Boolean(id && String(id).trim()))
  return {
    ok: true,
    ids: page,
    total,
    nextAfterId: rows.rows.length > pageSize ? pageRows.at(-1)?.selection_cursor ?? null : null,
  }
}
