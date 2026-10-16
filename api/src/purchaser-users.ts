import {
  SUPPLIER_ROSTER_NAME_FIELD,
  SUPPLIER_ROSTER_PURCHASER_FIELD,
  SUPPLIER_ROSTER_TABLE,
} from '../../shared/reference-config.js'
import { scalarReferenceValue } from '../../shared/reference-data-fields.js'

export type PurchaserUser = { unionId: string; name: string; avatarUrl: string | null }
export type SupplierRosterRow = { name: string; purchaserUnionId: string; purchaserName: string; purchaserAvatarUrl: string | null }

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }

export async function listPurchaserUsers(pool: Queryable): Promise<PurchaserUser[]> {
  const result = await pool.query(
    `SELECT DISTINCT u.feishu_union_id AS union_id, u.name, u.avatar_url
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code IN ('purchaser', 'super_admin')
      WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL AND u.feishu_union_id NOT LIKE 'ou_%'
      ORDER BY u.name`,
  )
  return result.rows.map((row) => ({
    unionId: String(row.union_id),
    name: String(row.name ?? ''),
    avatarUrl: typeof row.avatar_url === 'string' ? row.avatar_url : null,
  }))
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
    const fields = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? (row.payload as { fields?: Record<string, unknown> }).fields ?? {}
      : {}
    const name = scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD])
    const purchaserUnionId = typeof row.purchaser_union_id === 'string' ? row.purchaser_union_id : scalarReferenceValue(fields[SUPPLIER_ROSTER_PURCHASER_FIELD])
    if (!name || !purchaserUnionId) continue
    rows.push({
      name,
      purchaserUnionId,
      purchaserName: typeof row.purchaser_name === 'string' && row.purchaser_name.trim() ? row.purchaser_name : purchaserUnionId,
      purchaserAvatarUrl: typeof row.purchaser_avatar_url === 'string' ? row.purchaser_avatar_url : null,
    })
  }
  return rows
}

export async function findSupplierRoster(pool: Queryable, supplierName: string): Promise<SupplierRosterRow | null> {
  const name = supplierName.trim()
  if (!name) return null
  const rows = await listSupplierRoster(pool)
  return rows.find((row) => row.name === name) ?? null
}
