type FacetRow = { status: string | null; in_category: boolean; total: string | number } & Record<string, unknown>

/** Search/visibility/column filters run once; status and category cards share that set. */
export async function loadListFacetCounts(
  pool: { query: <T extends Record<string, unknown>>(sql: string, values: unknown[]) => Promise<{ rows: T[] }> },
  input: {
    fromSql: string; where: string; values: unknown[]; statusSql: string
    categories: Record<string, string>; category: string; status: string
  },
) {
  const keys = Object.keys(input.categories)
  if (keys.some(key => !/^[a-z_]+$/.test(key)) || (input.category && !keys.includes(input.category))) throw new Error('invalid_facet_category')
  const rows = await pool.query<FacetRow>(
    `WITH list_facets AS MATERIALIZED (
       SELECT ${input.statusSql} AS status,
              ${keys.map(key => `${input.categories[key]} AS ${key}`).join(',\n              ')}
         FROM ${input.fromSql} WHERE ${input.where}
     )
     SELECT status, ${input.category || 'TRUE'} AS in_category, COUNT(*)::text AS total,
            ${keys.map(key => `COUNT(*) FILTER (WHERE ${key})::int AS ${key}`).join(',\n            ')}
       FROM list_facets GROUP BY 1, 2`, input.values,
  )
  const statuses = new Map<string | null, number>()
  const categories = Object.fromEntries(keys.map(key => [key, 0]))
  let total = 0
  let all = 0
  for (const row of rows.rows) {
    const count = Number(row.total)
    all += count
    for (const key of keys) categories[key] += Number(row[key] ?? 0)
    if (row.in_category) {
      statuses.set(row.status, (statuses.get(row.status) ?? 0) + count)
      if (!input.status || row.status === input.status) total += count
    }
  }
  return {
    totalResult: { rows: [{ total }] }, allCountResult: { rows: [{ total: all }] },
    categoryResult: { rows: [categories] },
    summaryResult: { rows: [...statuses].map(([status, total]) => ({ status, total })) },
  }
}
