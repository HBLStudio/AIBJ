export const QUOTE_MENTION_ROLE_CODES = ['super_admin', 'quoter', 'sales'] as const
export const LABOR_MENTION_ROLE_CODES = ['super_admin', 'quoter', 'design_dev', 'boss'] as const
export const PRODUCTION_MENTION_ROLE_CODES = ['super_admin', 'sales', 'order_follower', 'quoter'] as const

export const MENTION_CANDIDATE_LIMIT = 80

export type MentionCandidate = {
  unionId: string
  name: string
  avatarUrl: string | null
  roleName: string
}

type MentionDb = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
}

function mentionDb(db: object): MentionDb {
  return db as MentionDb
}

export function mentionQueryText(value: unknown) {
  return String(value ?? '').trim()
}

export async function listMentionCandidates(db: object, roleCodes: readonly string[], query: string): Promise<MentionCandidate[]> {
  const result = await mentionDb(db).query(
    `SELECT union_id, name, avatar_url, role_name
       FROM (
         SELECT DISTINCT ON (u.feishu_union_id)
                u.feishu_union_id AS union_id,
                u.name,
                u.avatar_url,
                r.name AS role_name
           FROM users u
           JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
           JOIN roles r ON r.id = ra.role_id AND r.code = ANY($1::text[])
          WHERE u.is_active = true
            AND u.feishu_union_id IS NOT NULL
            AND ($2 = '' OR u.name ILIKE '%' || $2 || '%')
          ORDER BY u.feishu_union_id, r.name
       ) candidates
      ORDER BY name
      LIMIT $3`,
    [roleCodes, mentionQueryText(query), MENTION_CANDIDATE_LIMIT],
  )
  return result.rows.flatMap((row) => {
    const unionId = typeof row.union_id === 'string' ? row.union_id : ''
    const name = typeof row.name === 'string' ? row.name : ''
    if (!unionId || !name) return []
    return [{
      unionId,
      name,
      avatarUrl: typeof row.avatar_url === 'string' ? row.avatar_url : null,
      roleName: typeof row.role_name === 'string' ? row.role_name : '',
    }]
  })
}

export async function allowedMentionNames(db: object, roleCodes: readonly string[], unionIds: string[]) {
  const ids = [...new Set(unionIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) return new Map<string, string>()
  const result = await mentionDb(db).query(
    `SELECT DISTINCT u.feishu_union_id AS union_id, u.name
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = ANY($1::text[])
      WHERE u.is_active = true
        AND u.feishu_union_id = ANY($2::text[])`,
    [roleCodes, ids],
  )
  return new Map(result.rows.flatMap((row) => {
    const unionId = typeof row.union_id === 'string' ? row.union_id : ''
    const name = typeof row.name === 'string' ? row.name : ''
    return unionId && name ? [[unionId, name] as const] : []
  }))
}

export function validMentionUnionIds(mentions: Array<{ unionId: string }>, allowed: Map<string, string>) {
  return [...new Set(mentions.map((item) => item.unionId).filter((id) => allowed.has(id)))]
}
