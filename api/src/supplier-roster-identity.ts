import type { Pool } from 'pg'

export type SupplierIdentity = { supplierCode: string; supplierName: string; purchaserUnionId: string | null; active: boolean }

/** Resolve only a unique active roster identity. Name matching includes retired aliases, so a historical collision stays ambiguous.
 * Read-only preparation helper: a future sender must call/recheck under its business transaction locks before persisting an event.
 */
export async function resolveSupplierIdentity(db: Pick<Pool, 'query'>, input: { supplierCode?: string | null; supplierName?: string | null }): Promise<SupplierIdentity> {
  const code = input.supplierCode?.trim() || null
  const name = input.supplierName?.trim() || null
  if (!code && !name) throw new Error('supplier_identity_required')
  const result = await db.query<SupplierIdentity>(
    `SELECT r.supplier_code AS "supplierCode",
            BTRIM(COALESCE(r.payload #>> '{fields,供应商名称}', '')) AS "supplierName",
            u.feishu_union_id AS "purchaserUnionId",
            r.deleted_at IS NULL AS active
       FROM reference_records r
       LEFT JOIN users u ON u.feishu_union_id = NULLIF(BTRIM(COALESCE(r.payload #>> '{fields,采购员,0}', r.payload #>> '{fields,采购员}', '')), '')
         AND u.is_active = true
      WHERE r.category = '供应商花名册' AND r.deleted_at IS NULL AND (
        ($1::text IS NOT NULL AND r.supplier_code = $1) OR
        ($1::text IS NULL AND r.supplier_code IN (SELECT supplier_code FROM supplier_name_history WHERE name = $2))
      ) ORDER BY r.supplier_code`, [code, name],
  )
  const rows = result.rows
  if (!code) {
    const historical = await db.query<{ count: string }>(
      'SELECT COUNT(DISTINCT supplier_code)::text AS count FROM supplier_name_history WHERE name = $1', [name])
    if (Number(historical.rows[0]?.count ?? 0) > 1) throw new Error('supplier_identity_name_ambiguous')
  }
  if (code) {
    if (rows.length !== 1) throw new Error('supplier_identity_code_not_found_or_inactive')
    if (name && rows[0]!.supplierName !== name) {
      const alias = await db.query<{ matches: boolean }>(
        'SELECT EXISTS(SELECT 1 FROM supplier_name_history WHERE supplier_code = $1 AND name = $2) AS matches', [code, name])
      if (!alias.rows[0]?.matches) throw new Error('supplier_identity_code_name_mismatch')
    }
    if (!rows[0]!.purchaserUnionId) throw new Error('supplier_identity_purchaser_unavailable')
    return rows[0]!
  }
  if (rows.length !== 1) throw new Error(rows.length ? 'supplier_identity_name_ambiguous' : 'supplier_identity_name_not_found')
  if (!rows[0]!.purchaserUnionId) throw new Error('supplier_identity_purchaser_unavailable')
  return rows[0]!
}
