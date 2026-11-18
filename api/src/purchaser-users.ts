import {
  SUPPLIER_ROSTER_NAME_FIELD,
  SUPPLIER_ROSTER_PURCHASER_FIELD,
  SUPPLIER_ROSTER_LEAD_TIME_FIELD,
  SUPPLIER_ROSTER_TABLE,
} from '../../shared/reference-config.js'
import { scalarReferenceValue, supplierLeadTimeDays } from '../../shared/reference-data-fields.js'

export type PurchaserUser = { unionId: string; name: string; avatarUrl: string | null }
export type PurchaserDirectory = { users: PurchaserUser[]; labels: Record<string, string> }
export type SupplierRosterRow = { name: string; purchaserUnionId: string; purchaserName: string; purchaserAvatarUrl: string | null; leadTimeDays: number }

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }

function referenceFields(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const fields = (payload as { fields?: unknown }).fields
  return fields && typeof fields === 'object' && !Array.isArray(fields) ? fields as Record<string, unknown> : {}
}

export async function listPurchaserUsers(pool: Queryable): Promise<PurchaserDirectory> {
  const result = await pool.query(
    `SELECT DISTINCT u.feishu_union_id AS union_id, u.name, u.avatar_url
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code IN ('purchaser', 'super_admin')
      WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL AND u.feishu_union_id NOT LIKE 'ou_%'
      ORDER BY u.name`,
  )
  const users = result.rows.map((row) => ({
    unionId: String(row.union_id),
    name: String(row.name ?? ''),
    avatarUrl: typeof row.avatar_url === 'string' ? row.avatar_url : null,
  }))
  const assigned = await pool.query(
    `SELECT DISTINCT u.feishu_union_id AS union_id, u.name
       FROM reference_records rr
       JOIN users u ON u.feishu_union_id = NULLIF(BTRIM(rr.payload #>> '{fields,${SUPPLIER_ROSTER_PURCHASER_FIELD}}'), '')
      WHERE rr.category = $1 AND rr.deleted_at IS NULL
        AND u.name IS NOT NULL AND BTRIM(u.name) <> ''`,
    [SUPPLIER_ROSTER_TABLE],
  )
  const labels = Object.fromEntries(assigned.rows.map((row) => [String(row.union_id), String(row.name)]))
  return { users, labels }
}

export async function listSupplierRoster(pool: Queryable): Promise<SupplierRosterRow[]> {
  const result = await pool.query(
    `SELECT payload, purchaser.feishu_union_id AS purchaser_union_id, purchaser.name AS purchaser_name, purchaser.avatar_url AS purchaser_avatar_url
       FROM reference_records r
       LEFT JOIN users purchaser ON purchaser.feishu_union_id = NULLIF(BTRIM(r.payload #>> '{fields,${SUPPLIER_ROSTER_PURCHASER_FIELD}}'), '')
      WHERE r.category = $1 AND r.deleted_at IS NULL
      ORDER BY purchaser.name NULLS LAST, r.business_id`,
    [SUPPLIER_ROSTER_TABLE],
  )
  const rows: SupplierRosterRow[] = []
  for (const row of result.rows) {
    const fields = referenceFields(row.payload)
    const name = scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD])
    const purchaserUnionId = typeof row.purchaser_union_id === 'string' ? row.purchaser_union_id : scalarReferenceValue(fields[SUPPLIER_ROSTER_PURCHASER_FIELD])
    if (!name || !purchaserUnionId) continue
    rows.push({
      name,
      purchaserUnionId,
      purchaserName: typeof row.purchaser_name === 'string' && row.purchaser_name.trim() ? row.purchaser_name : purchaserUnionId,
      purchaserAvatarUrl: typeof row.purchaser_avatar_url === 'string' ? row.purchaser_avatar_url : null,
      leadTimeDays: supplierLeadTimeDays(name, fields[SUPPLIER_ROSTER_LEAD_TIME_FIELD]),
    })
  }
  return rows
}

export async function listSupplierRosterNames(pool: Queryable): Promise<string[]> {
  const result = await pool.query(
    `SELECT payload
       FROM reference_records
      WHERE category = $1 AND deleted_at IS NULL
      ORDER BY business_id`,
    [SUPPLIER_ROSTER_TABLE],
  )
  return [...new Set(result.rows
    .map((row) => scalarReferenceValue(referenceFields(row.payload)[SUPPLIER_ROSTER_NAME_FIELD]))
    .filter(Boolean))]
}

export async function findSupplierRoster(pool: Queryable, supplierName: string): Promise<SupplierRosterRow | null> {
  const name = supplierName.trim()
  if (!name) return null
  const rows = await listSupplierRoster(pool)
  return rows.find((row) => row.name === name) ?? null
}

export async function listValidSupplierRoster(pool: Queryable): Promise<SupplierRosterRow[]> {
  const rows = await listSupplierRoster(pool)
  const grouped = new Map<string, SupplierRosterRow[]>()
  for (const row of rows) {
    const name = row.name.trim()
    const purchaserUnionId = row.purchaserUnionId.trim()
    if (!name || !purchaserUnionId) continue
    const group = grouped.get(name) ?? []
    group.push({ ...row, name, purchaserUnionId })
    grouped.set(name, group)
  }
  const valid: SupplierRosterRow[] = []
  for (const rowsForName of grouped.values()) {
    const purchaserIds = new Set(rowsForName.map((row) => row.purchaserUnionId))
    if (purchaserIds.size !== 1) continue
    const first = rowsForName[0]
    if (first) valid.push(first)
  }
  return valid
}

export async function findValidSupplierRoster(pool: Queryable, supplierName: string): Promise<SupplierRosterRow | null> {
  const name = supplierName.trim()
  if (!name) return null
  const rows = await listValidSupplierRoster(pool)
  return rows.find((row) => row.name === name) ?? null
}
