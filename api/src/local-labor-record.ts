import type { PoolClient } from 'pg'
import { CONTRACT_WORKSPACE_ENTERED_AT_FIELD } from './labor-fields.js'
import { copyDesignSampleLaborDetails } from './design-sample-labor-match.js'
import { payloadFieldText } from './new-quote-fields.js'
import { matchLocalLaborSample } from './local-labor-sample.js'

type ProductionOrderInput = {
  id: string
  quoteId?: string | null
  sku: string | null
  orderType: string | null
  handlerUnionId: string | null
  salespersonUnionId: string | null
  payload: unknown
}

type LocalLaborInput = {
  order: ProductionOrderInput
  supplierName: string
  quoterUnionId: string
  purchaserUnionId: string | null
  purchaserName: string | null
  needLaborConfirmation: boolean
  preserveSavedDrafts?: boolean
  preserveLaborOnSkip?: boolean
  returnContractStatus?: '已撤回' | '已变更' | '未下发'
}

type LocalLaborChainRow = {
  id: string
  labor_id: string | null
  contract_id: string | null
  linked_quote_id?: string | null
  contract_status: string | null
  created_at: Date | string
  quote_payload?: unknown
  labor_snapshot?: unknown
  contract_payload?: unknown
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOrText(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return text(value)
}

function personField(unionId: string, name: string | null) {
  return [{ id: unionId, id_type: 'union_id', name: name || unionId }]
}

function localFields(input: LocalLaborInput, quoterName: string | null) {
  const payload = objectValue(input.order.payload)
  const payloadFields = objectValue(payload.fields)
  const productImages = Array.isArray(payload.productImages) ? payload.productImages : []
  const cadImages = Array.isArray(payload.cadImages) ? payload.cadImages : []
  const orderType = input.order.orderType || (Array.isArray(payload.orderType) ? text(payload.orderType[0]) : text(payload.orderType))
  const laborStatus = input.needLaborConfirmation ? '报价处理' : '审核通过'
  return {
    SKU: text(payload.followerSku) || text(payloadFields['SKU(跟单提供)']) || input.order.sku || text(payload.sku) || '',
    材质: text(payload.material) || '',
    款式: text(payload.style) || '',
    生产要求: text(payload.followerRequirements) || text(payloadFields['生产要求（跟单填写）']) || text(payload.productionRequirements) || '',
    供应商: input.supplierName,
    修改供应商: input.supplierName,
    数量: numberOrText(payload.orderQuantity) ?? '',
    下单数量: numberOrText(payload.orderQuantity) ?? '',
    订单类型: orderType ? [orderType] : [],
    产品图: productImages,
    CAD图: cadImages,
    ...(typeof payload.creationRole === 'string' ? { 建单身份: payload.creationRole } : {}),
    ...(payload.creationRole === 'design_dev' ? {
      设计开发上传: true, 克重: payload.gramWeight ?? '',
      包装图: Array.isArray(payload.packagingImages) ? payload.packagingImages : [],
    } : {}),
    ...(payload.creationRole === 'quoter' ? {
      倒模重量: payload.castingWeight ?? '',
      ...(payload.workflowEntry === 'labor' && payload.confirmedLaborFee !== null && payload.confirmedLaborFee !== undefined ? { 工费: payload.confirmedLaborFee } : {}),
    } : {}),
    业务备注: text(payload.remark) || '',
    跟单员: input.order.handlerUnionId ? personField(input.order.handlerUnionId, null) : [],
    业务员: input.order.salespersonUnionId ? personField(input.order.salespersonUnionId, null) : [],
    报价员: personField(input.quoterUnionId, quoterName),
    采购员: input.purchaserUnionId ? personField(input.purchaserUnionId, input.purchaserName) : [],
    确认工费状态: laborStatus,
    合同状态: '未下发',
  }
}

async function mergeDuplicateLocalLaborChains(
  client: Pick<PoolClient, 'query'>,
  orderId: string,
  primary: LocalLaborChainRow,
  duplicates: LocalLaborChainRow[],
) {
  if (!duplicates.length) return
  for (const duplicate of duplicates) {
    if (duplicate.labor_id) {
      await client.query(
        `UPDATE labor_fee_confirmations
            SET deleted_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [duplicate.labor_id],
      )
    }
    if (duplicate.contract_id) {
      await client.query(
        `UPDATE supplier_contracts
            SET deleted_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [duplicate.contract_id],
      )
    }
    await client.query(
      `UPDATE production_quotes
          SET deleted_at = now()
        WHERE id = $1 AND deleted_at IS NULL`,
      [duplicate.id],
    )
  }
  await client.query(
    `INSERT INTO audit_logs
      (action, entity_type, entity_id, before_value, after_value, source)
     VALUES ('local_labor.merge', 'production_order', $1, $2, $3, 'system')`,
    [
      orderId,
      JSON.stringify({
        primaryQuoteId: primary.id,
        duplicateQuoteIds: duplicates.map((row) => row.id),
        duplicateLaborIds: duplicates.map((row) => row.labor_id).filter(Boolean),
        duplicateContractIds: duplicates.map((row) => row.contract_id).filter(Boolean),
      }),
      JSON.stringify({ currentQuoteId: primary.id, mergedAt: new Date().toISOString() }),
    ],
  )
}

export async function ensureLocalLaborRecord(client: Pick<PoolClient, 'query'>, input: LocalLaborInput) {
  const returnContractStatus = input.returnContractStatus ?? '未下发'
  const quoter = await client.query<{ id: string; name: string | null }>(
    'SELECT id, name FROM users WHERE feishu_union_id = $1 AND is_active = true LIMIT 1',
    [input.quoterUnionId],
  )
  let fields: Record<string, unknown> = localFields(input, quoter.rows[0]?.name ?? null)
  if (input.returnContractStatus) fields.合同状态 = input.returnContractStatus
  const laborStatus = input.needLaborConfirmation ? '报价处理' : '审核通过'
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.order.id])
  const existing = await client.query<LocalLaborChainRow>(
    `SELECT pq.id, l.id AS labor_id, c.id AS contract_id, l.quote_id AS linked_quote_id,
            pq.contract_status, pq.created_at, pq.payload AS quote_payload,
            l.snapshot AS labor_snapshot, c.payload AS contract_payload
       FROM production_quotes pq
       LEFT JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
       LEFT JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
      WHERE pq.production_order_id = $1 AND pq.deleted_at IS NULL
        AND pq.source_base_token = 'local'
        AND pq.source_table_id = 'production_orders'
        AND pq.feishu_record_id IS NULL
      ORDER BY pq.created_at ASC, pq.id ASC
      FOR UPDATE OF pq`,
    [input.order.id],
  )
  const existingQuote = existing.rows[0]
  if (existingQuote) await mergeDuplicateLocalLaborChains(client, input.order.id, existingQuote, existing.rows.slice(1))
  const savedRelatedId = payloadFieldText(objectValue(objectValue(existingQuote?.quote_payload).fields).关联报价ID)?.trim()
    || payloadFieldText(objectValue(objectValue(existingQuote?.labor_snapshot).fields).关联报价ID)?.trim()
  const quoteLookupId = savedRelatedId || input.order.quoteId?.trim()
  const relatedQuote = quoteLookupId
    ? (await client.query<{ id: string; feishu_record_id: string | null }>(
      `SELECT id, feishu_record_id FROM quotes
        WHERE deleted_at IS NULL AND (id::text = $1 OR feishu_record_id = $1) LIMIT 1`,
      [quoteLookupId],
    )).rows[0]
    : undefined
  const linkedQuoteId = relatedQuote?.id ?? existingQuote?.linked_quote_id ?? null
  const relatedRecordId = savedRelatedId || relatedQuote?.feishu_record_id?.trim()
  const creationRole = objectValue(input.order.payload).creationRole
  let effectiveSupplierName = input.supplierName
  let contractFields: Record<string, unknown> | undefined
  const draftKeys = ['建单身份', '工费', '克重', '倒模重量', '包装图', '设计开发上传', '业务备注']
  const refreshedSubmissionKeys = ['SKU', '材质', '款式', '生产要求', '供应商', '修改供应商', '数量', '下单数量', '订单类型', '产品图', 'CAD图', '跟单员', '业务员', '报价员', '采购员', '确认工费状态', '合同状态']
  if (existingQuote && input.preserveSavedDrafts) {
    const savedQuoteFields = {
      ...objectValue(objectValue(existingQuote.quote_payload).fields),
      ...objectValue(objectValue(existingQuote.labor_snapshot).fields),
    }
    const freshFields = { ...fields }
    fields = { ...freshFields, ...savedQuoteFields }
    for (const key of refreshedSubmissionKeys) fields[key] = freshFields[key]
    const savedContractFields = objectValue(objectValue(existingQuote.contract_payload).fields)
    contractFields = { ...freshFields, ...savedQuoteFields, ...savedContractFields }
    for (const key of refreshedSubmissionKeys) contractFields[key] = freshFields[key]
  } else if (existingQuote && (creationRole === 'design_dev' || creationRole === 'quoter')) {
    const savedFields = {
      ...objectValue(objectValue(existingQuote.quote_payload).fields),
      ...objectValue(objectValue(existingQuote.labor_snapshot).fields),
    }
    for (const key of draftKeys) {
      if (Object.hasOwn(savedFields, key)) (fields as Record<string, unknown>)[key] = savedFields[key]
    }
  }
  contractFields ??= { ...fields }
  if (relatedRecordId) {
    fields.关联报价ID = relatedRecordId
    contractFields.关联报价ID = relatedRecordId
  }
  if (!input.needLaborConfirmation) {
    const enteredAt = Date.now()
    fields[CONTRACT_WORKSPACE_ENTERED_AT_FIELD] = enteredAt
    contractFields[CONTRACT_WORKSPACE_ENTERED_AT_FIELD] = enteredAt
  }
  let payload: Record<string, unknown> = {
    source: {
      origin: 'local_production_order', production_order_id: input.order.id,
      ...(objectValue(input.order.payload).workflowEntry === 'labor' ? { workflow_entry: 'labor' } : {}),
    },
    fields,
  }
  let productionQuoteId = existingQuote?.id
  let laborId = existingQuote?.labor_id ?? null
  if (productionQuoteId) {
    await client.query(
      `UPDATE production_quotes
          SET labor_status = $6,
              status = $6,
              contract_status = CASE WHEN $7::boolean THEN $8::text ELSE contract_status END,
              effective_quoter_union_id = $2,
              primary_quoter_union_id = $2,
              purchaser_union_id = $3,
              supplier_name = $4,
              payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', $5::jsonb, true)
        WHERE id = $1`,
      [productionQuoteId, input.quoterUnionId, input.purchaserUnionId, effectiveSupplierName, JSON.stringify(fields), laborStatus, input.preserveSavedDrafts === true, returnContractStatus],
    )
  } else {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO production_quotes
        (source_base_token, source_table_id, feishu_record_id, production_record_id, production_order_id,
         status, labor_type, labor_status, contract_status, primary_quoter_union_id,
         effective_quoter_union_id, purchaser_union_id, supplier_name, payload, sync_status)
       VALUES ('local', 'production_orders', NULL, NULL, $1,
         $6, '原始工费', $6, '未下发', $2,
         $2, $3, $4, $5, 'synced')
       RETURNING id`,
      [input.order.id, input.quoterUnionId, input.purchaserUnionId, effectiveSupplierName, JSON.stringify(payload), laborStatus],
    )
    productionQuoteId = inserted.rows[0]?.id
  }
  if (!productionQuoteId) throw new Error('local_labor_record_create_failed')
  const matched = !existingQuote ? await matchLocalLaborSample(client, {
    productionQuoteId, sku: fields.SKU as string, salespersonUnionId: input.order.salespersonUnionId,
    orderType: fields.订单类型, material: fields.材质 as string,
  }) : null
  const sampleMatch = matched?.match
  if (matched) {
    fields = matched.fields
    contractFields = { ...fields }
    payload = matched.payload
    effectiveSupplierName = matched.supplierName
  }

  if (input.needLaborConfirmation && !laborId) {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO labor_fee_confirmations
        (production_quote_id, status, owner_id, final_amount, final_price, snapshot, sync_status, quote_id)
       VALUES ($1, '报价处理', $2, $4, $5, $3, 'synced', $6)
       RETURNING id`,
      [productionQuoteId, quoter.rows[0]?.id ?? null, JSON.stringify({ fields }), sampleMatch?.finalAmount ?? null, sampleMatch?.finalPrice ?? null, linkedQuoteId],
    )
    laborId = inserted.rows[0]?.id ?? null
  } else if (input.needLaborConfirmation && laborId) {
    await client.query(
      `UPDATE labor_fee_confirmations
          SET status = '报价处理', snapshot = $2, owner_id = $3, quote_id = $4, version = version + 1,
              urgent_at = NULL, sync_status = 'synced'
        WHERE id = $1 AND deleted_at IS NULL`,
      [laborId, JSON.stringify({ fields }), quoter.rows[0]?.id ?? null, linkedQuoteId],
    )
  } else if (!input.needLaborConfirmation && laborId) {
    if (input.preserveLaborOnSkip) {
      // Returning a contract for modification and then choosing to skip labor
      // must not erase the labor detail that was already completed.
      await client.query(
        `UPDATE labor_fee_confirmations
            SET status = '审核通过', snapshot = $2, version = version + 1, urgent_at = NULL,
                sync_status = 'synced'
          WHERE id = $1 AND deleted_at IS NULL`,
        [laborId, JSON.stringify({ fields })],
      )
    } else {
      await client.query(
        `UPDATE labor_fee_confirmations
            SET status = '作废', deleted_at = now(), version = version + 1, urgent_at = NULL
          WHERE id = $1 AND deleted_at IS NULL`,
        [laborId],
      )
      laborId = null
    }
  }
  if (sampleMatch && productionQuoteId) {
    await client.query(
      'UPDATE production_quotes SET final_amount = COALESCE($2, final_amount) WHERE id = $1',
      [productionQuoteId, sampleMatch.finalAmount],
    )
    if (laborId) {
      await client.query(
        'UPDATE labor_fee_confirmations SET final_amount = COALESCE($2, final_amount), final_price = $3, final_plate_fee = $4 WHERE id = $1 AND deleted_at IS NULL',
        [laborId, sampleMatch.finalAmount, sampleMatch.finalPrice, sampleMatch.finalPlateFee],
      )
      await copyDesignSampleLaborDetails(client, laborId, sampleMatch)
    }
  }
  await client.query(
    `INSERT INTO supplier_contracts
      (production_quote_id, status, supplier_name, owner_id, payload, sync_status)
     VALUES ($1, CASE WHEN $5::boolean THEN $6::text ELSE '未下发' END, $2,
       (SELECT id FROM users WHERE feishu_union_id = $4 AND is_active = true LIMIT 1),
       $3, 'synced')
     ON CONFLICT (production_quote_id) WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL DO UPDATE
       SET status = CASE WHEN $5::boolean THEN $6::text ELSE EXCLUDED.status END,
           supplier_name = EXCLUDED.supplier_name, owner_id = EXCLUDED.owner_id,
           payload = EXCLUDED.payload, sync_status = 'synced'`,
    [productionQuoteId, effectiveSupplierName, JSON.stringify({ ...payload, fields: contractFields }), input.purchaserUnionId,
      input.preserveSavedDrafts === true, returnContractStatus],
  )
  return { productionQuoteId, laborId }
}
