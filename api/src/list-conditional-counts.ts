/** Count overlapping facets in one scan; expand the aggregate after counting. */
export function conditionalCountsSql(
  conditions: Record<string, string>,
  where: string,
  fromSqlFor: (predicate: string) => string,
) {
  const entries = Object.entries(conditions)
  if (!entries.length || entries.some(([key]) => !/^[a-z_:]+$/.test(key))) throw new Error('invalid_count_keys')
  const from = fromSqlFor([where, ...entries.map(([, condition]) => condition)].join('\n'))
  return `SELECT facet.view, facet.count
    FROM (SELECT ${entries.map(([key, condition]) => `COUNT(*) FILTER (WHERE ${condition})::text AS "${key}"`).join(',\n                 ')}
            FROM ${from} WHERE ${where}) counts
    CROSS JOIN LATERAL (VALUES ${entries.map(([key]) => `('${key}', counts."${key}")`).join(', ')}) facet(view, count)`
}
