import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { contractExportDenial } from '../../shared/contract-export-access.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { isProductionImageAttachment } from '../../shared/production-media.js'
import {
  productionActionAllowed,
  productionIsComplete,
  productionIsVoid,
  productionWorkspaceVisibleSql,
} from '../../shared/production-order-workflow.js'
import { productionSupplierDetailsMissing } from '../../shared/production-supplier-details.js'
import { displayQuoteStatus } from '../../shared/workspace-status-labels.js'
import { businessRecordIdSql } from './business-record-ids.js'
import {
  applyContractVisibility,
  contractCanExport,
  contractJobRoles,
  hasContractWorkspaceAccess,
  loadVisibleContractRows,
} from './contract-access.js'
import { issueImageReviewInput } from './contract-issue-images.js'
import { getSessionUser } from './feishu-auth.js'
import {
  contractBusinessIdJoinSql,
  getContractWorkspaceRoles,
  type LaborQueryRow,
  type WorkspaceRole,
} from './labor-workspace-access.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import { hasPolicyAction } from './permission-policies.js'
import { listAssignableDefaultQuoters } from './personnel-role.js'
import { productionDesignSyncActive } from './production-design-sync.js'
import { productionFinalCadActive, productionFinalFromCadSql } from './production-final-cad.js'
import {
  applyProductionVisibility,
  canActOnProductionOrder,
  getProductionWorkspaceRoles,
  hasProductionWorkspaceAccess,
  productionAssignmentSubmitted,
} from './production-order-access.js'
import { listProductionImages, productionListSku, productionListStatus } from './production-order-fields.js'
import { productionContractPreviouslyIssuedSql } from './production-order-list-query.js'
import { productionDesignSalespersonSql } from './production-order-resubmit.js'
import { assertSkipLaborConfirmationAllowed, SKIP_LABOR_CONFIRMATION_KEY } from './production-order-skip-labor.js'
import {
  getProductionFieldActionKeys,
  getProductionSameOwnerPolicy,
  productionRecordAccess,
} from './production-same-owner-access.js'
import { listSupplierRoster } from './purchaser-users.js'
import { getQuoteScope, quoteBelongsToSalesScope, quoteBelongsToScope, quoteCanWrite, quoteWorkflowScope } from './quote-access.js'
import { parseQuotePayload } from './quote-payload.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb } from './quote-store.js'
import { readQuoteUrgentQuota } from './quote-urgent.js'
import { loadCollaborationContractData } from './supplier-collaboration-outbox.js'
import { listCollaborationImageApprovals } from './supplier-collaboration-versioned-images.js'
import { canAccessTestRecord, testRecordAccessibleSql } from './test-record-scope.js'

export const BATCH_PREFLIGHT_ACTIONS = [
  'contract.export',
  'contract.update_labor',
  'contract.return',
  'production.confirm_supplier',
  'quote.submit',
  'quote.urgent_submit',
  'quote.create_production',
] as const

export type BatchPreflightAction = (typeof BATCH_PREFLIGHT_ACTIONS)[number]

export type BatchPreflightEligibleItem = {
  id: string
  businessNo: string
  sku: string
}

export type BatchPreflightIneligibleItem = {
  id: string
  businessNo: string
  sku: string
  reason: string
  ownerName?: string | null
  detailUrl?: string
}

export type BatchPreflightResponse = {
  action: BatchPreflightAction
  total: number
  eligible: BatchPreflightEligibleItem[]
  ineligible: BatchPreflightIneligibleItem[]
}

const batchPreflightBodySchema = z.object({
  action: z.enum(BATCH_PREFLIGHT_ACTIONS),
  ids: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
}).strict()

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function contractExportDenialReason(code: string): string {
  switch (code) {
    case 'contract_approval_withdrawn':
      return '合同处于待提交变更状态，需重新审核通过后才能下发'
    case 'contract_not_approved':
      return '关联工费尚未审核通过，不能下发供应商'
    case 'contract_issue_status_forbidden':
      return '当前合同已下发或状态不支持重复下发（仅待下发、变更待下发可下发）'
    default:
      return '当前合同状态不支持下发供应商'
  }
}

async function loadUserNamesByUnionId(pool: Pool, unionIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(unionIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))]
  if (!unique.length) return new Map()
  const result = await pool.query<{ feishu_union_id: string; name: string | null }>(
    'SELECT feishu_union_id, name FROM users WHERE feishu_union_id = ANY($1::text[])',
    [unique],
  )
  const map = new Map<string, string>()
  for (const row of result.rows) {
    if (row.name?.trim()) map.set(row.feishu_union_id, row.name.trim())
  }
  return map
}

function matchContractRow(rows: LaborQueryRow[], reqId: string): LaborQueryRow | undefined {
  return rows.find(
    (item) =>
      item.id === reqId
      || item.production_quote_id === reqId
      || item.feishu_record_id === reqId
      || item.business_id === reqId,
  )
}

async function preflightContractExport(
  pool: Pool,
  config: AppConfig,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  uniqueIds: string[],
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const roles = await getContractWorkspaceRoles(pool, session)
  if (!contractCanExport(roles) || !await hasPolicyAction(pool, session, 'contract', 'contract.export')) {
    return { status: 403, body: { error: 'contract_export_forbidden' } }
  }
  const scopeRoles = contractJobRoles(roles) as Set<WorkspaceRole>
  const visible = await loadVisibleContractRows(pool, uniqueIds, scopeRoles, session.unionId)
  const roster = await listSupplierRoster(pool)
  const knownSuppliers = new Set(roster.map((item) => item.name.trim()).filter(Boolean))
  const ownerNames = await loadUserNamesByUnionId(pool, visible.map((row) => row.purchaser_union_id))
  const versionedImages = config.SUPPLIER_COLLABORATION_SNAPSHOT_V2 === 'true'

  const eligible: BatchPreflightEligibleItem[] = []
  const ineligible: BatchPreflightIneligibleItem[] = []

  for (const reqId of uniqueIds) {
    const row = matchContractRow(visible, reqId)
    if (!row) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '合同不存在或当前账号无下发权限',
      })
      continue
    }
    const fields = payloadFields(row.fields)
    const businessNo = row.business_id?.trim() || row.feishu_record_id?.trim() || row.id
    const sku = payloadFieldText(fields.SKU) ?? ''
    const detailUrl = `/supplier-contracts/${encodeURIComponent(businessNo)}`
    const ownerName = row.purchaser_union_id ? ownerNames.get(row.purchaser_union_id) ?? null : null

    const denial = contractExportDenial(row.labor_status, row.contract_status, 'issue')
    if (denial) {
      ineligible.push({ id: reqId, businessNo, sku, reason: contractExportDenialReason(denial), ownerName, detailUrl })
      continue
    }
    const supplierName = String(payloadFieldText(fields.修改供应商) || row.supplier_name || '').trim()
    if (!supplierName) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '未填写供应商，无法下发', ownerName, detailUrl })
      continue
    }
    if (!knownSuppliers.has(supplierName)) {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: `供应商「${supplierName}」不在当前供应商花名册中`,
        ownerName,
        detailUrl,
      })
      continue
    }
    if (versionedImages) {
      const loaded = await loadCollaborationContractData(pool, row.id, true)
      if (loaded) {
        const candidates = await listCollaborationImageApprovals(pool, config, issueImageReviewInput(loaded))
        const imageCandidates = candidates.filter((item) => item.category === '产品' || item.category === '最终确认')
        const unavailable = imageCandidates.filter((item) => !item.sourceDigest).length
        if (unavailable > 0) {
          ineligible.push({
            id: reqId,
            businessNo,
            sku,
            reason: `存在 ${unavailable} 张产品图或最终确认图片原件不可读，请先处理原图`,
            ownerName,
            detailUrl,
          })
          continue
        }
      }
    }
    eligible.push({ id: reqId, businessNo, sku })
  }

  return {
    status: 200,
    body: { action: 'contract.export', total: uniqueIds.length, eligible, ineligible },
  }
}

type UpdateLaborPreflightRow = {
  contract_id: string
  business_id: string | null
  contract_status: string | null
  quote_contract_status: string | null
  production_quote_id: string
  quote_feishu_record_id: string | null
  labor_status: string | null
  labor_id: string | null
  purchaser_union_id: string | null
  purchaser_name: string | null
  quote_payload: unknown
  production_order_workflow_status: string | null
  production_order_void_status: string | null
  production_order_close_status: string | null
  skip_labor_confirmation: boolean | null
}

async function preflightContractUpdateLabor(
  pool: Pool,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  uniqueIds: string[],
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const roles = await getContractWorkspaceRoles(pool, session)
  if (!hasContractWorkspaceAccess(roles)
    || (!roles.has('purchaser') && !roles.has('super_admin'))
    || !await hasPolicyAction(pool, session, 'contract', 'contract.update_labor')) {
    return { status: 403, body: { error: 'contract_update_labor_forbidden' } }
  }
  const scopeRoles = contractJobRoles(roles) as Set<WorkspaceRole>
  const conditions = [
    'c.deleted_at IS NULL',
    'pq.deleted_at IS NULL',
    `(
      c.id::text = ANY($1::text[])
      OR pq.id::text = ANY($1::text[])
      OR pq.feishu_record_id = ANY($1::text[])
      OR ${businessRecordIdSql('contract', 'c.id')} = ANY($1::text[])
    )`,
  ]
  const values: Array<string | number | string[]> = [uniqueIds]
  applyContractVisibility(conditions, values, scopeRoles, session.unionId)
  const result = await pool.query<UpdateLaborPreflightRow>(
    `SELECT c.id AS contract_id, contract_business.business_id AS business_id,
            c.status AS contract_status,
            pq.contract_status AS quote_contract_status,
            pq.id AS production_quote_id,
            pq.feishu_record_id AS quote_feishu_record_id,
            pq.labor_status,
            pq.purchaser_union_id,
            buyer.name AS purchaser_name,
            pq.payload AS quote_payload,
            l.id AS labor_id,
            po.workflow_status AS production_order_workflow_status,
            po.void_status AS production_order_void_status,
            po.close_status AS production_order_close_status,
            COALESCE((po.payload->>'skipLaborConfirmation')::boolean, false) AS skip_labor_confirmation
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
       LEFT JOIN users buyer ON buyer.feishu_union_id = pq.purchaser_union_id
       LEFT JOIN LATERAL (
         SELECT id FROM labor_fee_confirmations
          WHERE production_quote_id = pq.id AND deleted_at IS NULL
          ORDER BY id LIMIT 1
       ) l ON true
       LEFT JOIN LATERAL (
         SELECT payload, workflow_status, void_status, close_status
           FROM production_orders
          WHERE deleted_at IS NULL
            AND (id = pq.production_order_id OR (pq.production_record_id IS NOT NULL AND feishu_record_id = pq.production_record_id))
          ORDER BY CASE WHEN id = pq.production_order_id THEN 0 ELSE 1 END, updated_at DESC, id DESC
          LIMIT 1
       ) po ON true
       ${contractBusinessIdJoinSql}
      WHERE ${conditions.join(' AND ')}`,
    values,
  )

  const eligible: BatchPreflightEligibleItem[] = []
  const ineligible: BatchPreflightIneligibleItem[] = []

  for (const reqId of uniqueIds) {
    const row = result.rows.find(
      (item) =>
        item.contract_id === reqId
        || item.business_id === reqId
        || item.production_quote_id === reqId
        || item.quote_feishu_record_id === reqId,
    )
    if (!row) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '合同不存在或不在当前采购员权限范围内',
      })
      continue
    }
    const businessNo = row.business_id?.trim() || row.quote_feishu_record_id?.trim() || row.contract_id
    const sku = payloadFieldText(payloadFields(row.quote_payload).SKU) ?? ''
    const detailUrl = `/supplier-contracts/${encodeURIComponent(businessNo)}`
    const ownerName = row.purchaser_name?.trim() || null

    if (!row.labor_id || row.skip_labor_confirmation === true) {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '跳过工费审核或未关联工费记录的合同不能发起更新工费',
        ownerName,
        detailUrl,
      })
      continue
    }
    const workflow = textValue(row.production_order_workflow_status) || ''
    const voidStatus = textValue(row.production_order_void_status) || ''
    const contractStatus = textValue(row.quote_contract_status) || textValue(row.contract_status) || '未下发'
    if (contractStatus === '已作废' || voidStatus === '作废' || ['已作废', '已结单', '待确认作废'].includes(workflow)) {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '合同或关联生产单已作废/已结单，不能发起更新工费',
        ownerName,
        detailUrl,
      })
      continue
    }
    if (textValue(row.production_order_close_status) === '待审核') {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '关联生产单结单申请待审核中，暂不能发起更新工费',
        ownerName,
        detailUrl,
      })
      continue
    }
    if (contractStatus === '已撤回' || row.labor_status !== '审核通过') {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '仅工费审核通过且未处于待提交变更的合同支持更新工费',
        ownerName,
        detailUrl,
      })
      continue
    }
    eligible.push({ id: reqId, businessNo, sku })
  }

  return {
    status: 200,
    body: { action: 'contract.update_labor', total: uniqueIds.length, eligible, ineligible },
  }
}

type ReturnPreflightRow = {
  contract_id: string
  business_id: string | null
  contract_status: string | null
  quote_contract_status: string | null
  production_quote_id: string
  quote_feishu_record_id: string | null
  quote_payload: unknown
  production_order_id: string | null
  production_order_payload: unknown
  production_order_workflow_status: string | null
  production_order_void_status: string | null
  production_order_close_status: string | null
  production_order_handler_union_id: string | null
  follower_name: string | null
}

async function preflightContractReturn(
  pool: Pool,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  uniqueIds: string[],
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const roles = await getContractWorkspaceRoles(pool, session)
  if (!hasContractWorkspaceAccess(roles)
    || (!roles.has('order_follower') && !roles.has('super_admin'))
    || !await hasPolicyAction(pool, session, 'contract', 'contract.return_modification')) {
    return { status: 403, body: { error: 'contract_return_forbidden' } }
  }
  const allowAnyOwner = roles.has('super_admin')
  const result = await pool.query<ReturnPreflightRow>(
    `SELECT c.id AS contract_id, contract_business.business_id AS business_id,
            c.status AS contract_status,
            pq.contract_status AS quote_contract_status,
            pq.id AS production_quote_id,
            pq.feishu_record_id AS quote_feishu_record_id,
            pq.payload AS quote_payload,
            po.id AS production_order_id,
            po.payload AS production_order_payload,
            po.workflow_status AS production_order_workflow_status,
            po.void_status AS production_order_void_status,
            po.close_status AS production_order_close_status,
            po.handler_union_id AS production_order_handler_union_id,
            follower.name AS follower_name
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
       LEFT JOIN LATERAL (
         SELECT id, payload, workflow_status, void_status, close_status, handler_union_id
           FROM production_orders
          WHERE deleted_at IS NULL
            AND (id = pq.production_order_id OR (pq.production_record_id IS NOT NULL AND feishu_record_id = pq.production_record_id))
          ORDER BY CASE WHEN id = pq.production_order_id THEN 0 ELSE 1 END, updated_at DESC, id DESC
          LIMIT 1
       ) po ON true
       LEFT JOIN users follower ON follower.feishu_union_id = COALESCE(po.handler_union_id, NULLIF(BTRIM(po.payload->>'handlerId'), ''))
       ${contractBusinessIdJoinSql}
      WHERE c.deleted_at IS NULL AND pq.deleted_at IS NULL
        AND ${testRecordAccessibleSql('pq', session.unionId)}
        AND (
          c.id::text = ANY($1::text[])
          OR pq.id::text = ANY($1::text[])
          OR pq.feishu_record_id = ANY($1::text[])
          OR ${businessRecordIdSql('contract', 'c.id')} = ANY($1::text[])
        )`,
    [uniqueIds],
  )

  const eligible: BatchPreflightEligibleItem[] = []
  const ineligible: BatchPreflightIneligibleItem[] = []

  for (const reqId of uniqueIds) {
    const row = result.rows.find(
      (item) =>
        item.contract_id === reqId
        || item.business_id === reqId
        || item.production_quote_id === reqId
        || item.quote_feishu_record_id === reqId,
    )
    if (!row) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '合同不存在或当前账号无权限查看',
      })
      continue
    }
    const orderPayload = recordValue(row.production_order_payload)
    const owner = textValue(row.production_order_handler_union_id) || textValue(orderPayload.handlerId)
    if (!allowAnyOwner && owner !== session.unionId) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '合同不属于当前跟单员名下，无法退回修改',
      })
      continue
    }
    const businessNo = row.business_id?.trim() || row.quote_feishu_record_id?.trim() || row.contract_id
    const sku = payloadFieldText(payloadFields(row.quote_payload).SKU) ?? ''
    const detailUrl = `/supplier-contracts/${encodeURIComponent(businessNo)}`
    const ownerName = row.follower_name?.trim() || null

    if (!row.production_order_id) {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '未关联有效生产单，无法退回修改',
        ownerName,
        detailUrl,
      })
      continue
    }
    const workflow = textValue(row.production_order_workflow_status) || ''
    const voidStatus = textValue(row.production_order_void_status) || ''
    const contractStatus = textValue(row.quote_contract_status) || textValue(row.contract_status) || '未下发'
    if (contractStatus === '已作废' || voidStatus === '作废' || ['已作废', '已结单', '待确认作废'].includes(workflow)) {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '合同或关联生产单已作废/已结单，不能退回修改',
        ownerName,
        detailUrl,
      })
      continue
    }
    if (textValue(row.production_order_close_status) === '待审核') {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '关联生产单结单申请待审核中，暂不能退回修改',
        ownerName,
        detailUrl,
      })
      continue
    }
    eligible.push({ id: reqId, businessNo, sku })
  }

  return {
    status: 200,
    body: { action: 'contract.return', total: uniqueIds.length, eligible, ineligible },
  }
}

type ProductionPreflightRow = {
  id: string
  business_id: string | null
  feishu_record_id: string | null
  sku: string | null
  quote_sku: string | null
  create_method: string
  order_type: string | null
  void_status: string | null
  cad_result: string | null
  sample_result: string | null
  remake_result: string | null
  shipped: string | null
  workflow_status: string | null
  close_status: string | null
  handler_union_id: string | null
  handler_name: string | null
  salesperson_union_id: string | null
  salesperson_name: string | null
  payload: unknown
  material: string | null
  final_confirmation_from_cad: boolean | null
  design_salesperson: boolean | null
  contract_exported_at: string | null
  contract_previously_issued: boolean | null
}

function followerFieldText(payload: Record<string, unknown>, key: 'followerSku' | 'followerRequirements', legacyKey: string): string {
  if (payload.designSourceSync === true && Object.hasOwn(payload, key)) return textValue(payload[key]) ?? ''
  const direct = textValue(payload[key])
  if (direct) return direct
  const fields = recordValue(payload.fields)
  return textValue(fields[legacyKey]) ?? ''
}

async function preflightProductionConfirmSupplier(
  pool: Pool,
  config: AppConfig,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  uniqueIds: string[],
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles) || !canActOnProductionOrder(roles)) {
    return { status: 403, body: { error: 'production_order_action_forbidden' } }
  }
  const currentKeys = await getProductionFieldActionKeys(pool, session, 'confirm_supplier')
  const sameOwnerPolicy = await getProductionSameOwnerPolicy(pool, session, roles, currentKeys)
  if (!currentKeys.has('production.confirm_supplier') && !sameOwnerPolicy?.actionKeys.has('production.confirm_supplier')) {
    return { status: 403, body: { error: 'production_order_action_forbidden' } }
  }

  const conditions = [
    'po.deleted_at IS NULL',
    "po.create_method <> 'excel'",
    `(po.id::text = ANY($1::text[]) OR po.feishu_record_id = ANY($1::text[]) OR ${businessRecordIdSql('production', 'po.id')} = ANY($1::text[]))`,
    productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY),
  ]
  const values: Array<string | number | string[]> = [uniqueIds]
  applyProductionVisibility(conditions, values, roles, session.unionId)

  const result = await pool.query<ProductionPreflightRow>(
    `SELECT po.id, ${businessRecordIdSql('production', 'po.id')} AS business_id, po.feishu_record_id,
            po.sku, q.payload #>> '{fields,SKU}' AS quote_sku,
            po.create_method, po.order_type, po.void_status, po.cad_result,
            po.sample_result, po.remake_result, po.shipped, po.workflow_status, po.close_status,
            po.handler_union_id, follower.name AS handler_name,
            po.salesperson_union_id, sales.name AS salesperson_name,
            po.payload,
            ${productionFinalFromCadSql()} AS final_confirmation_from_cad,
            ${productionDesignSalespersonSql()} AS design_salesperson,
            COALESCE(NULLIF(BTRIM(po.payload->>'material'), ''), NULLIF(BTRIM(po.payload #>> '{fields,材质}'), ''), NULLIF(BTRIM(q.payload #>> '{fields,材质}'), '')) AS material,
            (
              SELECT MAX(c.payload #>> '{fields,合同导出时间}')
                FROM production_quotes pq
                JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
               WHERE (pq.production_record_id = po.feishu_record_id OR pq.production_order_id = po.id)
                 AND pq.deleted_at IS NULL AND pq.contract_status IN ('已下发', '已变更')
            ) AS contract_exported_at,
            ${productionContractPreviouslyIssuedSql()} AS contract_previously_issued
       FROM production_orders po
       LEFT JOIN quotes q ON q.id = po.quote_id
       LEFT JOIN users follower ON follower.feishu_union_id = COALESCE(po.handler_union_id, NULLIF(BTRIM(po.payload->>'handlerId'), ''))
       LEFT JOIN users sales ON sales.feishu_union_id = po.salesperson_union_id
      WHERE ${conditions.join(' AND ')}`,
    values,
  )

  const roster = await listSupplierRoster(pool)
  const rosterByName = new Map(roster.map((item) => [item.name.trim(), item]))
  const quoterResult = await pool.query<{ feishu_union_id: string }>(
    `SELECT DISTINCT u.feishu_union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id
      WHERE u.is_active = true AND u.feishu_union_id NOT LIKE 'ou_%'
        AND (r.code = 'quoter' OR (u.feishu_union_id = $1 AND r.code = 'super_admin'))`,
    [session.unionId],
  )
  const validQuoters = new Set(quoterResult.rows.map((r) => r.feishu_union_id))

  const eligible: BatchPreflightEligibleItem[] = []
  const ineligible: BatchPreflightIneligibleItem[] = []

  for (const reqId of uniqueIds) {
    const row = result.rows.find(
      (item) => item.id === reqId || item.business_id === reqId || item.feishu_record_id === reqId,
    )
    if (!row || !canAccessTestRecord(row, session.unionId)) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '生产单不存在或当前账号无权限查看',
      })
      continue
    }
    const payload = recordValue(row.payload)
    const handlerId = row.handler_union_id || textValue(payload.handlerId)
    const access = productionRecordAccess(roles, currentKeys, session.unionId, row.salesperson_union_id, handlerId, sameOwnerPolicy)
    const businessNo = row.business_id?.trim() || row.feishu_record_id?.trim() || row.id
    const sku = productionListSku({
      sku: row.sku,
      payloadSku: textValue(payload.sku),
      quoteSku: row.quote_sku,
      followerSku: textValue(payload.followerSku),
    }) || ''
    const detailUrl = `/production-orders/${encodeURIComponent(businessNo)}`
    const ownerName = row.handler_name?.trim() || row.salesperson_name?.trim() || null

    if (!access.actionKeys.has('production.confirm_supplier')) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '当前账号无权执行确认供应商', ownerName, detailUrl })
      continue
    }
    if (!access.roles.has('super_admin')) {
      const isAssignedFollower = hasProductionFollowerRole(access.roles)
        && handlerId === session.unionId
        && productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, handlerId)
      if (!isAssignedFollower) {
        ineligible.push({ id: reqId, businessNo, sku, reason: '仅本单已指派跟单员可执行确认供应商', ownerName, detailUrl })
        continue
      }
    }

    const state = {
      designSalesperson: row.design_salesperson === true,
      createMethod: row.create_method,
      orderType: row.order_type,
      voidStatus: row.void_status,
      cadResult: row.cad_result,
      sampleResult: row.sample_result,
      remakeResult: row.remake_result,
      shipped: row.shipped,
      contractExportedAt: row.contract_exported_at,
      contractPreviouslyIssued: row.contract_previously_issued === true,
      isLocalProduction: row.feishu_record_id == null,
      handlerUnionId: handlerId,
      salespersonUnionId: row.salesperson_union_id,
      orderQuantity: null,
      workflowStatus: row.workflow_status,
      closeStatus: row.close_status,
      hasFollowerSku: Boolean(followerFieldText(payload, 'followerSku', 'SKU(跟单提供)')),
      needsCadConfirmation: productionNeedsCadConfirmation(payload),
      needsProductImages: payload.needsProductImages !== false,
    }
    if (!productionActionAllowed(state, 'confirm_supplier')) {
      const statusLabel = productionListStatus({
        createMethod: row.create_method,
        workflowStatus: row.workflow_status,
        closeStatus: row.close_status,
        salespersonUnionId: row.salesperson_union_id,
        handlerUnionId: handlerId,
        remakeResult: row.remake_result,
        voided: productionIsVoid(state),
        complete: productionIsComplete(state),
        cadResult: row.cad_result,
        orderType: row.order_type,
        sampleResult: row.sample_result,
        needsCadConfirmation: state.needsCadConfirmation,
      })
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: `当前流程状态为「${statusLabel}」，不在确认供应商环节`,
        ownerName,
        detailUrl,
      })
      continue
    }

    const designSync = productionDesignSyncActive(payload, row.salesperson_union_id, handlerId)
    const effectivePayload = designSync
      ? {
          ...payload,
          followerSku: textValue(payload.sku) || row.sku || '',
          followerRequirements: textValue(payload.productionRequirements) || '',
        }
      : payload

    if (productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, handlerId)
      && productionSupplierDetailsMissing(row.order_type, effectivePayload)) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '缺少下单数量或必要下单明细，请先补充', ownerName, detailUrl })
      continue
    }
    if (!followerFieldText(effectivePayload, 'followerSku', 'SKU(跟单提供)')) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '缺少跟单 SKU，请先补充', ownerName, detailUrl })
      continue
    }
    if (!followerFieldText(effectivePayload, 'followerRequirements', '生产要求（跟单填写）')) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '缺少生产要求（跟单填写），请先补充', ownerName, detailUrl })
      continue
    }
    const finalFromCad = productionFinalCadActive(
      {
        final_confirmation_from_cad: row.final_confirmation_from_cad === true,
        salesperson_union_id: row.salesperson_union_id,
        handler_union_id: row.handler_union_id,
      },
      effectivePayload,
    )
    const finalImagesSource = finalFromCad ? effectivePayload.cadImages : effectivePayload.finalConfirmationImages
    if (!listProductionImages(row.id, finalImagesSource, finalFromCad ? 'CAD图' : '最终确认图片').some(isProductionImageAttachment)) {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: finalFromCad ? '缺少 CAD 图（最终确认图片），请先上传' : '缺少最终确认图片，请先上传',
        ownerName,
        detailUrl,
      })
      continue
    }
    const supplier = textValue(effectivePayload.supplier) ?? ''
    const rosterEntry = supplier ? rosterByName.get(supplier) : undefined
    if (!supplier || !rosterEntry) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '尚未选择有效供应商，请先填写供应商', ownerName, detailUrl })
      continue
    }
    if (!rosterEntry.purchaserUnionId) {
      ineligible.push({ id: reqId, businessNo, sku, reason: `供应商「${supplier}」未配置采购员`, ownerName, detailUrl })
      continue
    }
    const quoterUnionId = textValue(effectivePayload.quoterUnionId) ?? ''
    if (!quoterUnionId || !validQuoters.has(quoterUnionId)) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '尚未选择有效报价员，请先指定报价员', ownerName, detailUrl })
      continue
    }
    if (typeof effectivePayload[SKIP_LABOR_CONFIRMATION_KEY] !== 'boolean') {
      ineligible.push({ id: reqId, businessNo, sku, reason: '尚未选择是否需要工费审核', ownerName, detailUrl })
      continue
    }
    if (effectivePayload[SKIP_LABOR_CONFIRMATION_KEY] === true) {
      try {
        assertSkipLaborConfirmationAllowed({
          material: row.material || textValue(effectivePayload.material),
          supplier: rosterEntry.name,
        })
      } catch {
        ineligible.push({
          id: reqId,
          businessNo,
          sku,
          reason: '当前材质或供应商不支持跳过工费审核',
          ownerName,
          detailUrl,
        })
        continue
      }
    }
    eligible.push({ id: reqId, businessNo, sku })
  }

  return {
    status: 200,
    body: { action: 'production.confirm_supplier', total: uniqueIds.length, eligible, ineligible },
  }
}

async function preflightQuoteSubmit(
  pool: Pool,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  uniqueIds: string[],
  urgent: boolean,
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const action: BatchPreflightAction = urgent ? 'quote.urgent_submit' : 'quote.submit'
  if (!await hasPolicyAction(pool, session, 'quotation', 'quote.submit_review')) {
    return { status: 403, body: { error: 'quote_action_forbidden' } }
  }
  const quoteScope = quoteWorkflowScope(await getQuoteScope(pool, session))
  const assignableQuoters = await listAssignableDefaultQuoters(pool)
  const quota = urgent ? await readQuoteUrgentQuota(pool, session.unionId) : null

  const eligible: BatchPreflightEligibleItem[] = []
  const ineligible: BatchPreflightIneligibleItem[] = []

  for (const reqId of uniqueIds) {
    const quote = await getQuoteByIdOrFeishu(pool, reqId)
    if (!quote || !canAccessTestRecord(quote, session.unionId) || !await quoteBelongsToScope(pool, quoteScope, quote)) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '报价单不存在或当前账号无权访问',
      })
      continue
    }
    const mapped = quoteRowFromDb(quote)
    const businessNo = mapped.businessId || mapped.feishuRecordId || mapped.localId
    const sku = mapped.sku || ''
    const detailUrl = `/quotes/${encodeURIComponent(mapped.feishuRecordId || mapped.localId)}`
    const ownerName = mapped.salesperson || null

    if (quote.status !== 'business_confirmation' && quote.status !== 'returned') {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: `当前状态为「${displayQuoteStatus(mapped.status)}」，仅业务审核中或退回提交状态可提交审核`,
        ownerName,
        detailUrl,
      })
      continue
    }
    if (!await quoteCanWrite(pool, quoteScope, quote)) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '当前账号对该报价单仅只读，无法提交审核', ownerName, detailUrl })
      continue
    }
    if (parseQuotePayload(quote.payload).fields.识别状态 === '识别中') {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: '产品识别仍在进行中，完成后才能提交审核',
        ownerName,
        detailUrl,
      })
      continue
    }
    if (!assignableQuoters.length) {
      ineligible.push({ id: reqId, businessNo, sku, reason: '当前暂无可用报价员可指派', ownerName, detailUrl })
      continue
    }
    if (quota) {
      if (quota.remaining <= 0) {
        ineligible.push({
          id: reqId,
          businessNo,
          sku,
          reason: `今日加急次数已用完（限 ${quota.limit} 次）`,
          ownerName,
          detailUrl,
        })
        continue
      }
      if (eligible.length >= quota.remaining) {
        ineligible.push({
          id: reqId,
          businessNo,
          sku,
          reason: `超出今日剩余加急额度（仅剩 ${quota.remaining} 次）`,
          ownerName,
          detailUrl,
        })
        continue
      }
    }
    eligible.push({ id: reqId, businessNo, sku })
  }

  return {
    status: 200,
    body: { action, total: uniqueIds.length, eligible, ineligible },
  }
}

async function preflightQuoteCreateProduction(
  pool: Pool,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  uniqueIds: string[],
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const scope = await getQuoteScope(pool, session)
  if (!scope.hasSalesRole && !scope.isSuperAdmin) {
    return { status: 403, body: { error: 'production_order_forbidden' } }
  }

  const eligible: BatchPreflightEligibleItem[] = []
  const ineligible: BatchPreflightIneligibleItem[] = []

  for (const reqId of uniqueIds) {
    const quote = await getQuoteByIdOrFeishu(pool, reqId)
    if (!quote || !canAccessTestRecord(quote, session.unionId) || (!scope.isSuperAdmin && !quoteBelongsToSalesScope(scope, quote))) {
      ineligible.push({
        id: reqId,
        businessNo: reqId,
        sku: '',
        reason: '报价单不存在或不属于当前业务员范围',
      })
      continue
    }
    const mapped = quoteRowFromDb(quote)
    const businessNo = mapped.businessId || mapped.feishuRecordId || mapped.localId
    const sku = mapped.sku || ''
    const detailUrl = `/quotes/${encodeURIComponent(mapped.feishuRecordId || mapped.localId)}`
    const ownerName = mapped.salesperson || null

    if (quote.status !== 'approved') {
      ineligible.push({
        id: reqId,
        businessNo,
        sku,
        reason: `当前状态为「${displayQuoteStatus(mapped.status)}」，仅报价审核通过的单据可创建生产单`,
        ownerName,
        detailUrl,
      })
      continue
    }
    eligible.push({ id: reqId, businessNo, sku })
  }

  return {
    status: 200,
    body: { action: 'quote.create_production', total: uniqueIds.length, eligible, ineligible },
  }
}

export async function runBatchPreflight(
  pool: Pool,
  config: AppConfig,
  session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  action: BatchPreflightAction,
  ids: string[],
): Promise<{ status: number; body: BatchPreflightResponse | { error: string } }> {
  const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  switch (action) {
    case 'contract.export':
      return preflightContractExport(pool, config, session, uniqueIds)
    case 'contract.update_labor':
      return preflightContractUpdateLabor(pool, session, uniqueIds)
    case 'contract.return':
      return preflightContractReturn(pool, session, uniqueIds)
    case 'production.confirm_supplier':
      return preflightProductionConfirmSupplier(pool, config, session, uniqueIds)
    case 'quote.submit':
      return preflightQuoteSubmit(pool, session, uniqueIds, false)
    case 'quote.urgent_submit':
      return preflightQuoteSubmit(pool, session, uniqueIds, true)
    case 'quote.create_production':
      return preflightQuoteCreateProduction(pool, session, uniqueIds)
  }
}

export async function registerBatchPreflightRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Body: unknown }>('/api/batch-preflight', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsed = batchPreflightBodySchema.safeParse(request.body ?? {})
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_batch_preflight_request' })
    }
    try {
      const result = await runBatchPreflight(pool, config, session, parsed.data.action, parsed.data.ids)
      return reply.code(result.status).send(result.body)
    } catch (error) {
      request.log.error({ err: error, action: parsed.data.action }, 'Batch preflight failed')
      return reply.code(500).send({ error: 'batch_preflight_failed', requestId: request.id })
    }
  })
}
