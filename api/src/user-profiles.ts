import type { Pool } from 'pg'

const ROLE_TITLE_NAMES = new Set(['业务员', '跟单员', '报价员', '采购员', '未分配'])

export type LocalPerson = {
  unionId?: string | null
  name: string
  avatarUrl?: string | null
}

type UserRow = { feishu_union_id: string; name: string | null; avatar_url: string | null }

export async function resolveLocalPeople(pool: Pool, people: Array<LocalPerson | null | undefined>) {
  const targets = people.filter((person): person is LocalPerson => Boolean(person))
  const unionIds = [...new Set(targets.map((person) => person.unionId?.trim()).filter((value): value is string => Boolean(value)))]
  const names = [...new Set(targets.map((person) => {
    const name = person.name.trim()
    return name && !ROLE_TITLE_NAMES.has(name) ? name : null
  }).filter((value): value is string => Boolean(value)))]
  if (!unionIds.length && !names.length) return
  const result = await pool.query<UserRow>(
    `SELECT feishu_union_id, name, avatar_url
       FROM users
      WHERE is_active = true
        AND (
          (cardinality($1::text[]) > 0 AND feishu_union_id = ANY($1::text[]))
          OR (cardinality($2::text[]) > 0 AND name = ANY($2::text[]))
        )`,
    [unionIds, names],
  )
  const byUnionId = new Map(result.rows.map((row) => [row.feishu_union_id, row]))
  const nameCounts = new Map<string, number>()
  for (const row of result.rows) {
    if (!row.name) continue
    nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1)
  }
  const byName = new Map<string, UserRow>()
  for (const row of result.rows) {
    if (row.name && nameCounts.get(row.name) === 1) byName.set(row.name, row)
  }
  for (const person of targets) {
    const unionId = person.unionId?.trim() || null
    const user = (unionId ? byUnionId.get(unionId) : undefined) ?? byName.get(person.name.trim())
    if (!user) continue
    person.unionId = user.feishu_union_id
    if (user.name) person.name = user.name
    person.avatarUrl = user.avatar_url || person.avatarUrl
  }
}
