import type { PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { ChangeListItem } from './contract-change-list.js'
import { enqueueIssuedContractsForQuoteIfEnabled } from './supplier-collaboration-outbox.js'

type QueryClient = Pick<PoolClient, 'query'>

type LinkedChainRow = {
  quote_id: string
  feishu_record_id: string | null
  labor_id: string | null
  contract_id: string | null
  labor_status: string | null
  contract_status: string | null
  quoter_union_id: string | null
  supplier_name: string | null
  purchaser_union_id: string | null
}

export type ProductionContractSyncResult = {
  linkedQuoteId: string | null
  linkedContractId: string | null
  quoterUnionId: string | null
  beforePurchaserUnionId: string | null
  afterPurchaserUnionId: string | null
  beforeSupplierName: string | null
  afterSupplierName: string | null
  beforeContractStatus: string | null
  afterContractStatus: string | null
}

function payloadObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export async function syncProductionContractChangesToLinkedChain(
  client: QueryClient,
  config: Partial<AppConfig> | undefined,
  input: {
    orderId: string
    feishuRecordId?: string | null
    orderType?: string | null
    beforePayload: unknown
    afterPayload: unknown
    changes: readonly ChangeListItem[]
  },
): Promise<ProductionContractSyncResult> {
  const before = payloadObject(input.beforePayload)
  const after = payloadObject(input.afterPayload)
  const beforeSupplierName = textValue(before.supplier) || null
  const afterSupplierName = textValue(after.supplier) || null
  const beforePurchaserUnionId = textValue(before.purchaserUnionId) || null
  const afterPurchaserUnionId = textValue(after.purchaserUnionId) || null
  const fallbackQuoter = textValue(after.quoterUnionId) || textValue(before.quoterUnionId) || null

  const linked = await client.query<LinkedChainRow>(
    `SELECT pq.id::text AS quote_id,
            pq.feishu_record_id,
            l.id::text AS labor_id,
            c.id::text AS contract_id,
            pq.labor_status,
            pq.contract_status,
            pq.effective_quoter_union_id AS quoter_union_id,
            pq.supplier_name,
            pq.purchaser_union_id
       FROM production_quotes pq
       LEFT JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
       LEFT JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
      WHERE pq.deleted_at IS NULL
        AND (pq.production_order_id = $1 OR ($2::text IS NOT NULL AND pq.production_record_id = $2))
      ORDER BY pq.updated_at DESC, pq.id DESC
      FOR UPDATE OF pq`,
    [input.orderId, input.feishuRecordId ?? null],
  )

  const primary = linked.rows[0]
  if (!primary) {
    return {
      linkedQuoteId: null,
      linkedContractId: null,
      quoterUnionId: fallbackQuoter,
      beforePurchaserUnionId,
      afterPurchaserUnionId,
      beforeSupplierName,
      afterSupplierName,
      beforeContractStatus: null,
      afterContractStatus: null,
    }
  }

  if (!input.changes.length) {
    return {
      linkedQuoteId: primary.quote_id,
      linkedContractId: primary.contract_id,
      quoterUnionId: primary.quoter_union_id ?? fallbackQuoter,
      beforePurchaserUnionId: primary.purchaser_union_id ?? beforePurchaserUnionId,
      afterPurchaserUnionId: primary.purchaser_union_id ?? afterPurchaserUnionId,
      beforeSupplierName: primary.supplier_name ?? beforeSupplierName,
      afterSupplierName: primary.supplier_name ?? afterSupplierName,
      beforeContractStatus: primary.contract_status,
      afterContractStatus: primary.contract_status,
    }
  }

  const changedKeys = new Set(input.changes.map((item) => item.fieldKey))
  const fieldPatch: Record<string, unknown> = {}
  if (changedKeys.has('followerSku')) fieldPatch.SKU = textValue(after.followerSku)
  if (changedKeys.has('followerRequirements')) fieldPatch.生产要求 = textValue(after.followerRequirements)
  if (changedKeys.has('orderQuantity')) {
    const qty = after.orderQuantity ?? ''
    fieldPatch.下单数量 = qty
    fieldPatch.数量 = qty
  }
  if (changedKeys.has('orderType')) {
    const nextType = textValue(input.orderType) || (Array.isArray(after.orderType) ? textValue(after.orderType[0]) : textValue(after.orderType))
    fieldPatch.订单类型 = nextType ? [nextType] : []
  }
  if (changedKeys.has('productImages')) fieldPatch.产品图 = Array.isArray(after.productImages) ? after.productImages : []
  if (changedKeys.has('cadImages')) fieldPatch.CAD图 = Array.isArray(after.cadImages) ? after.cadImages : []
  if (changedKeys.has('material')) fieldPatch.材质 = textValue(after.material)
  if (changedKeys.has('style')) fieldPatch.款式 = textValue(after.style)
  if (changedKeys.has('gramWeight')) fieldPatch.克重 = after.gramWeight ?? ''
  if (changedKeys.has('castingWeight')) fieldPatch.倒模重量 = after.castingWeight ?? ''
  if (changedKeys.has('remark')) fieldPatch.业务备注 = textValue(after.remark)
  if (changedKeys.has('salePrice')) fieldPatch.销售价格 = after.salePriceRmb ?? after.salePrice ?? ''
  if (changedKeys.has('customerVersionFee')) fieldPatch.业务报给客户的版费 = after.customerVersionFee ?? ''

  const supplierChanged = changedKeys.has('supplier')
  if (supplierChanged) {
    const nextPurchaserName = textValue(after.purchaserName)
    const purchaserPeople = afterPurchaserUnionId
      ? [{ id: afterPurchaserUnionId, id_type: 'union_id' as const, name: nextPurchaserName || afterPurchaserUnionId }]
      : []
    fieldPatch.供应商 = afterSupplierName ?? ''
    fieldPatch.修改供应商 = afterSupplierName ?? ''
    fieldPatch.采购员 = purchaserPeople
  }

  let primaryBeforeContractStatus: string | null = primary.contract_status
  let primaryAfterContractStatus: string | null = primary.contract_status

  const seenQuoteIds = new Set<string>()
  for (const chain of linked.rows) {
    if (seenQuoteIds.has(chain.quote_id)) continue
    seenQuoteIds.add(chain.quote_id)
    const contractWasChanged = chain.contract_status?.trim() === '已下发'
    const nextContractStatus = contractWasChanged ? '已变更' : chain.contract_status
    if (chain.quote_id === primary.quote_id) {
      primaryBeforeContractStatus = chain.contract_status
      primaryAfterContractStatus = nextContractStatus
    }
    const perQuotePatch: Record<string, unknown> = {
      ...fieldPatch,
      ...(contractWasChanged ? { 合同状态: '已变更' } : {}),
    }
    const patchJson = JSON.stringify(perQuotePatch)

    if (supplierChanged) {
      await client.query(
        `UPDATE production_quotes
            SET supplier_name = $2,
                purchaser_union_id = $3,
                contract_status = COALESCE($4, contract_status),
                payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $5::jsonb, true),
                updated_at = now()
          WHERE id = $1`,
        [chain.quote_id, afterSupplierName, afterPurchaserUnionId, contractWasChanged ? '已变更' : null, patchJson],
      )
      await client.query(
        `UPDATE supplier_contracts
            SET supplier_name = $2,
                owner_id = (SELECT id FROM users WHERE feishu_union_id = $3 AND is_active = true LIMIT 1),
                status = COALESCE($4, status),
                payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $5::jsonb, true),
                updated_at = now()
          WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [chain.quote_id, afterSupplierName, afterPurchaserUnionId, contractWasChanged ? '已变更' : null, patchJson],
      )
    } else if (Object.keys(perQuotePatch).length > 0) {
      await client.query(
        `UPDATE production_quotes
            SET contract_status = COALESCE($2, contract_status),
                payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $3::jsonb, true),
                updated_at = now()
          WHERE id = $1`,
        [chain.quote_id, contractWasChanged ? '已变更' : null, patchJson],
      )
      await client.query(
        `UPDATE supplier_contracts
            SET status = COALESCE($2, status),
                payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $3::jsonb, true),
                updated_at = now()
          WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [chain.quote_id, contractWasChanged ? '已变更' : null, patchJson],
      )
    }

    if (Object.keys(perQuotePatch).length > 0) {
      await client.query(
        `UPDATE labor_fee_confirmations
            SET snapshot = jsonb_set(COALESCE(snapshot, '{}'::jsonb), '{fields}', COALESCE(snapshot->'fields', '{}'::jsonb) || $2::jsonb, true),
                updated_at = now()
          WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [chain.quote_id, patchJson],
      )
    }

    if (contractWasChanged || chain.contract_status?.trim() === '已变更') {
      await enqueueIssuedContractsForQuoteIfEnabled(client as PoolClient, config, chain.quote_id, '内容变化')
    }
  }

  return {
    linkedQuoteId: primary.quote_id,
    linkedContractId: primary.contract_id,
    quoterUnionId: primary.quoter_union_id ?? fallbackQuoter,
    beforePurchaserUnionId: primary.purchaser_union_id ?? beforePurchaserUnionId,
    afterPurchaserUnionId: supplierChanged ? afterPurchaserUnionId : (primary.purchaser_union_id ?? afterPurchaserUnionId),
    beforeSupplierName: primary.supplier_name ?? beforeSupplierName,
    afterSupplierName: supplierChanged ? afterSupplierName : (primary.supplier_name ?? afterSupplierName),
    beforeContractStatus: primaryBeforeContractStatus,
    afterContractStatus: primaryAfterContractStatus,
  }
}
