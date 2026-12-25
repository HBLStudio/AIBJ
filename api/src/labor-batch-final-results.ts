import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { canBatchUpdateLaborFinalResults, contractStatusAfterFinalAmountChange, laborWithinJobScope, LABOR_BATCH_FINAL_RESULTS_MAX } from '../../shared/labor-actions.js'
import { diffLaborFinalAmountChanges, enqueueLaborContractChangeNotifications } from './contract-change-list.js'
import { notifyContractFieldsChanged, type ContractFieldChangeSummary } from './contract-change-notifications.js'
import { laborFollowerUnionId } from './labor-notifications.js'
import { laborBatchResult, type LaborBatchResultItem } from './labor-batch-result.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { testRecordAccessibleSql } from './test-record-scope.js'
import { moneyText, parseLaborConfirmationAmounts, parseLaborMoney } from './labor-money.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { insertLaborFeishuUpdate } from './labor-outbox.js'
import { canAccessTestRecord } from './test-record-scope.js'
import { findValidSupplierRoster } from './purchaser-users.js'
import { lockProductionLaborOrder, syncProductionLaborSupplier } from './production-labor-entry.js'
import {
  ensureLaborBatchFinalRequest, insertLaborBatchFinalReceipt, lockLaborBatchFinalReceipt,
  type LaborBatchFinalRequest,
} from './labor-batch-final-requests.js'
import { laborListStatusSql } from './contract-void-status.js'
import {
  contractProductionOrderJoin,
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
  loadVisibleLaborRow,
  type LaborQueryRow,
} from './labor-workspace-access.js'

export { LABOR_BATCH_FINAL_RESULTS_MAX }
export const LABOR_BATCH_FINAL_OPERATIONS = ['set', 'add', 'sub'] as const

export type LaborBatchFinalOperation = (typeof LABOR_BATCH_FINAL_OPERATIONS)[number]
type BatchFinalAmounts = { finalPrice?: number | null; finalPlateFee?: number | null; sampleFee?: number | null }
export type LaborBatchFinalChange = { amounts: BatchFinalAmounts; supplier?: string }

function isEmptyAmount(value: unknown) {
  if (value === null || value === undefined) return true
  return typeof value === 'string' && value.trim() === ''
}

function parseLaborBatchFinalOperation(value: unknown): LaborBatchFinalOperation | null {
  if (value === undefined || value === null || value === '') return 'set'
  if (value === 'set' || value === 'add' || value === 'sub') return value
  return null
}

function isPositiveAmount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function applyAmountDelta(current: string | number | null | undefined, delta: number, places = 2): { ok: true; value: number } | { ok: false } {
  const parsed = parseLaborMoney(current ?? null, places)
  if (!parsed.ok) return { ok: false }
  const next = Number(((parsed.value ?? 0) + delta).toFixed(places))
  const checked = parseLaborMoney(next, places)
  if (!checked.ok || checked.value == null) return { ok: false }
  return { ok: true, value: checked.value }
}

export function resolveLaborBatchFinalAmounts(
  current: { final_price: string | number | null; final_plate_fee: string | number | null; sample_fee?: string | number | null },
  requested: BatchFinalAmounts,
  operation: LaborBatchFinalOperation,
): { ok: true; amounts: BatchFinalAmounts } | { ok: false; error: string } {
  if (operation === 'set') return { ok: true, amounts: requested }
  const sign = operation === 'add' ? 1 : -1
  const amounts: BatchFinalAmounts = {}
  if (requested.finalPrice !== undefined) {
    if (!isPositiveAmount(requested.finalPrice)) return { ok: false, error: 'labor_batch_delta_invalid' }
    const next = applyAmountDelta(current.final_price, sign * requested.finalPrice, 3)
    if (!next.ok) return { ok: false, error: 'labor_final_price_invalid' }
    amounts.finalPrice = next.value
  }
  if (requested.finalPlateFee !== undefined) {
    if (!isPositiveAmount(requested.finalPlateFee)) return { ok: false, error: 'labor_batch_delta_invalid' }
    const next = applyAmountDelta(current.final_plate_fee, sign * requested.finalPlateFee)
    if (!next.ok) return { ok: false, error: 'labor_final_plate_fee_invalid' }
    amounts.finalPlateFee = next.value
  }
  if (requested.sampleFee !== undefined) {
    if (!isPositiveAmount(requested.sampleFee)) return { ok: false, error: 'labor_batch_delta_invalid' }
    const next = applyAmountDelta(current.sample_fee, sign * requested.sampleFee)
    if (!next.ok) return { ok: false, error: 'labor_sample_fee_invalid' }
    amounts.sampleFee = next.value
  }
  return { ok: true, amounts }
}

export function parseLaborBatchFinalResultsBody(body: unknown):
  | { ok: true; recordIds: string[]; amounts: BatchFinalAmounts; operation: LaborBatchFinalOperation; supplier?: string; requestId?: string }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_labor_fields' }
  const input = body as Record<string, unknown>
  if (input.requestId !== undefined && (
    typeof input.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.requestId)
  )) return { ok: false, error: 'labor_batch_request_id_invalid' }
  const recordIds = Array.isArray(input.recordIds)
    ? [...new Set(input.recordIds.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))]
    : []
  if (!recordIds.length) return { ok: false, error: 'record_ids_required' }
  if (recordIds.length > LABOR_BATCH_FINAL_RESULTS_MAX) return { ok: false, error: 'labor_batch_too_many' }
  const operation = parseLaborBatchFinalOperation(input.operation)
  if (!operation) return { ok: false, error: 'invalid_labor_fields' }
  const hasSupplier = Object.prototype.hasOwnProperty.call(input, 'supplier')
  let supplier: string | undefined
  if (hasSupplier) {
    if (typeof input.supplier !== 'string') return { ok: false, error: 'labor_batch_supplier_invalid' }
    supplier = input.supplier.trim()
    if (!supplier) return { ok: false, error: 'labor_batch_supplier_required' }
  }
  const hasFinalPrice = Object.prototype.hasOwnProperty.call(input, 'finalPrice') && !isEmptyAmount(input.finalPrice)
  const hasFinalPlateFee = Object.prototype.hasOwnProperty.call(input, 'finalPlateFee') && !isEmptyAmount(input.finalPlateFee)
  const hasSampleFee = Object.prototype.hasOwnProperty.call(input, 'sampleFee') && !isEmptyAmount(input.sampleFee)
  if (!hasFinalPrice && !hasFinalPlateFee && !hasSampleFee && supplier === undefined) return { ok: false, error: 'labor_batch_final_results_empty' }
  const fields: Record<string, string | number | null> = {}
  if (hasFinalPrice) fields.最终价格 = input.finalPrice as string | number
  if (hasFinalPlateFee) fields.最终版费 = input.finalPlateFee as string | number
  if (hasSampleFee) fields.样品费 = input.sampleFee as string | number
  const amounts = parseLaborConfirmationAmounts(fields)
  if (!amounts.ok) return { ok: false, error: amounts.error }
  const parsedAmounts = {
    ...(hasFinalPrice ? { finalPrice: amounts.finalPrice ?? null } : {}),
    ...(hasFinalPlateFee ? { finalPlateFee: amounts.finalPlateFee ?? null } : {}),
    ...(hasSampleFee ? { sampleFee: amounts.sampleFee ?? null } : {}),
  }
  if (operation !== 'set') {
    if (hasFinalPrice && !isPositiveAmount(parsedAmounts.finalPrice)) return { ok: false, error: 'labor_batch_delta_invalid' }
    if (hasFinalPlateFee && !isPositiveAmount(parsedAmounts.finalPlateFee)) return { ok: false, error: 'labor_batch_delta_invalid' }
    if (hasSampleFee && !isPositiveAmount(parsedAmounts.sampleFee)) return { ok: false, error: 'labor_batch_delta_invalid' }
  }
  return {
    ok: true,
    recordIds,
    amounts: parsedAmounts,
    operation,
    ...(supplier !== undefined ? { supplier } : {}),
    ...(typeof input.requestId === 'string' ? { requestId: input.requestId } : {}),
  }
}

export async function applyLaborBatchFinalResult(
  pool: Pool,
  row: LaborQueryRow,
  session: { userId: string; unionId?: string; actingAsRole?: string | null },
  changeInput: LaborBatchFinalChange | BatchFinalAmounts,
  operation: LaborBatchFinalOperation = 'set',
  roles: Iterable<string> = ['boss'],
  request?: LaborBatchFinalRequest,
  onCommit?: (change: ContractFieldChangeSummary) => void,
) {
  const change: LaborBatchFinalChange = 'amounts' in changeInput
    ? changeInput
    : { amounts: changeInput }
  const requestedSupplier = Object.prototype.hasOwnProperty.call(change, 'supplier')
    ? change.supplier
    : undefined
  if (requestedSupplier !== undefined) {
    if (typeof requestedSupplier !== 'string') throw new Error('labor_batch_supplier_invalid')
    const trimmed = requestedSupplier.trim()
    if (!trimmed) throw new Error('labor_batch_supplier_required')
    change.supplier = trimmed
  }
  const amounts = change.amounts
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let receipt: LaborBatchResultItem | null = null
    if (request) {
      await ensureLaborBatchFinalRequest(client, request, amounts, operation, change.supplier)
      receipt = await lockLaborBatchFinalReceipt(client, request.requestId, row.id)
    }
    await lockProductionLaborOrder(client, row.production_quote_id)
    const locked = await client.query<{
      labor_status: string | null
      labor_type: string | null
      contract_status: string | null
      feishu_record_id: string | null
      production_quote_id: string
      supplier_name: string | null
      purchaser_union_id: string | null
      final_price: string | number | null
      final_plate_fee: string | number | null
      sample_fee?: string | number | null
      quoter_union_id: string | null
      payload: unknown
    }>(
      `SELECT (${laborListStatusSql}) AS labor_status, pq.contract_status, pq.feishu_record_id, pq.id AS production_quote_id,
              pq.labor_type, pq.supplier_name, pq.purchaser_union_id,
              l.final_price, l.final_plate_fee, l.sample_fee, pq.effective_quoter_union_id AS quoter_union_id, pq.payload
         FROM labor_fee_confirmations l
         JOIN production_quotes pq ON pq.id = l.production_quote_id
         ${contractProductionOrderJoin}
        WHERE l.id = $1 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
          ${session.unionId ? `AND ${testRecordAccessibleSql('pq', session.unionId)}` : ''}
        FOR UPDATE OF pq, l`,
      [row.id],
    )
    const current = locked.rows[0]
    if (!current || !canAccessTestRecord(current, session.unionId ?? '')) throw new Error('labor_not_found')
    if (session.unionId) {
      roles = await getWorkspaceRoles(client as unknown as Pool, session)
      if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', 'labor.save')) throw new Error('labor_edit_forbidden')
      const assigned = new Set(roles)
      if (!assigned.has('workspace_editor') && !laborWithinJobScope(assigned, current.labor_status, {
        actorUnionId: session.unionId, assignedQuoterUnionId: current.quoter_union_id,
      })) throw new Error('labor_edit_forbidden')
    }
    if (receipt) {
      await client.query('COMMIT')
      return receipt
    }
    if (!canBatchUpdateLaborFinalResults(roles, current.labor_status)) throw new Error('labor_edit_forbidden')
    if (change.supplier !== undefined && current.labor_type?.trim() === '涨价工费') {
      throw new Error('labor_batch_supplier_forbidden')
    }
    const supplierBefore = current.supplier_name?.trim() || null
    const supplierRequested = change.supplier
    let supplierAfter = supplierBefore
    let supplierSync: Awaited<ReturnType<typeof syncProductionLaborSupplier>> = null
    if (supplierRequested !== undefined) {
      if (supplierRequested === supplierBefore) {
        const valid = await findValidSupplierRoster(client, supplierRequested)
        if (!valid) throw new Error('labor_batch_supplier_invalid')
      } else {
        try {
          supplierSync = await syncProductionLaborSupplier(client, current.production_quote_id, { 修改供应商: supplierRequested })
        } catch (error) {
          const code = error instanceof Error ? error.message : ''
          if (code === 'production_order_supplier_invalid') throw new Error('labor_batch_supplier_invalid')
          if (code === 'production_order_supplier_ambiguous') throw new Error('labor_batch_supplier_ambiguous')
          if (code === 'production_order_purchaser_missing') throw new Error('labor_batch_purchaser_missing')
          throw error
        }
        if (!supplierSync) throw new Error('labor_batch_supplier_forbidden')
        supplierAfter = supplierSync.supplierName
        if (current.feishu_record_id) {
          const supplierKey = request
            ? `request:${request.requestId}`
            : crypto.createHash('sha256').update(JSON.stringify({ laborId: row.id, supplier: supplierRequested })).digest('hex')
          await insertLaborFeishuUpdate(client, {
            laborId: row.id,
            productionQuoteId: current.production_quote_id,
            recordId: current.feishu_record_id,
            fields: { 修改供应商: supplierRequested },
            idempotencyKey: `feishu.new_quote.labor-batch-supplier:${supplierKey}`,
          })
        }
      }
    }
    const resolved = resolveLaborBatchFinalAmounts(current, amounts, operation)
    if (!resolved.ok) throw new Error(resolved.error)
    const nextAmounts = resolved.amounts
    const confirmationBefore = { 最终价格: moneyText(current.final_price), 最终版费: moneyText(current.final_plate_fee), 样品费: moneyText(current.sample_fee) }
    const confirmationAfter = {
      最终价格: nextAmounts.finalPrice === undefined ? confirmationBefore.最终价格 : nextAmounts.finalPrice === null ? null : String(nextAmounts.finalPrice),
      最终版费: nextAmounts.finalPlateFee === undefined ? confirmationBefore.最终版费 : nextAmounts.finalPlateFee === null ? null : String(nextAmounts.finalPlateFee),
      样品费: nextAmounts.sampleFee === undefined ? confirmationBefore.样品费 : nextAmounts.sampleFee === null ? null : String(nextAmounts.sampleFee),
    }
    const nextContractStatus = contractStatusAfterFinalAmountChange(
      current.contract_status,
      { finalPrice: confirmationBefore.最终价格, finalPlateFee: confirmationBefore.最终版费, sampleFee: confirmationBefore.样品费 },
      { finalPrice: confirmationAfter.最终价格, finalPlateFee: confirmationAfter.最终版费, sampleFee: confirmationAfter.样品费 },
    )
    const contractWasChanged = nextContractStatus === '已变更' && current.contract_status?.trim() === '已下发'
    if (nextAmounts.finalPrice !== undefined || nextAmounts.finalPlateFee !== undefined || nextAmounts.sampleFee !== undefined) {
      await client.query(
        `UPDATE labor_fee_confirmations
            SET final_price = CASE WHEN $2 THEN $3 ELSE final_price END,
                final_plate_fee = CASE WHEN $4 THEN $5 ELSE final_plate_fee END,
                sample_fee = CASE WHEN $6 THEN $7 ELSE sample_fee END
          WHERE id = $1`,
        [
          row.id,
          nextAmounts.finalPrice !== undefined,
          nextAmounts.finalPrice ?? null,
          nextAmounts.finalPlateFee !== undefined,
          nextAmounts.finalPlateFee ?? null,
          nextAmounts.sampleFee !== undefined,
          nextAmounts.sampleFee ?? null,
        ],
      )
    }
    const clears = {
      ...(nextAmounts.finalPrice === null ? { 最终价格: null } : {}),
      ...(nextAmounts.finalPlateFee === null ? { 最终版费: null } : {}),
      ...(nextAmounts.sampleFee === null ? { 样品费: null } : {}),
    }
    if (Object.keys(clears).length) {
      await client.query(
        `UPDATE production_quotes SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
          COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb, true) WHERE id = $1`,
        [current.production_quote_id, JSON.stringify(clears)],
      )
    }
    if (contractWasChanged) {
      const fields = { 合同状态: '已变更' }
      await client.query(
        `UPDATE production_quotes
            SET contract_status = '已变更',
                payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
                  COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb, true),
                sync_status = 'pending'
          WHERE id = $1`,
        [current.production_quote_id, JSON.stringify(fields)],
      )
      await client.query(
        `UPDATE supplier_contracts SET status = '已变更', sync_status = 'pending'
          WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [current.production_quote_id],
      )
      await insertLaborFeishuUpdate(client, {
        laborId: row.id,
        productionQuoteId: current.production_quote_id,
        recordId: current.feishu_record_id ?? '',
        fields,
        idempotencyKey: `feishu.new_quote.labor-final-change:${row.id}:${crypto.randomUUID()}`,
      })
    }
    const beforeValue = {
      ...(supplierRequested !== undefined ? {
        supplier: { 供应商: supplierBefore, 采购员: current.purchaser_union_id },
      } : {}),
      confirmation: confirmationBefore,
    }
    const afterValue = {
      ...(supplierRequested !== undefined ? {
        supplier: {
          供应商: supplierAfter,
          采购员: supplierSync?.purchaserUnionId ?? current.purchaser_union_id,
        },
      } : {}),
      confirmation: confirmationAfter,
    }
    const auditId = crypto.randomUUID()
    await client.query(
      'INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, \'labor.fields.batch_save\', \'labor_fee_confirmation\', $3, $4, $5, \'web\')',
      [auditId, session.userId, row.id, beforeValue, afterValue],
    )
    await insertLaborSaveRecord(client, {
      laborId: row.id,
      actorId: session.userId,
      action: 'labor.fields.save',
      beforeValue,
      afterValue,
    })
    const result = laborBatchResult(row, request?.recordId ?? row.id, { ok: true })
    if (request) await insertLaborBatchFinalReceipt(client, request.requestId, row.id, result)
    await client.query('COMMIT')
    onCommit?.({
      laborId: row.id,
      productionQuoteId: current.production_quote_id,
      feishuRecordId: current.feishu_record_id ?? row.feishu_record_id ?? null,
      laborStatus: current.labor_status,
      beforeContractStatus: current.contract_status,
      afterContractStatus: contractWasChanged ? '已变更' : current.contract_status,
      beforeSupplierName: supplierBefore,
      afterSupplierName: supplierAfter,
      beforePurchaserUnionId: current.purchaser_union_id,
      afterPurchaserUnionId: supplierSync ? supplierSync.purchaserUnionId : current.purchaser_union_id,
      beforeFinalPrice: confirmationBefore.最终价格,
      afterFinalPrice: confirmationAfter.最终价格,
      beforeFinalPlateFee: confirmationBefore.最终版费,
      afterFinalPlateFee: confirmationAfter.最终版费,
      beforeSampleFee: confirmationBefore.样品费,
      afterSampleFee: confirmationAfter.样品费,
      auditId,
      actedAt: new Date().toISOString(),
      sourceAction: 'labor.fields.batch_save',
    })
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function registerLaborBatchFinalResultsRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Body: { recordIds?: string[]; finalPrice?: number | string | null; finalPlateFee?: number | string | null; sampleFee?: number | string | null; supplier?: string | null; operation?: string; requestId?: string } }>(
    '/api/labor-fee-confirmations/batch/final-results',
    async (request, reply) => {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const parsed = parseLaborBatchFinalResultsBody(request.body ?? {})
      if (!parsed.ok) return reply.code(400).send({ error: parsed.error })
      const roles = await getWorkspaceRoles(pool, session)
      if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      if (!await hasPolicyAction(pool, session, 'labor', 'labor.save')) return reply.code(403).send({ error: 'labor_edit_forbidden' })
      if (!canBatchUpdateLaborFinalResults(roles) || !session.userId) {
        return reply.code(403).send({ error: 'labor_batch_final_results_forbidden' })
      }
      const batchRequest = parsed.requestId
        ? { requestId: parsed.requestId, recordIds: parsed.recordIds, unionId: session.unionId }
        : undefined
      if (batchRequest) {
        try {
          // Bind before processing any row so conflicts can never partly apply a new body.
          await ensureLaborBatchFinalRequest(pool, batchRequest, parsed.amounts, parsed.operation, parsed.supplier)
        } catch (error) {
          if (error instanceof Error && error.message === 'labor_batch_request_conflict') {
            return reply.code(409).send({ error: 'labor_batch_request_conflict' })
          }
          throw error
        }
      }
      const results: LaborBatchResultItem[] = []
      for (const id of parsed.recordIds) {
        let row: LaborQueryRow | null = null
        try {
          row = await loadVisibleLaborRow(pool, id, roles, session.unionId)
          if (!row) {
            results.push(laborBatchResult(null, id, { ok: false, error: 'labor_not_found' }))
            continue
          }
          let contractChange: ContractFieldChangeSummary | undefined
          const result = await applyLaborBatchFinalResult(pool, row, { ...session, userId: session.userId }, {
            amounts: parsed.amounts,
            ...(parsed.supplier !== undefined ? { supplier: parsed.supplier } : {}),
          }, parsed.operation, roles,
            batchRequest ? { ...batchRequest, recordId: id } : undefined,
            (change) => { contractChange = change })
          if (contractChange) {
            const finalChanges = diffLaborFinalAmountChanges(
              { finalPrice: contractChange.beforeFinalPrice, finalPlateFee: contractChange.beforeFinalPlateFee, sampleFee: contractChange.beforeSampleFee },
              { finalPrice: contractChange.afterFinalPrice, finalPlateFee: contractChange.afterFinalPlateFee, sampleFee: contractChange.afterSampleFee },
            )
            if (finalChanges.length > 0) {
              let followerUnionId: string | null = null
              try { followerUnionId = await laborFollowerUnionId(pool, row.fields) } catch { followerUnionId = null }
              await enqueueLaborContractChangeNotifications(pool, config, {
                laborId: row.id,
                productionQuoteId: contractChange.productionQuoteId,
                feishuRecordId: contractChange.feishuRecordId ?? row.feishu_record_id,
                productionOrderId: row.production_record_id ?? null,
                sourceLabel: '老板已批量修改最终价格/最终版费/样品费',
                changes: finalChanges,
                operatorUnionId: session.unionId,
                operatorName: session.name,
                actedAt: contractChange.actedAt,
                eventKey: `batch-final:${contractChange.auditId ?? row.id}`,
                quoterUnionId: row.quoter_union_id,
                followerUnionId,
                laborStatus: row.labor_status,
                purchaserUnionIds: [contractChange.afterPurchaserUnionId, contractChange.beforePurchaserUnionId],
                supplierNames: [contractChange.afterSupplierName, contractChange.beforeSupplierName],
                beforeContractStatus: contractChange.beforeContractStatus,
                afterContractStatus: contractChange.afterContractStatus,
              })
            }
            const supplierChanged = (contractChange.beforeSupplierName ?? '') !== (contractChange.afterSupplierName ?? '')
            if (!finalChanges.length || supplierChanged) {
              await notifyContractFieldsChanged(pool, config, {
                change: contractChange,
                operatorUnionId: session.unionId,
                operatorName: session.name,
              })
            }
          }
          results.push({ ...result, recordId: id })
        } catch (error) {
          const code = error instanceof Error ? error.message : ''
          if (code === 'labor_edit_forbidden') {
            results.push(laborBatchResult(row, id, { ok: false, error: 'labor_status_mismatch' }))
            continue
          }
          if (
            code === 'labor_not_found'
            || code === 'labor_final_price_invalid'
            || code === 'labor_final_plate_fee_invalid'
            || code === 'labor_sample_fee_invalid'
            || code === 'labor_batch_delta_invalid'
            || code === 'labor_batch_supplier_required'
            || code === 'labor_batch_supplier_invalid'
            || code === 'labor_batch_supplier_ambiguous'
            || code === 'labor_batch_purchaser_missing'
            || code === 'labor_batch_supplier_forbidden'
          ) {
            results.push(laborBatchResult(row, id, { ok: false, error: code }))
            continue
          }
          request.log.error({ err: error, recordId: id }, 'Labor batch final results update failed')
          results.push(laborBatchResult(row, id, { ok: false, error: 'labor_save_failed' }))
        }
      }
      return { ok: results.every((item) => item.ok), results }
    },
  )
}
