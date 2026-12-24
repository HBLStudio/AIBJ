import { businessRecordIdSql } from './business-record-ids.js'
import type { Pool } from 'pg'
import { contractFromSql } from './labor-list-query.js'
import { contractUnassignedPurchaserSql } from './contract-list-category.js'
import {
  CONTRACT_WORKSPACE_VISIBLE_SQL,
  contractFollowerOwnershipSql,
  contractBusinessIdJoinSql,
  relatedQuoteBusinessJoinSql,
  contractSelect,
  hasContractWorkspaceAccess,
  hasFullWorkspaceRead,
  MAX_RECORD_ID_LENGTH,
  type LaborQueryRow,
  type WorkspaceRole,
} from './labor-workspace-access.js'
import { applyExtraContractNotifyVisibility } from './supplier-contract-extra-notify.js'
import { canViewTestRecords, testRecordAccessibleSql, testRecordSql, purchaserTrainingBatchSql } from './test-record-scope.js'

export { hasContractWorkspaceAccess }

export { CONTRACT_EXPORTABLE_STATUSES, CONTRACT_ISSUE_STATUSES } from '../../shared/contract-export-access.js'

export function effectiveContractStatus(value: string | null | undefined) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed || '未下发'
}

export function applyContractVisibility(
  conditions: string[],
  values: Array<string | number | string[]>,
  roles: Set<WorkspaceRole>,
  unionId: string,
) {
  const fullAccess = roles.has('super_admin') || hasFullWorkspaceRead(roles)
  const ownTrainingAccess = roles.has('purchaser') && !canViewTestRecords(unionId)
  const unionParam = !fullAccess || ownTrainingAccess ? `$${values.push(unionId)}` : ''
  if (ownTrainingAccess) {
    conditions.push(
      `(NOT (${testRecordSql('pq')}) OR (${purchaserTrainingBatchSql('pq')} AND pq.purchaser_union_id = ${unionParam}))`,
    )
  } else {
    conditions.push(testRecordAccessibleSql('pq', unionId))
  }
  if (fullAccess) return
  conditions.push(`NOT (${contractUnassignedPurchaserSql})`)
  const scopes: string[] = []
  if (roles.has('purchaser')) {
    const purchaserScope: string[] = []
    applyExtraContractNotifyVisibility(purchaserScope, values, unionParam)
    scopes.push(purchaserScope[0]!)
  }
  if (roles.has('order_follower')) scopes.push(contractFollowerOwnershipSql(unionParam))
  conditions.push(scopes.length ? `(${scopes.join(' OR ')})` : 'FALSE')
}

export async function loadVisibleContractRow(pool: Pool, recordId: string, roles: Set<WorkspaceRole>, unionId: string) {
  if (!recordId || recordId.length > MAX_RECORD_ID_LENGTH) return null
  const conditions = [
    'pq.deleted_at IS NULL',
    'c.deleted_at IS NULL',
    CONTRACT_WORKSPACE_VISIBLE_SQL,
    `(pq.feishu_record_id = $1 OR c.id::text = $1 OR pq.id::text = $1 OR ${businessRecordIdSql('contract', 'c.id')} = $1)`,
  ]
  const values: Array<string | number | string[]> = [recordId]
  applyContractVisibility(conditions, values, roles, unionId)
  const result = await pool.query<LaborQueryRow>(
    `SELECT ${contractSelect}
       FROM ${contractFromSql}
       ${contractBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
      WHERE ${conditions.join(' AND ')}
      LIMIT 1`,
    values,
  )
  return result.rows[0] ?? null
}

export async function loadVisibleContractRows(pool: Pool, recordIds: string[], roles: Set<WorkspaceRole>, unionId: string) {
  const ids = [...new Set(recordIds.map((id) => id.trim()).filter((id) => id && id.length <= MAX_RECORD_ID_LENGTH))]
  if (!ids.length) return []
  const conditions = [
    'pq.deleted_at IS NULL',
    'c.deleted_at IS NULL',
    CONTRACT_WORKSPACE_VISIBLE_SQL,
    `(c.id::text = ANY($1::text[]) OR pq.id::text = ANY($1::text[]) OR pq.feishu_record_id = ANY($1::text[]) OR ${businessRecordIdSql('contract', 'c.id')} = ANY($1::text[]))`,
  ]
  const values: Array<string | number | string[]> = [ids]
  applyContractVisibility(conditions, values, roles, unionId)
  const result = await pool.query<LaborQueryRow>(
    `SELECT ${contractSelect}
       FROM ${contractFromSql}
       ${contractBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
      WHERE ${conditions.join(' AND ')}`,
    values,
  )
  return result.rows
}

export function resolveContractRowsByRequestIds(rows: LaborQueryRow[], recordIds: string[]) {
  const uniqueIds = [...new Set(recordIds.map((id) => id.trim()).filter(Boolean))]
  const resolved: LaborQueryRow[] = []
  const seen = new Set<string>()
  for (const id of uniqueIds) {
    const row = rows.find((item) => item.id === id || item.production_quote_id === id || item.feishu_record_id === id || item.business_id === id)
    if (!row) return null
    if (seen.has(row.id)) continue
    seen.add(row.id)
    resolved.push(row)
  }
  return resolved
}

export function contractCanExport(roles: Set<string>) {
  return roles.has('super_admin') || roles.has('purchaser')
}

export function contractJobRoles(roles: Set<string>) {
  return new Set([...roles].filter(role => role === 'super_admin' || role === 'purchaser'))
}
