import { businessRecordIdJoin, businessRecordIdSql } from './business-record-ids.js'
import type { Pool } from 'pg'
import { productionFinalFromCadSql } from './production-final-cad.js'
import { hasLaborQuoterRole } from '../../shared/labor-actions.js'
import { getPolicyRoles, type PermissionSession } from './permission-policies.js'
import { contractListStatusSql, contractVoidedAtSql } from './contract-void-status.js'
import { testRecordAccessibleSql, testRecordListSql, testRecordSql, type TestRecordScope } from './test-record-scope.js'
import { bitableLaborUpdateContractSql } from './labor-bitable-update-access.js'

export type WorkspaceRole = 'super_admin' | 'boss' | 'quoter' | 'design_dev' | 'purchaser' | 'order_follower' | 'labor_fee_reader' | 'workspace_reader' | 'workspace_editor'
export type QueueRow = {
  id: string
  production_quote_id: string
  business_id?: string | null
  feishu_record_id: string | null
  legacy_labor_id?: string | null
  related_quote_business_id?: string | null
  production_record_id: string | null
  sku: unknown
  quantity: unknown
  supplier_name: string | null
  labor_type: string | null
  labor_status: string | null
  contract_status: string | null
  workspace_contract_status?: string
  quoter_union_id: string | null
  quoter_name: string | null
  purchaser_union_id: string | null
  purchaser_name: string | null
  final_amount: number | string | null
  final_price?: number | string | null
  final_plate_fee?: number | string | null
  sample_fee?: number | string | null
  purchase_cost?: number | string | null
  sync_status: string
  updated_at: string
  urgent_at?: string | null
}
export type LaborQueryRow = Omit<QueueRow, 'sku' | 'quantity'> & {
  can_update_bitable_labor?: boolean
  record_scope?: TestRecordScope
  source_base_token?: string | null
  source_table_id?: string | null
  production_source_origin?: string | null
  production_workflow_entry?: string | null
  fields: unknown
  supplier_code?: string | null
  production_order_payload?: unknown
  production_order_workflow_status?: string | null
  production_order_void_status?: string | null
  production_order_close_status?: string | null
  production_business_note_payload?: unknown
  production_final_confirmation_images?: unknown
  production_order_quote_record_id?: string | null
  skip_labor_confirmation?: boolean | null
  created_at: string
  labor_id?: string | null
  list_order_type?: string | null
  list_salesperson?: unknown
  list_material?: string | null
  list_style?: string | null
  list_production_requirements?: string | null
  list_supplier_notes?: string | null
  owner_confirmed_at?: Date | string | null
  voided_at?: Date | string | null
}

export const MAX_ROWS = 200
export const MAX_RECORD_ID_LENGTH = 200
export const MAX_IMAGE_TOKEN_LENGTH = 500
export const laborStatuses = new Set(['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'])
export const contractStatuses = new Set(['未下发', '已下发', '已变更', '已变更已下发', '已撤回', '已作废'])
export const effectiveContractStatusSql = `COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发')`
export const CONTRACT_WORKSPACE_VISIBLE_SQL = `(pq.labor_status = '审核通过' OR pq.contract_status = '已撤回')`
export const effectiveLaborTypeSql = `COALESCE(NULLIF(BTRIM(pq.labor_type), ''), '原始工费')`
const workspaceRoleCodes: WorkspaceRole[] = ['super_admin', 'boss', 'quoter', 'design_dev', 'purchaser', 'order_follower', 'labor_fee_reader', 'workspace_reader', 'workspace_editor']

// A follower may enter the contract workspace only for contracts that belong
// to a production order assigned to them. Name-based or purchaser-based
// matches never grant this scope.
export function contractFollowerOwnershipSql(unionParam: string) {
  return `EXISTS (
    SELECT 1
      FROM production_orders owned_po
     WHERE owned_po.deleted_at IS NULL
       AND COALESCE(
         NULLIF(BTRIM(owned_po.handler_union_id), ''),
         NULLIF(BTRIM(owned_po.payload->>'handlerId'), '')
       ) = ${unionParam}
       AND (
         owned_po.id = pq.production_order_id
         OR (
           pq.production_record_id IS NOT NULL
           AND owned_po.feishu_record_id = pq.production_record_id
         )
       )
  )`
}

export const laborBusinessIdJoinSql = businessRecordIdJoin('labor_business', 'labor', 'l.id')
export const contractBusinessIdJoinSql = businessRecordIdJoin('contract_business', 'contract', 'c.id')
export const relatedQuoteBusinessJoinSql = `LEFT JOIN LATERAL (
  SELECT related_quote_business_id.business_id
    FROM quotes related_quote_business_quote
    LEFT JOIN business_record_ids related_quote_business_id
      ON related_quote_business_id.module = 'quotation'
     AND related_quote_business_id.record_id = related_quote_business_quote.id
   WHERE related_quote_business_quote.deleted_at IS NULL
     AND related_quote_business_quote.feishu_record_id = COALESCE(pq.payload #>> '{fields,关联报价ID,0,text}', pq.payload #>> '{fields,关联报价ID,0}', pq.payload #>> '{fields,关联报价ID}')
   LIMIT 1
) related_quote_business ON true`

export const laborSelect = `l.id, labor_business.business_id AS business_id, pq.id AS production_quote_id, pq.feishu_record_id, l.legacy_labor_id,
              CASE WHEN ${testRecordSql('pq')} THEN 'test' ELSE 'regular' END AS record_scope,
              pq.source_base_token, pq.source_table_id,
              pq.payload #>> '{source,origin}' AS production_source_origin,
              COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id,
              related_quote_business.business_id AS related_quote_business_id, pq.payload -> 'fields' AS fields, pq.payload #>> '{source,workflow_entry}' AS production_workflow_entry,
              NULLIF(pq.supplier_name, '') AS supplier_name, pq.labor_type, pq.labor_status, pq.contract_status,
              pq.effective_quoter_union_id AS quoter_union_id, quoter.name AS quoter_name,
              pq.purchaser_union_id, purchaser.name AS purchaser_name, l.final_amount,
              l.final_price, l.final_plate_fee, l.sample_fee, l.urgent_at::text AS urgent_at,
              COALESCE(l.sync_status, pq.sync_status) AS sync_status, l.updated_at::text, l.created_at::text`

export const contractSelect = `c.id, contract_business.business_id AS business_id, pq.id AS production_quote_id, pq.feishu_record_id, l.legacy_labor_id,
              pq.source_base_token, pq.source_table_id,
              COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id,
              related_quote_business.business_id AS related_quote_business_id, pq.payload -> 'fields' AS fields,
              pq.payload #>> '{source,origin}' AS production_source_origin,
              production_order.production_order_payload,
              production_order.production_order_workflow_status,
              production_order.production_order_void_status,
              production_order.production_order_close_status,
              production_order.production_order_quote_record_id,
              (CASE WHEN production_order.production_order_payload->>'skipLaborConfirmation' = 'true' THEN true WHEN production_order.production_order_payload->>'skipLaborConfirmation' = 'false' THEN false ELSE COALESCE(production_order.production_order_payload->>'laborFlow' IN ('直接合同下单', '否'), false) END) AS skip_labor_confirmation,
              NULLIF(pq.supplier_name, '') AS supplier_name, ${effectiveLaborTypeSql} AS labor_type, pq.labor_status, ${contractListStatusSql} AS contract_status,
              (${contractVoidedAtSql})::text AS voided_at,
              pq.effective_quoter_union_id AS quoter_union_id, quoter.name AS quoter_name,
              pq.purchaser_union_id, purchaser.name AS purchaser_name,
              COALESCE(l.final_amount, c.final_amount) AS final_amount,
              l.final_price, l.final_plate_fee, l.sample_fee,
              COALESCE(c.sync_status, pq.sync_status) AS sync_status, c.updated_at::text, c.created_at::text,
              l.id AS labor_id, c.supplier_code`

export const contractProductionOrderJoin = `LEFT JOIN LATERAL (
             SELECT po.id AS production_order_id, po.quote_id AS production_order_quote_id, po.payload AS production_order_payload,
                    ${productionFinalFromCadSql('po')} AS final_confirmation_from_cad,
                    po.workflow_status AS production_order_workflow_status,
                    po.void_status AS production_order_void_status,
                    po.close_status AS production_order_close_status,
                    po.void_confirmed_at AS production_order_void_confirmed_at,
                    po.remake_result AS production_order_remake_result,
                    source_quote.feishu_record_id AS production_order_quote_record_id
               FROM production_orders po
               LEFT JOIN quotes source_quote ON source_quote.id = po.quote_id AND source_quote.deleted_at IS NULL
              WHERE po.id = COALESCE(
                (SELECT direct.id FROM production_orders direct
                  WHERE direct.id = pq.production_order_id AND direct.deleted_at IS NULL),
                (SELECT fallback.id FROM production_orders fallback
                  WHERE fallback.feishu_record_id = pq.production_record_id AND fallback.deleted_at IS NULL
                  ORDER BY fallback.updated_at DESC, fallback.id DESC
                  LIMIT 1)
              )
           ) production_order ON true`

export async function getWorkspaceRoles(pool: Pool, session: PermissionSession) {
  const roles = await getPolicyRoles(pool, session, ['labor'], 'workspace.access', workspaceRoleCodes)
  return new Set([...roles].filter((role): role is WorkspaceRole => workspaceRoleCodes.includes(role as WorkspaceRole)))
}

export async function getContractWorkspaceRoles(pool: Pool, session: PermissionSession) {
  const roles = await getPolicyRoles(pool, session, ['contract'], 'workspace.access', ['super_admin', 'purchaser', 'order_follower', 'workspace_reader', 'workspace_editor'])
  return new Set([...roles].filter((role): role is WorkspaceRole => workspaceRoleCodes.includes(role as WorkspaceRole)))
}

export function hasLaborWorkspaceAccess(roles: Set<string>) {
  return ['super_admin', 'boss', 'quoter', 'design_dev', 'labor_fee_reader', 'workspace_reader', 'workspace_editor'].some((role) => roles.has(role))
}

export function hasContractWorkspaceAccess(roles: Set<string>) {
  return roles.has('super_admin') || roles.has('purchaser') || roles.has('order_follower') || hasFullWorkspaceRead(roles)
}

export function hasFullWorkspaceRead(roles: Set<string>) {
  return roles.has('workspace_reader') || roles.has('workspace_editor')
}

// Use only at job write/workflow entrances; read policies keep the complete set.
export function laborJobRoles(roles: Set<WorkspaceRole>) {
  return new Set([...roles].filter(role => !['workspace_reader', 'workspace_editor', 'labor_fee_reader'].includes(role)))
}

export function laborCanWriteComments(roles: Set<string>) {
  return roles.has('super_admin') || hasLaborQuoterRole(roles) || roles.has('boss')
}

export function laborCanReaderExport(roles: Set<string>) {
  return roles.has('super_admin') || roles.has('labor_fee_reader') || hasFullWorkspaceRead(roles)
}

export function applyLaborVisibility(conditions: string[], values: Array<string | number | string[]>, roles: Set<WorkspaceRole>, unionId: string) {
  conditions.push(testRecordAccessibleSql('pq', unionId))
  if (roles.has('labor_fee_reader') || roles.has('super_admin') || hasFullWorkspaceRead(roles)) return
  if (hasLaborQuoterRole(roles) && !roles.has('boss')) {
    values.push(unionId)
    conditions.push(`pq.effective_quoter_union_id = $${values.length}`)
  }
  if (roles.has('boss') && !hasLaborQuoterRole(roles)) conditions.push(`pq.labor_status <> '报价处理'`)
}

export async function loadVisibleLaborRow(pool: Pool, recordId: string, roles: Set<WorkspaceRole>, unionId: string, bitableSource?: string[] | null) {
  const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL', `(pq.feishu_record_id = $1 OR l.id::text = $1 OR pq.id::text = $1 OR ${businessRecordIdSql('labor', 'l.id')} = $1)`]
  const values: Array<string | number | string[]> = [recordId]
  applyLaborVisibility(conditions, values, roles, unionId)
  const canUpdateBitableLabor = bitableSource
    ? (() => {
      values.push(bitableSource[0]!, bitableSource[1]!, unionId)
      const start = values.length - 2
      return `${bitableLaborUpdateContractSql(`$${start}`, `$${start + 1}`, `$${start + 2}`)} IS NOT NULL`
    })()
    : 'false'
  const result = await pool.query<LaborQueryRow>(
    `SELECT ${laborSelect},
              ${canUpdateBitableLabor} AS can_update_bitable_labor,
              pq.payload #>> '{source,origin}' AS production_source_origin,
              production_order.production_order_payload AS production_business_note_payload,
              CASE WHEN production_order.final_confirmation_from_cad THEN
                CASE WHEN production_order.production_order_payload ? 'cadImages'
                     THEN production_order.production_order_payload -> 'cadImages'
                     ELSE production_order.production_order_payload #> '{fields,CAD图}' END
                ELSE production_order.production_order_payload -> 'finalConfirmationImages'
              END AS production_final_confirmation_images,
              (SELECT po.payload FROM production_orders po
                WHERE po.id = pq.production_order_id AND po.deleted_at IS NULL
                  AND pq.payload #>> '{source,origin}' = 'local_production_order'
                  AND l.legacy_labor_id IS NULL) AS production_order_payload
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
       LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
       ${laborBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
       ${contractProductionOrderJoin}
      WHERE ${conditions.join(' AND ')}
      LIMIT 1`,
    values,
  )
  return result.rows[0] ?? null
}

export async function loadVisibleLaborRows(pool: Pool, recordIds: string[], roles: Set<WorkspaceRole>, unionId: string, scope?: unknown) {
  const ids = [...new Set(recordIds.map((id) => id.trim()).filter((id) => id && id.length <= MAX_RECORD_ID_LENGTH))]
  if (!ids.length) return []
  const conditions = [
    'pq.deleted_at IS NULL',
    'l.deleted_at IS NULL',
    "pq.labor_status = '审核通过'",
    testRecordListSql('pq', scope),
    `(l.id::text = ANY($1::text[]) OR pq.id::text = ANY($1::text[]) OR pq.feishu_record_id = ANY($1::text[]) OR ${businessRecordIdSql('labor', 'l.id')} = ANY($1::text[]))`,
  ]
  const values: Array<string | number | string[]> = [ids]
  applyLaborVisibility(conditions, values, roles, unionId)
  const result = await pool.query<LaborQueryRow>(
    `SELECT ${laborSelect}
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
       LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
       ${laborBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
      WHERE ${conditions.join(' AND ')}`,
    values,
  )
  return result.rows
}

export function resolveLaborRowsByRequestIds(rows: LaborQueryRow[], recordIds: string[]) {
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
