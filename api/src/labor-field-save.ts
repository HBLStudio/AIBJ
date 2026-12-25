import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { contractStatusAfterFinalAmountChange, laborFieldsSaveAllowed } from '../../shared/labor-actions.js'
import { normalizeSafeHttpUrl } from '../../shared/safe-url.js'
import type { ContractFieldChangeSummary } from './contract-change-notifications.js'
import { lockProductionLaborOrder, syncProductionLaborSupplier } from './production-labor-entry.js'
import { moneyText, parseLaborConfirmationAmounts, splitLaborSaveFields } from './labor-money.js'
import { insertLaborFeishuUpdate } from './labor-outbox.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { enqueueIssuedContractsForQuoteIfEnabled } from './supplier-collaboration-outbox.js'
import type { AppConfig } from '../../shared/config.js'
import { laborListStatusSql } from './contract-void-status.js'
import { contractProductionOrderJoin, getWorkspaceRoles, type LaborQueryRow, type WorkspaceRole } from './labor-workspace-access.js'
import { isDirectDesignDevLaborSkuEditableEntry } from './labor-local-delete-policy.js'
import { hasPolicyAction } from './permission-policies.js'
import { canAccessTestRecord, testRecordAccessibleSql } from './test-record-scope.js'

type LockedLaborFields = { payload: Record<string, unknown>; labor_status: string | null; labor_type?: string | null; contract_status: string | null; quoter_union_id: string | null; purchaser_union_id?: string | null; supplier_name?: string | null; feishu_record_id?: string | null; production_record_id?: string | null; production_order_id?: string | null; legacy_labor_id: string | null; final_price: number | string | null; final_plate_fee: number | string | null; sample_fee?: number | string | null; version: number | string }

export function normalizeLaborSkuField(value: string | number | null): string {
  if (value === null) throw new Error('labor_sku_required')
  const normalized = String(value).trim()
  if (!normalized) throw new Error('labor_sku_required')
  if (normalized.length > 200) throw new Error('labor_sku_invalid')
  return normalized
}

export function normalizeLaborLinksField(value: string | number | null): string {
  if (value === null) return ''
  const raw = String(value).trim()
  if (!raw) return ''
  let items: string[]
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) throw new Error('quote_links_invalid')
      items = parsed.map((entry) => {
        if (typeof entry !== 'string') throw new Error('quote_links_invalid')
        return entry.trim()
      }).filter(Boolean)
    } catch {
      throw new Error('quote_links_invalid')
    }
  } else {
    items = raw.split(/[\n,，]+/).map((item) => item.trim()).filter(Boolean)
  }
  if (items.length > 20) throw new Error('quote_links_invalid')
  const normalized = items.map((item) => {
    const safe = normalizeSafeHttpUrl(item)
    if (!safe) throw new Error('quote_links_invalid')
    return safe
  })
  if (new Set(normalized).size !== normalized.length) throw new Error('quote_links_duplicate')
  return normalized.length <= 1 ? (normalized[0] ?? '') : JSON.stringify(normalized)
}

// Contract callers supply a server-only authorization callback for this exact
// linked record. It replaces labor authorization solely within this transaction.
export async function saveLaborFields(pool: Pool, input: {
  session: { userId: string | null; unionId: string; actingAsRole?: string | null }
  roles: Set<WorkspaceRole>
  row: LaborQueryRow
  fields: Record<string, string | number | null>
  sourceAction?: 'labor.fields.save' | 'contract.fields.save'
  contractId?: string | null
  authorizeLocked?: (client: PoolClient, current: LockedLaborFields | undefined) => Promise<void>
  afterSave?: (client: PoolClient) => Promise<void>
  onCommit?: (change: ContractFieldChangeSummary) => void
  config?: Partial<AppConfig>
}) {
  const { session, row, fields, authorizeLocked, afterSave, onCommit, config } = input
  let { roles } = input
  const saveFieldNames = Object.keys(fields)
    const { feishuFields, localPayloadFields, localConfirmationFields } = splitLaborSaveFields(fields)
    if (Object.prototype.hasOwnProperty.call(feishuFields, '链接')) {
      feishuFields.链接 = normalizeLaborLinksField(feishuFields.链接)
    }
    if (Object.prototype.hasOwnProperty.call(localPayloadFields, 'SKU')) {
      localPayloadFields.SKU = normalizeLaborSkuField(localPayloadFields.SKU)
    }
    if (row.labor_type === '涨价工费') delete feishuFields.供应商
    const amounts = parseLaborConfirmationAmounts(localConfirmationFields)
    if (!amounts.ok) throw new Error(amounts.error)
    const payloadUpdates = { ...feishuFields, ...localPayloadFields }
    if (!Object.keys(payloadUpdates).length && amounts.finalPrice === undefined && amounts.finalPlateFee === undefined && amounts.sampleFee === undefined) throw new Error('labor_fields_empty')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await lockProductionLaborOrder(client, row.production_quote_id)
      const current = await client.query<LockedLaborFields>(
        `SELECT pq.payload, (${laborListStatusSql}) AS labor_status, pq.labor_type, pq.contract_status, pq.effective_quoter_union_id AS quoter_union_id,
                pq.purchaser_union_id, pq.supplier_name, pq.feishu_record_id,
                pq.production_record_id, pq.production_order_id::text AS production_order_id,
                l.legacy_labor_id,
                l.final_price, l.final_plate_fee, l.sample_fee, l.version
           FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
           ${contractProductionOrderJoin}
          WHERE pq.id = $1 AND l.id = $2 AND pq.deleted_at IS NULL AND l.deleted_at IS NULL
            AND ${testRecordAccessibleSql('pq', session.unionId)}
          FOR UPDATE OF pq, l`,
        [row.production_quote_id, row.id],
      )
      const lockedRow = current.rows[0]
      if (lockedRow && !canAccessTestRecord(lockedRow, session.unionId)) throw new Error('labor_status_changed')
      if (authorizeLocked) await authorizeLocked(client, lockedRow)
      else {
        const currentRoles = await getWorkspaceRoles(client as unknown as Pool, session)
        if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', 'labor.save')) throw new Error('labor_edit_forbidden')
        roles = currentRoles
      }
      const lockedPayload = lockedRow?.payload && typeof lockedRow.payload === 'object' ? lockedRow.payload : {}
      const lockedSource = lockedPayload.source && typeof lockedPayload.source === 'object' && !Array.isArray(lockedPayload.source)
        ? lockedPayload.source as Record<string, unknown>
        : {}
      const lockedFields = lockedPayload.fields && typeof lockedPayload.fields === 'object' ? lockedPayload.fields : {}
      const directDesignDevEntry = Boolean(lockedRow) && isDirectDesignDevLaborSkuEditableEntry({
        production_source_origin: typeof lockedSource.origin === 'string' ? lockedSource.origin : null,
        fields: lockedFields,
        feishu_record_id: lockedRow.feishu_record_id ?? null,
        legacy_labor_id: lockedRow.legacy_labor_id,
        production_record_id: lockedRow.production_record_id ?? lockedRow.production_order_id ?? null,
        labor_type: lockedRow.labor_type ?? null,
      })
      if (!lockedRow || !laborFieldsSaveAllowed(roles, lockedRow.labor_status, saveFieldNames, { actorUnionId: session.unionId, assignedQuoterUnionId: lockedRow.quoter_union_id, legacyLaborId: lockedRow.legacy_labor_id, directDesignDevEntry })) {
        throw new Error('labor_status_changed')
      }
      const payload = lockedPayload
      const currentFields = lockedFields
      const confirmationBefore = { 最终价格: moneyText(lockedRow.final_price), 最终版费: moneyText(lockedRow.final_plate_fee), 样品费: moneyText(lockedRow.sample_fee) }
      const confirmationAfter = {
        最终价格: amounts.finalPrice === undefined ? confirmationBefore.最终价格 : amounts.finalPrice === null ? null : String(amounts.finalPrice),
        最终版费: amounts.finalPlateFee === undefined ? confirmationBefore.最终版费 : amounts.finalPlateFee === null ? null : String(amounts.finalPlateFee),
        样品费: amounts.sampleFee === undefined ? confirmationBefore.样品费 : amounts.sampleFee === null ? null : String(amounts.sampleFee),
      }
      const nextContractStatus = contractStatusAfterFinalAmountChange(
        lockedRow.contract_status,
        { finalPrice: confirmationBefore.最终价格, finalPlateFee: confirmationBefore.最终版费, sampleFee: confirmationBefore.样品费 },
        { finalPrice: confirmationAfter.最终价格, finalPlateFee: confirmationAfter.最终版费, sampleFee: confirmationAfter.样品费 },
      )
      const contractWasChanged = nextContractStatus === '已变更' && lockedRow.contract_status?.trim() === '已下发'
      const savedPayloadUpdates = {
        ...payloadUpdates,
        ...(amounts.finalPrice === undefined ? {} : { 最终价格: amounts.finalPrice }),
        ...(amounts.finalPlateFee === undefined ? {} : { 最终版费: amounts.finalPlateFee }),
        ...(amounts.sampleFee === undefined ? {} : { 样品费: amounts.sampleFee }),
        ...(contractWasChanged ? { 合同状态: '已变更' } : {}),
      }
      if (Object.keys(savedPayloadUpdates).length) {
        const nextPayload = { ...payload, fields: { ...currentFields, ...savedPayloadUpdates } }
        const modifiedSupplier = typeof feishuFields.修改供应商 === 'string' ? feishuFields.修改供应商 : null
        const hasFeishuFields = Object.keys(feishuFields).length > 0
        if (hasFeishuFields) {
          await client.query(`UPDATE production_quotes SET payload = $2, labor_type = COALESCE(NULLIF($3, ''), labor_type), final_amount = COALESCE($4, final_amount), supplier_name = COALESCE($5, supplier_name), contract_status = COALESCE($6, contract_status), sync_status = CASE WHEN $7::boolean THEN 'pending' ELSE sync_status END, source_revision = source_revision WHERE id = $1`, [row.production_quote_id, nextPayload, typeof feishuFields.工费类型 === 'string' ? feishuFields.工费类型 : null, typeof feishuFields.工费 === 'number' ? feishuFields.工费 : null, modifiedSupplier, contractWasChanged ? '已变更' : null, Boolean(row.feishu_record_id)])
          await client.query(`UPDATE labor_fee_confirmations SET snapshot = $2, final_amount = COALESCE($3, final_amount), sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END WHERE id = $1`, [row.id, JSON.stringify({ fields: nextPayload.fields }), typeof feishuFields.工费 === 'number' ? feishuFields.工费 : null, Boolean(row.feishu_record_id)])
        } else {
          await client.query(`UPDATE production_quotes SET payload = $2, contract_status = COALESCE($3, contract_status), sync_status = CASE WHEN $3::text IS NULL OR NOT $4::boolean THEN sync_status ELSE 'pending' END WHERE id = $1`, [row.production_quote_id, nextPayload, contractWasChanged ? '已变更' : null, Boolean(row.feishu_record_id)])
          await client.query('UPDATE labor_fee_confirmations SET snapshot = $2 WHERE id = $1', [row.id, JSON.stringify({ fields: nextPayload.fields })])
        }
        if (contractWasChanged) {
          await client.query(`UPDATE supplier_contracts SET status = '已变更', sync_status = CASE WHEN $2::boolean THEN 'pending' ELSE sync_status END WHERE production_quote_id = $1 AND deleted_at IS NULL`, [row.production_quote_id, Boolean(row.feishu_record_id)])
        }
        if (typeof localPayloadFields.SKU === 'string') {
          await client.query(
            `UPDATE supplier_contracts
                SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb, true)
              WHERE production_quote_id = $1 AND deleted_at IS NULL`,
            [row.production_quote_id, JSON.stringify({ SKU: localPayloadFields.SKU })],
          )
        }
        const feishuUpdateFields = { ...feishuFields, ...(contractWasChanged ? { 合同状态: '已变更' } : {}) }
        if (row.feishu_record_id && Object.keys(feishuUpdateFields).length) {
          await insertLaborFeishuUpdate(client, {
            laborId: row.id,
            productionQuoteId: row.production_quote_id,
            recordId: row.feishu_record_id,
            fields: feishuUpdateFields,
            idempotencyKey: `feishu.new_quote.labor-save:${row.id}:v${Number(lockedRow.version) + 1}`,
          })
        }
      }
      if (amounts.finalPrice !== undefined) {
        await client.query('UPDATE labor_fee_confirmations SET final_price = $2 WHERE id = $1', [row.id, amounts.finalPrice])
      }
      if (amounts.finalPlateFee !== undefined) {
        await client.query('UPDATE labor_fee_confirmations SET final_plate_fee = $2 WHERE id = $1', [row.id, amounts.finalPlateFee])
      }
      if (amounts.sampleFee !== undefined) {
        await client.query('UPDATE labor_fee_confirmations SET sample_fee = $2 WHERE id = $1', [row.id, amounts.sampleFee])
      }
      await client.query('UPDATE labor_fee_confirmations SET version = version + 1 WHERE id = $1', [row.id])
      const supplierSync = await syncProductionLaborSupplier(client, row.production_quote_id, feishuFields)
      const auditId = crypto.randomUUID()
      await client.query('INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, \'labor.fields.save\', \'labor_fee_confirmation\', $3, $4, $5, \'web\')', [auditId, session.userId, row.id, { fields: currentFields, confirmation: confirmationBefore }, { fields: payloadUpdates, confirmation: confirmationAfter }])
      await insertLaborSaveRecord(client, {
        laborId: row.id,
        actorId: session.userId,
        action: 'labor.fields.save',
        beforeValue: { fields: currentFields, confirmation: confirmationBefore },
        afterValue: { fields: { ...currentFields, ...savedPayloadUpdates }, confirmation: confirmationAfter },
      })
      if (afterSave) await afterSave(client)
      else await enqueueIssuedContractsForQuoteIfEnabled(client, config, row.production_quote_id, '内容变化')
      await client.query('COMMIT')
      const beforeSupplierName = lockedRow.supplier_name ?? row.supplier_name ?? null
      const beforePurchaserUnionId = lockedRow.purchaser_union_id ?? row.purchaser_union_id ?? null
      const hasReqUpdate = Object.prototype.hasOwnProperty.call(payloadUpdates, '生产要求')
      const currentFieldMap = currentFields as Record<string, unknown>
      onCommit?.({
        laborId: row.id,
        productionQuoteId: row.production_quote_id,
        contractId: input.contractId ?? null,
        feishuRecordId: lockedRow.feishu_record_id ?? row.feishu_record_id ?? null,
        laborStatus: lockedRow.labor_status,
        beforeContractStatus: lockedRow.contract_status,
        afterContractStatus: contractWasChanged ? '已变更' : lockedRow.contract_status,
        beforeSupplierName,
        afterSupplierName: supplierSync?.supplierName ?? (typeof feishuFields.修改供应商 === 'string' ? feishuFields.修改供应商 : beforeSupplierName),
        beforePurchaserUnionId,
        afterPurchaserUnionId: supplierSync ? supplierSync.purchaserUnionId : beforePurchaserUnionId,
        beforeFinalPrice: confirmationBefore.最终价格,
        afterFinalPrice: confirmationAfter.最终价格,
        beforeFinalPlateFee: confirmationBefore.最终版费,
        afterFinalPlateFee: confirmationAfter.最终版费,
        beforeSampleFee: confirmationBefore.样品费,
        afterSampleFee: confirmationAfter.样品费,
        ...(hasReqUpdate ? {
          beforeRequirements: currentFieldMap.生产要求 == null ? '' : String(currentFieldMap.生产要求),
          afterRequirements: payloadUpdates.生产要求 == null ? '' : String(payloadUpdates.生产要求),
        } : {}),
        auditId,
        actedAt: new Date().toISOString(),
        sourceAction: input.sourceAction ?? 'labor.fields.save',
      })
      return { ok: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally { client.release() }
}
