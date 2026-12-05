import type { Pool } from 'pg'
import { parseMaybeJson, payloadFields, payloadFieldText, personFromField } from './new-quote-fields.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

type ExportMode = 'supplier-contract' | 'purchase'
type Follower = { unionId: string; name: string }
const NON_NAMES = new Set(['业务员', '跟单员', '报价员', '采购员', '未分配'])
const PERSON_ID = /^(?:on_|ou_)|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function displayName(value: string | null | undefined): string {
  const name = value?.trim() ?? ''
  return PERSON_ID.test(name) || NON_NAMES.has(name) ? '' : name
}

function followerFromField(value: unknown): Follower | null {
  const parsed = parseMaybeJson(value)
  const person = personFromField(parsed)
  if (person) return { unionId: person.unionId, name: displayName(person.name) }
  const text = payloadFieldText(parsed)
  if (text?.startsWith('on_')) return { unionId: text, name: '' }
  const name = displayName(text)
  return name ? { unionId: '', name } : null
}

function exportFollower(row: LaborQueryRow, mode: ExportMode): Follower | null {
  const fields = payloadFields(row.fields)
  const payload = row.production_order_payload
  const production = {
    ...(payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}),
    ...payloadFields(payload),
  } as Record<string, unknown>
  const values = mode === 'purchase'
    ? [production.跟单员, production.handlerId, fields.跟单员]
    : [fields.跟单员, production.handlerId, production.跟单员]
  for (const value of values) {
    const person = followerFromField(value)
    if (person && (person.unionId || person.name)) return person
  }
  return null
}

export function contractExportFollowerName(
  row: LaborQueryRow,
  mode: ExportMode,
  names?: ReadonlyMap<string, string>,
): string {
  const follower = exportFollower(row, mode)
  if (!follower) return ''
  return displayName(names?.get(follower.unionId)) || follower.name
}

export function contractExportFollowerIdentity(row: LaborQueryRow, mode: ExportMode): string | null {
  const identity = exportFollower(row, mode)?.unionId.trim() ?? ''
  return /^on_[A-Za-z0-9_-]{1,197}$/.test(identity) ? identity : null
}

export async function loadContractExportFollowerNames(pool: Pool, rows: LaborQueryRow[], mode: ExportMode) {
  const unionIds = [...new Set(rows.map((row) => exportFollower(row, mode)?.unionId).filter((id): id is string => Boolean(id)))]
  if (!unionIds.length) return new Map<string, string>()
  const result = await pool.query<{ feishu_union_id: string; name: string | null }>(
    `SELECT feishu_union_id, name FROM users WHERE feishu_union_id = ANY($1::text[])`,
    [unionIds],
  )
  return new Map(result.rows.map((user) => [user.feishu_union_id, displayName(user.name)]))
}
