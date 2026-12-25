import type { PoolClient } from 'pg'
import type { OrderRow } from './production-order-action-context.js'
import { ensureLocalLaborRecord } from './local-labor-record.js'
import { assertProductionFollowerFieldsRequired } from './production-order-detail.js'
import { applySkipLaborConfirmationToQuotes, assertSkipLaborConfirmationAllowed, SKIP_LABOR_CONFIRMATION_KEY } from './production-order-skip-labor.js'
import { listProductionImages, productionUpdateFields } from './production-order-fields.js'
import { isProductionImageAttachment } from '../../shared/production-media.js'
import { findSupplierRoster } from './purchaser-users.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { productionSupplierDetailsMissing } from '../../shared/production-supplier-details.js'

type Client = Pick<PoolClient, 'query'>
type SubmissionOrder = OrderRow & { contract_previously_issued?: boolean }

async function reopenReturnedContractForFeishu(
  client: Client,
  row: OrderRow,
  input: { needLaborConfirmation: boolean; contractStatus: '已撤回' | '已变更' | '未下发'; supplierName: string; purchaserUnionId: string; purchaserName: string },
) {
  const recordId = row.feishu_record_id?.trim()
  if (!recordId) return
  const laborStatus = input.needLaborConfirmation ? '报价处理' : '审核通过'
  const supplierFields = {
    供应商: input.supplierName,
    修改供应商: input.supplierName,
    采购员: [{ id: input.purchaserUnionId, id_type: 'union_id', name: input.purchaserName || input.purchaserUnionId }],
  }
  const quoteAndLaborFields = JSON.stringify({
    ...supplierFields,
    确认工费状态: laborStatus,
    合同状态: input.contractStatus,
    合同导出时间: null,
  })
  const contractFields = JSON.stringify({
    ...supplierFields,
    合同状态: input.contractStatus,
    合同导出时间: null,
  })
  await client.query(
    `UPDATE production_quotes
        SET labor_status = $2,
            status = $2,
            contract_status = $3,
            supplier_name = $5,
            purchaser_union_id = $6,
            payload = jsonb_set(
              COALESCE(payload, '{}'::jsonb),
              '{fields}',
              COALESCE(payload->'fields', '{}'::jsonb) || $4::jsonb,
              true
            ),
            sync_status = 'pending'
      WHERE production_record_id = $1 AND deleted_at IS NULL`,
    [recordId, laborStatus, input.contractStatus, quoteAndLaborFields, input.supplierName, input.purchaserUnionId],
  )
  await client.query(
    `UPDATE labor_fee_confirmations
        SET status = $2,
            version = version + 1,
            urgent_at = NULL,
            snapshot = jsonb_set(
              COALESCE(snapshot, '{}'::jsonb),
              '{fields}',
              COALESCE(snapshot->'fields', '{}'::jsonb) || $3::jsonb,
              true
            ),
            sync_status = 'pending'
      WHERE production_quote_id IN (
              SELECT id FROM production_quotes
               WHERE production_record_id = $1 AND deleted_at IS NULL
            )
        AND deleted_at IS NULL`,
    [recordId, laborStatus, quoteAndLaborFields],
  )
  await client.query(
    `UPDATE supplier_contracts
        SET status = $3,
            version = version + 1,
            supplier_name = $4,
            owner_id = (SELECT id FROM users WHERE feishu_union_id = $5 AND is_active = true LIMIT 1),
            payload = jsonb_set(
              COALESCE(payload, '{}'::jsonb),
              '{fields}',
              COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb,
              true
            ),
            sync_status = 'pending'
      WHERE production_quote_id IN (
              SELECT id FROM production_quotes
               WHERE production_record_id = $1 AND deleted_at IS NULL
            )
        AND deleted_at IS NULL`,
    [recordId, contractFields, input.contractStatus, input.supplierName, input.purchaserUnionId],
  )
}

export async function confirmProductionSupplier(
  client: Client, row: OrderRow, payload: Record<string, unknown>,
  input: { supplier?: string; quoterUnionId?: string; needLaborConfirmation?: boolean; orderQuantity?: number | null },
  actorUnionId: string,
  finalFromCad = false,
) {
  const patch: Record<string, unknown> = {}
  const contractReturnPending = payload.contractReturnPending === true
  const contractReturnPreviouslyIssued = payload.contractReturnPreviouslyIssued === true
  if (productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null))
    && productionSupplierDetailsMissing(row.order_type, payload)) {
    throw Object.assign(new Error('production_order_supplier_details_required'), { statusCode: 400 })
  }
  assertProductionFollowerFieldsRequired(payload)
  if (!listProductionImages(row.id, payload.finalConfirmationImages, '最终确认图片').some(isProductionImageAttachment)) {
    throw Object.assign(new Error(finalFromCad ? 'production_order_final_confirmation_cad_required' : 'production_order_final_confirmation_images_required'), { statusCode: 400 })
  }
  const supplier = input.supplier?.trim() ?? ''
  const quoterUnionId = input.quoterUnionId?.trim() ?? ''
  if (!supplier) throw Object.assign(new Error('production_order_supplier_invalid'), { statusCode: 400 })
  if (!quoterUnionId) throw Object.assign(new Error('production_order_quoter_invalid'), { statusCode: 400 })
  const roster = await findSupplierRoster(client, supplier)
  if (!roster) throw Object.assign(new Error('production_order_supplier_invalid'), { statusCode: 400 })
  if (!roster.purchaserUnionId) throw Object.assign(new Error('production_order_purchaser_missing'), { statusCode: 400 })
  const quoter = await client.query(
    `SELECT 1 FROM users u
      WHERE u.feishu_union_id = $1 AND u.is_active = true AND u.feishu_union_id NOT LIKE 'ou_%' AND (
        EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                 WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'quoter')
        OR (u.feishu_union_id = $2 AND EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                 WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'super_admin'))
      ) LIMIT 1`,
    [quoterUnionId, actorUnionId],
  )
  if (!quoter.rows[0]) throw Object.assign(new Error('production_order_quoter_invalid'), { statusCode: 400 })
  if (typeof input.needLaborConfirmation !== 'boolean') {
    throw Object.assign(new Error('production_order_labor_confirmation_required'), { statusCode: 400 })
  }
  const returnContractStatus = contractReturnPending
    ? (input.needLaborConfirmation
        ? '已撤回'
        : (contractReturnPreviouslyIssued ? '已变更' : '未下发'))
    : undefined
  if (!input.needLaborConfirmation) {
    assertSkipLaborConfirmationAllowed({ material: row.material || (typeof payload.material === 'string' ? payload.material : null), supplier: roster.name })
  }
  payload.supplier = roster.name
  payload.quoterUnionId = quoterUnionId
  payload.purchaserUnionId = roster.purchaserUnionId
  payload.purchaserName = roster.purchaserName
  payload[SKIP_LABOR_CONFIRMATION_KEY] = !input.needLaborConfirmation
  if (input.orderQuantity != null) payload.orderQuantity = input.orderQuantity
  Object.assign(patch, productionUpdateFields({
    supplier: roster.name,
    quoterUnionId,
    orderQuantity: input.orderQuantity ?? null,
  }))
  if (row.feishu_record_id) {
    if (contractReturnPending) {
      await reopenReturnedContractForFeishu(client, row, {
        needLaborConfirmation: input.needLaborConfirmation,
        contractStatus: returnContractStatus ?? '未下发',
        supplierName: roster.name,
        purchaserUnionId: roster.purchaserUnionId,
        purchaserName: roster.purchaserName,
      })
    }
    await client.query(
      `UPDATE production_quotes
          SET purchaser_union_id = $2,
              supplier_name = $3
        WHERE production_record_id = $1 AND deleted_at IS NULL`,
      [row.feishu_record_id, roster.purchaserUnionId, roster.name],
    )
    if (!input.needLaborConfirmation) {
      await applySkipLaborConfirmationToQuotes(client, row.feishu_record_id)
    }
  } else {
    await ensureLocalLaborRecord(client, {
      order: {
        id: row.id,
        quoteId: row.quote_id,
        sku: typeof payload.sku === 'string' ? payload.sku : null,
        orderType: row.order_type,
        handlerUnionId: row.handler_union_id,
        salespersonUnionId: row.salesperson_union_id,
        payload: { ...payload },
      },
      supplierName: roster.name,
      quoterUnionId,
      purchaserUnionId: roster.purchaserUnionId,
      purchaserName: roster.purchaserName,
      needLaborConfirmation: input.needLaborConfirmation,
      // Reopening the supplier step after a local labor return must reuse the
      // saved labor/contract fields. The initial confirmation has no existing
      // local chain, so applying this flag there is harmless.
      preserveSavedDrafts: payload.withdrawalPending === true || row.workflow_status === '待确认供应商',
      preserveLaborOnSkip: contractReturnPending,
      returnContractStatus,
    })
    delete payload.withdrawalPending
  }
  if (contractReturnPending) {
    delete payload.contractReturnPending
    delete payload.contractReturnedAt
    delete payload.contractReturnedBy
    delete payload.contractReturnPreviouslyIssued
  }
  return patch
}

export async function withdrawProductionSubmission(client: Client, row: SubmissionOrder, payload: Record<string, unknown>) {
  const patch: Record<string, unknown> = {}
  if (row.feishu_record_id != null || row.workflow_status !== '工费确认中' || row.contract_exported_at || row.contract_previously_issued) {
    throw Object.assign(new Error('production_order_withdrawal_not_allowed'), { statusCode: 409 })
  }
  const related = await client.query<{ id: string; labor_status: string | null; contract_status: string | null; effective_quoter_union_id: string | null; purchaser_union_id: string | null }>(
    `SELECT pq.id, pq.labor_status, pq.contract_status, pq.effective_quoter_union_id, pq.purchaser_union_id
       FROM production_quotes pq
      WHERE pq.production_order_id = $1 AND pq.deleted_at IS NULL
      ORDER BY pq.updated_at DESC, pq.id DESC
      LIMIT 2 FOR UPDATE`,
    [row.id],
  )
  if (related.rows.length !== 1 || related.rows[0]?.labor_status !== '报价处理' || ['已下发', '已变更'].includes(related.rows[0]?.contract_status ?? '')) {
    throw Object.assign(new Error('production_order_withdrawal_not_allowed'), { statusCode: 409 })
  }
  const quote = related.rows[0]!
  const laborRows = await client.query<{ id: string }>(
    `SELECT l.id
       FROM labor_fee_confirmations l
      WHERE l.production_quote_id = $1 AND l.deleted_at IS NULL
      ORDER BY l.id LIMIT 2 FOR UPDATE OF l`,
    [quote.id],
  )
  if (laborRows.rows.length !== 1) {
    throw Object.assign(new Error('production_order_withdrawal_not_allowed'), { statusCode: 409 })
  }
  await client.query(
    `UPDATE production_quotes
        SET labor_status = '退回跟单', status = '退回跟单',
            payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
              COALESCE(payload->'fields', '{}'::jsonb) || '{"确认工费状态":"退回跟单"}'::jsonb, true)
      WHERE id = $1`,
    [quote.id],
  )
  if (laborRows.rows[0]) {
    await client.query(
      `UPDATE labor_fee_confirmations
          SET status = '退回跟单', version = version + 1, urgent_at = NULL,
              snapshot = jsonb_set(COALESCE(snapshot, '{}'::jsonb), '{fields}',
                COALESCE(snapshot->'fields', '{}'::jsonb) || '{"确认工费状态":"退回跟单"}'::jsonb, true)
        WHERE id = $1 AND deleted_at IS NULL`,
      [laborRows.rows[0].id],
    )
  }
  payload.withdrawalPending = true
  patch['确认工费状态'] = '退回跟单'
  return {
    patch,
    recipientUnionIds: [
      quote.effective_quoter_union_id || (typeof payload.quoterUnionId === 'string' ? payload.quoterUnionId : null),
    ],
  }
}
