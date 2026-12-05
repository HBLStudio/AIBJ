import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { createBitableRecord, downloadQuoteImage, updateBitableRecord, uploadBitableFile } from './feishu-base.js'
import { readResponseBufferWithLimit } from './response-body.js'
import { quotePayloadFields } from './quote-payload.js'
import { enqueueIncreaseLaborNewQuoteAfterProductionSync } from './labor-increase.js'
import { stableFeishuCreateToken } from './feishu-create-token.js'

function payloadObject(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function isExcelNoQuoteProductionOrder(payload: unknown) {
  const origin = payloadObject(payload).origin
  return origin === 'design_dev' || origin === 'quoter'
}

export function isDesignDevProductionOrder(payload: unknown) {
  return isExcelNoQuoteProductionOrder(payload)
}

export function productionOrderQuoterAssigned(payload: unknown) {
  return payloadObject(payload).quoterAssigned === true
}

export function productionOrderCreateFields(input: {
  salespersonUnionId: string | null
  quoteFeishuRecordId: string | null
  payload: Record<string, unknown>
  sourceImages: Array<{ file_token: string }>
  cadImages?: Array<{ file_token: string }>
  finalConfirmationFromCad?: boolean
  customerLogos: Array<{ file_token: string }>
  dxfFiles: Array<{ file_token: string }>
  quoteDetails: unknown
  bossUnionId?: string | null
}) {
  const handlerId = typeof input.payload.handlerId === 'string' ? input.payload.handlerId : ''
  const excelNoQuote = isExcelNoQuoteProductionOrder(input.payload)
  const supplier = typeof input.payload.supplier === 'string' ? input.payload.supplier.trim() : ''
  return {
    业务员: input.salespersonUnionId ? [{ id: input.salespersonUnionId }] : undefined,
    报价ID: excelNoQuote ? undefined : input.quoteFeishuRecordId,
    来源: '新',
    跟单员: handlerId ? [{ id: handlerId }] : undefined,
    马帮订单: input.payload.mabangOrder,
    'SKU(业务提供)': input.payload.sku,
    ...(excelNoQuote ? { 'SKU(跟单提供)': input.payload.sku } : {}),
    产品图片: input.sourceImages,
    CAD图: input.cadImages?.length ? input.cadImages : undefined,
    最终确认图片: input.finalConfirmationFromCad && input.cadImages?.length ? input.cadImages : undefined,
    客户logo: input.customerLogos,
    镭射DXF文件: input.dxfFiles,
    '生产要求(业务填写)': input.payload.productionRequirements,
    ...(excelNoQuote ? { '生产要求（跟单填写）': input.payload.productionRequirements } : {}),
    订单类型: input.payload.orderType,
    紧急程度: input.payload.urgency,
    '下单\n数量': input.payload.orderQuantity,
    预计大货数量: input.payload.expectedQuantity,
    '售价（RMB）': input.payload.salePriceRmb ?? input.payload.salePrice,
    '收取客户的版费（RMB）': input.payload.customerVersionFee,
    报价格明细: input.payload.quoteDetails || input.quoteDetails,
    备注: input.payload.remark,
    供应商: excelNoQuote && supplier ? supplier : undefined,
    老板: input.bossUnionId ? [{ id: input.bossUnionId }] : undefined,
  }
}

export function productionOrderQuoterUpdateFields(unionId: string) {
  return { 报价员: [{ id: unionId }] }
}

async function markQuoterAssigned(pool: Pool, orderId: string) {
  await pool.query(
    `UPDATE production_orders SET payload = jsonb_set(payload, '{quoterAssigned}', 'true'::jsonb),
       sync_status = 'synced' WHERE id = $1 AND deleted_at IS NULL`,
    [orderId],
  )
}

const ATTACHMENT_UPDATE_FIELDS = ['CAD图', '最终确认图片', '样品实物图', '生产进度图', '产品图片', '客户logo', '镭射DXF文件'] as const

async function copyQuoteAttachmentToProduction(config: AppConfig, destinationBase: string, fileToken: string, name: unknown) {
  const response = await downloadQuoteImage(config, fileToken)
  return uploadBitableFile(config, {
    filename: typeof name === 'string' && name ? name : 'product-image',
    mimetype: response.headers.get('content-type') ?? 'application/octet-stream',
    buffer: await readResponseBufferWithLimit(response, 16 * 1024 * 1024),
  }, destinationBase, 'bitable_file')
}

export async function resolveProductionOrderUpdateFields(
  pool: Pool,
  config: AppConfig,
  fields: Record<string, unknown>,
) {
  const next = { ...fields }
  for (const key of ATTACHMENT_UPDATE_FIELDS) {
    if (!(key in next)) continue
    next[key] = key === '最终确认图片' && Array.isArray(fields.CAD图) && JSON.stringify(fields[key]) === JSON.stringify(fields.CAD图)
      ? next.CAD图 : await uploadProductionOrderAssets(pool, config, next[key])
  }
  return next
}

async function uploadProductionOrderAssets(pool: Pool, config: AppConfig, items: unknown) {
  const uploaded: Array<{ file_token: string }> = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue
    const image = item as Record<string, unknown>
    const fileToken = typeof image.file_token === 'string' ? image.file_token : typeof image.attachmentToken === 'string' ? image.attachmentToken : ''
    if (fileToken) {
      const base = config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN
      const token = image.inheritedQuoteCad === true && base && config.FEISHU_QUOTE_BASE_TOKEN !== base
        ? await copyQuoteAttachmentToProduction(config, base, fileToken, image.name) : fileToken
      uploaded.push({ file_token: token })
      continue
    }
    const assetId = typeof image.asset_id === 'string' ? image.asset_id : ''
    if (!assetId) continue
    const baseToken = config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN
    if (!baseToken) throw new Error('feishu_production_order_not_configured')
    const asset = await pool.query<{ storage_path: string; original_name: string; content_type: string | null }>(
      'SELECT storage_path, original_name, content_type FROM file_assets WHERE id = $1 AND deleted_at IS NULL',
      [assetId],
    )
    const file = asset.rows[0]
    if (!file) continue
    const token = await uploadBitableFile(
      config,
      {
        filename: file.original_name,
        mimetype: file.content_type ?? 'application/octet-stream',
        buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, file.storage_path)),
      },
      baseToken,
      'bitable_file',
    )
    uploaded.push({ file_token: token })
  }
  return uploaded
}

export async function updateProductionOrderInFeishu(
  pool: Pool,
  config: AppConfig,
  recordId: string,
  fields: Record<string, unknown>,
) {
  const baseToken = config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN
  const tableId = config.FEISHU_PRODUCTION_ORDER_TABLE_ID
  if (!baseToken || !tableId) throw new Error('feishu_production_order_not_configured')
  if (!Object.keys(fields).length) return
  const resolved = await resolveProductionOrderUpdateFields(pool, config, fields)
  await updateBitableRecord(config, baseToken, tableId, recordId, resolved)
  await pool.query(
    `UPDATE production_orders SET sync_status = 'synced' WHERE feishu_record_id = $1 AND deleted_at IS NULL`,
    [recordId],
  )
}

type ProductionSyncRow = {
  quote_id: string | null; quote_feishu_record_id: string | null; payload: Record<string, unknown>; feishu_record_id: string | null; sync_status: string;
  quote_payload: unknown; salesperson_union_id: string | null; create_method: string | null; deleted_at?: unknown;
}

async function loadProductionSyncRow(pool: Pool, orderId: string) {
  const result = await pool.query<ProductionSyncRow>(
    `SELECT p.quote_id, q.feishu_record_id AS quote_feishu_record_id, p.payload, p.feishu_record_id, p.sync_status, q.payload AS quote_payload,
            COALESCE(p.salesperson_union_id, NULLIF(BTRIM(p.payload ->> 'salespersonUnionId'), ''), owner.feishu_union_id, q.payload #>> '{fields,业务员,0,id}') AS salesperson_union_id,
            p.create_method, p.deleted_at
     FROM production_orders p
     LEFT JOIN quotes q ON q.id = p.quote_id
     LEFT JOIN users owner ON owner.id = q.owner_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`, [orderId],
  )
  const order = result.rows[0]
  if (!order || order.deleted_at) throw new Error('production_order_not_found')
  if (payloadObject(order.payload).increaseSyncTarget === 'local') throw new Error('local_labor_sync_forbidden')
  order.feishu_record_id = order.feishu_record_id?.trim() || null
  return order
}

async function reuseProductionRecord(pool: Pool, config: AppConfig, orderId: string, order: ProductionSyncRow) {
  const recordId = order.feishu_record_id!
  if (isExcelNoQuoteProductionOrder(order.payload) && !productionOrderQuoterAssigned(order.payload)) {
    if (!order.salesperson_union_id) throw new Error('design_dev_quoter_union_id_missing')
    await updateBitableRecord(config, config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN!, config.FEISHU_PRODUCTION_ORDER_TABLE_ID!,
      recordId, productionOrderQuoterUpdateFields(order.salesperson_union_id))
    await markQuoterAssigned(pool, orderId)
  }
  if (order.create_method === 'price_increase') {
    try {
      await enqueueIncreaseLaborNewQuoteAfterProductionSync(pool, orderId, recordId)
      const synced = await pool.query(
        `UPDATE production_orders SET sync_status = 'synced'
          WHERE id = $1 AND deleted_at IS NULL AND BTRIM(feishu_record_id) = $2`,
        [orderId, recordId],
      )
      if (synced.rowCount !== 1) throw new Error('production_order_sync_conflict')
    } catch (error) {
      await pool.query(
        `UPDATE production_orders SET sync_status = 'failed'
          WHERE id = $1 AND deleted_at IS NULL AND BTRIM(feishu_record_id) = $2`,
        [orderId, recordId],
      ).catch(() => undefined)
      throw error
    }
  }
  return recordId
}

function productionSyncSnapshot(order: ProductionSyncRow) {
  return JSON.stringify([order.payload, order.quote_payload, order.salesperson_union_id, order.quote_feishu_record_id, order.create_method])
}

export async function pushProductionOrderToFeishu(pool: Pool, config: AppConfig, orderId: string) {
  const baseToken = config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN
  const tableId = config.FEISHU_PRODUCTION_ORDER_TABLE_ID
  if (!baseToken || !tableId) throw new Error('feishu_production_order_not_configured')
  const order = await loadProductionSyncRow(pool, orderId)
  if (order.feishu_record_id) return reuseProductionRecord(pool, config, orderId, order)
  const fields = payloadObject(order.payload)
  const excelNoQuote = isExcelNoQuoteProductionOrder(fields)
  await pool.query("UPDATE production_orders SET sync_status = 'running' WHERE id = $1 AND deleted_at IS NULL", [orderId])
  const quoteFields = quotePayloadFields(order.quote_payload)
  const uploadedByAssetId = new Map<string, { file_token: string }>()
  const uploadAssets = async (items: unknown, sourceBaseToken = baseToken) => {
    const uploaded = [] as Array<{ file_token: string }>
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== 'object') continue
      const image = item as Record<string, unknown>
      const fileToken = typeof image.file_token === 'string' ? image.file_token : ''
      const attachmentBaseToken = image.inheritedQuoteCad === true ? config.FEISHU_QUOTE_BASE_TOKEN : sourceBaseToken
      if (fileToken && attachmentBaseToken === baseToken) { uploaded.push({ file_token: fileToken }); continue }
      if (fileToken) {
        const token = await copyQuoteAttachmentToProduction(config, baseToken, fileToken, image.name)
        uploaded.push({ file_token: token })
        continue
      }
      const assetId = typeof image.asset_id === 'string' ? image.asset_id : ''
      if (!assetId) continue
      const cached = uploadedByAssetId.get(assetId)
      if (cached) { uploaded.push(cached); continue }
      const asset = await pool.query<{ storage_path: string; original_name: string; content_type: string | null }>(
        'SELECT storage_path, original_name, content_type FROM file_assets WHERE id = $1 AND deleted_at IS NULL', [assetId],
      )
      const file = asset.rows[0]
      if (!file) continue
      const token = await uploadBitableFile(config, { filename: file.original_name, mimetype: file.content_type ?? 'application/octet-stream', buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, file.storage_path)) }, baseToken, 'bitable_file')
      const uploadedFile = { file_token: token }
      uploadedByAssetId.set(assetId, uploadedFile)
      uploaded.push(uploadedFile)
    }
    return uploaded
  }
  try {
    const sourceImages = await uploadAssets(fields.productImages, config.FEISHU_QUOTE_BASE_TOKEN)
    const cadImages = await uploadAssets(fields.cadImages)
    const customerLogos = await uploadAssets(fields.customerLogos)
    const dxfFiles = await uploadAssets(fields.dxfFiles)
    const boss = await pool.query<{ feishu_union_id: string }>(
      `SELECT u.feishu_union_id
         FROM users u
         JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
         JOIN roles r ON r.id = ra.role_id AND r.code = 'boss'
        WHERE u.is_active = true AND u.name = '吴缺' AND u.feishu_union_id IS NOT NULL
          AND u.feishu_union_id NOT LIKE 'ou_%'
        LIMIT 1`,
    )
    const latest = await loadProductionSyncRow(pool, orderId)
    if (latest.feishu_record_id) return reuseProductionRecord(pool, config, orderId, latest)
    if (productionSyncSnapshot(latest) !== productionSyncSnapshot(order)) throw new Error('production_order_sync_changed')
    const created = await createBitableRecord(config, baseToken, tableId, productionOrderCreateFields({
      salespersonUnionId: order.salesperson_union_id,
      quoteFeishuRecordId: order.quote_feishu_record_id,
      payload: fields,
      sourceImages,
      cadImages,
      finalConfirmationFromCad: order.create_method === 'quote_system' && Array.isArray(fields.finalConfirmationImages)
        && JSON.stringify(fields.finalConfirmationImages) === JSON.stringify(fields.cadImages),
      customerLogos,
      dxfFiles,
      quoteDetails: JSON.stringify(quoteFields),
      bossUnionId: boss.rows[0]?.feishu_union_id ?? null,
    }), stableFeishuCreateToken('production_order', orderId, baseToken, tableId))
    const recordId = created.record_id?.trim()
    if (!recordId) throw new Error('production_order_sync_record_id_missing')
    const attached = await pool.query(
      `UPDATE production_orders SET feishu_record_id = $2 WHERE id = $1 AND deleted_at IS NULL
         AND (NULLIF(BTRIM(feishu_record_id), '') IS NULL OR BTRIM(feishu_record_id) = $2)`,
      [orderId, recordId],
    )
    if (attached.rowCount !== 1) throw new Error('production_order_sync_conflict')
    if (excelNoQuote) {
      if (!order.salesperson_union_id) throw new Error('design_dev_quoter_union_id_missing')
      await updateBitableRecord(config, baseToken, tableId, recordId, productionOrderQuoterUpdateFields(order.salesperson_union_id))
      await markQuoterAssigned(pool, orderId)
    } else {
      await pool.query("UPDATE production_orders SET sync_status = 'synced' WHERE id = $1 AND deleted_at IS NULL", [orderId])
    }
    if (order.create_method === 'price_increase') {
      await enqueueIncreaseLaborNewQuoteAfterProductionSync(pool, orderId, recordId)
    }
    return recordId
  } catch (error) {
    await pool.query("UPDATE production_orders SET sync_status = 'failed' WHERE id = $1 AND deleted_at IS NULL", [orderId]).catch(() => undefined)
    throw error
  }
}
