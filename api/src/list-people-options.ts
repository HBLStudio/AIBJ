import type { ColumnFilterExpression } from './list-column-filters.js'

export async function loadPeopleOptions(
  pool: { query: <T extends Record<string, unknown>>(sql: string, values: unknown[]) => Promise<{ rows: T[] }> },
  fields: Array<[string, ColumnFilterExpression]>,
) {
  const roles = [...new Set(fields.flatMap(([, field]) => [...field.optionRoles!]))]
  const result = await pool.query<{ value: string; role_codes: string[] }>(
    `SELECT BTRIM(u.name) AS value, ARRAY_AGG(DISTINCT r.code) AS role_codes
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = ANY($1::text[])
      WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
        AND NULLIF(BTRIM(u.name), '') IS NOT NULL
      GROUP BY BTRIM(u.name)
      ORDER BY value`,
    [roles],
  )
  return new Map(fields.map(([name, field]) => [name, [...new Set(result.rows
    .filter(row => field.optionRoles!.some(role => row.role_codes?.includes(role)))
    .map(row => row.value))]]))
}
