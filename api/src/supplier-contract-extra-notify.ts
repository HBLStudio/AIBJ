import type { Pool } from 'pg'

export const EXTRA_CONTRACT_NOTIFY_SUPPLIERS = ['广州番禺玉锦福', '向先生'] as const
export const EXTRA_CONTRACT_NOTIFY_USER_NAME = '黄亚晓'

export function supplierMatchesExtraContractNotify(...names: Array<string | null | undefined>) {
  return names.some((name) => (EXTRA_CONTRACT_NOTIFY_SUPPLIERS as readonly string[]).includes(name?.trim() ?? ''))
}

export async function loadExtraContractNotifyUnionIds(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<{ feishu_union_id: string }>(
    `SELECT DISTINCT u.feishu_union_id
       FROM users u
      WHERE u.name = $1 AND u.is_active = true AND u.feishu_union_id IS NOT NULL`,
    [EXTRA_CONTRACT_NOTIFY_USER_NAME],
  )
  return result.rows.map((row) => row.feishu_union_id)
}

export function applyExtraContractNotifyVisibility(
  conditions: string[],
  values: Array<string | number | string[]>,
  unionParam: string,
) {
  values.push([...EXTRA_CONTRACT_NOTIFY_SUPPLIERS])
  const suppliersParam = `$${values.length}`
  values.push(EXTRA_CONTRACT_NOTIFY_USER_NAME)
  const nameParam = `$${values.length}`
  conditions.push(`(
    pq.purchaser_union_id = ${unionParam}
    OR (
      BTRIM(COALESCE(pq.supplier_name, '')) = ANY(${suppliersParam}::text[])
      AND ${unionParam} IN (
        SELECT u.feishu_union_id
          FROM users u
         WHERE u.name = ${nameParam} AND u.is_active = true AND u.feishu_union_id IS NOT NULL
      )
    )
  )`)
}
