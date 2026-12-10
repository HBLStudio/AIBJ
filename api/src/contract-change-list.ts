import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { formatNotificationTime } from './business-notification-card.js'
import { contractIssueStatusLabel, isContractAlreadyIssuedStatus, isContractInPurchaserScope } from './contract-change-notifications.js'
import { contractEntityUrl } from './contract-notifications.js'
import { enqueueJob } from './job-enqueue.js'
import { laborEntityUrl, loadActiveBossUnionIds } from './labor-notifications.js'
import { writeNotification } from './notification-writer.js'
import { productionEntityUrl } from './production-order-notifications.js'
import { loadExtraContractNotifyUnionIds, supplierMatchesExtraContractNotify } from './supplier-contract-extra-notify.js'

export type ChangeListItem = {
  fieldKey: string
  fieldLabel: string
  beforeText: string
  afterText: string
  sensitiveForSales?: boolean
}

type QueryClient = Pick<Pool, 'query'>

const PRODUCTION_NOTIFY_JOB = 'feishu.notification.production.text'
const MAX_VALUE_LENGTH = 160

export function shouldNotifyContractContentChange(status: string | null | undefined): boolean {
  const normalized = status?.trim() ?? ''
  return isContractAlreadyIssuedStatus(normalized) || normalized === '已撤回' || normalized === '撤回工费审核'
}

function clipText(value: string, max = MAX_VALUE_LENGTH) {
  const cleaned = value.replace(/\s+/g, ' ').trim()
  if (!cleaned) return '未填写'
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned
}

function normalizeText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) {
    return value.map((item) => normalizeText(item)).filter(Boolean).join('、')
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return normalizeText(record.text ?? record.name ?? record.value ?? '')
  }
  return String(value).trim()
}

function normalizeNumberText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const raw = String(value).trim()
  if (!raw) return ''
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? String(parsed) : raw
}

function formatMoneyText(value: unknown, prefix = '¥'): string {
  const text = normalizeNumberText(value)
  return text ? `${prefix}${text}` : '未填写'
}

function attachmentIdentity(item: unknown): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return ''
  const record = item as Record<string, unknown>
  return String(record.asset_id ?? record.file_token ?? record.url ?? record.name ?? '').trim()
}

function attachmentName(item: unknown): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return ''
  const record = item as Record<string, unknown>
  return String(record.name ?? record.original_name ?? '').trim()
}

function attachmentList(value: unknown): unknown[] {
  return Array.isArray(value) ? value.filter((item) => Boolean(attachmentIdentity(item))) : []
}

function attachmentSignature(items: unknown[]): string {
  return items.map((item) => attachmentIdentity(item)).join('|')
}

function formatAttachments(items: unknown[]): string {
  if (!items.length) return '未上传'
  const names = items.map(attachmentName).filter(Boolean).slice(0, 3)
  if (!names.length) return `${items.length} 张`
  const suffix = items.length > names.length ? ` 等共 ${items.length} 张` : ''
  return `${items.length} 张（${names.join('、')}${suffix ? '' : '）'}${suffix ? `）${suffix}` : ''}`
}

function payloadObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function productionOrderTypeText(orderType: string | null | undefined, payload: Record<string, unknown>): string {
  const direct = normalizeText(orderType)
  if (direct) return direct
  return normalizeText(payload.orderType)
}

function formatSalePrice(payload: Record<string, unknown>): string {
  const price = normalizeNumberText(payload.salePrice)
  if (!price) return ''
  const currency = normalizeText(payload.saleCurrency) || 'CNY'
  return `${price} ${currency}`
}

export function diffProductionContractChanges(
  before: { orderType?: string | null; payload: unknown },
  after: { orderType?: string | null; payload: unknown },
): ChangeListItem[] {
  const prev = payloadObject(before.payload)
  const next = payloadObject(after.payload)
  const items: ChangeListItem[] = []

  const pushText = (fieldKey: string, fieldLabel: string, prevRaw: unknown, nextRaw: unknown, sensitiveForSales = false) => {
    const prevVal = normalizeText(prevRaw)
    const nextVal = normalizeText(nextRaw)
    if (prevVal === nextVal) return
    items.push({
      fieldKey,
      fieldLabel,
      beforeText: clipText(prevVal),
      afterText: clipText(nextVal),
      ...(sensitiveForSales ? { sensitiveForSales: true } : {}),
    })
  }

  const pushNumber = (fieldKey: string, fieldLabel: string, prevRaw: unknown, nextRaw: unknown, unit = '') => {
    const prevVal = normalizeNumberText(prevRaw)
    const nextVal = normalizeNumberText(nextRaw)
    if (prevVal === nextVal) return
    items.push({
      fieldKey,
      fieldLabel,
      beforeText: prevVal ? `${prevVal}${unit}` : '未填写',
      afterText: nextVal ? `${nextVal}${unit}` : '未填写',
    })
  }

  const pushAttachment = (fieldKey: string, fieldLabel: string, prevRaw: unknown, nextRaw: unknown) => {
    const prevItems = attachmentList(prevRaw)
    const nextItems = attachmentList(nextRaw)
    if (attachmentSignature(prevItems) === attachmentSignature(nextItems)) return
    items.push({
      fieldKey,
      fieldLabel,
      beforeText: formatAttachments(prevItems),
      afterText: formatAttachments(nextItems),
    })
  }

  pushAttachment('productImages', '产品图', prev.productImages, next.productImages)
  pushText('mabangOrder', '马帮单号', prev.mabangOrder ?? payloadObject(prev.fields).马帮订单, next.mabangOrder ?? payloadObject(next.fields).马帮订单)
  pushAttachment('cadImages', 'CAD图', prev.cadImages, next.cadImages)
  pushAttachment('finalConfirmationImages', '最终确认图片', prev.finalConfirmationImages, next.finalConfirmationImages)
  pushText('followerSku', '跟单SKU', prev.followerSku ?? payloadObject(prev.fields)['SKU(跟单提供)'], next.followerSku ?? payloadObject(next.fields)['SKU(跟单提供)'])
  pushText('followerRequirements', '跟单生产要求', prev.followerRequirements ?? payloadObject(prev.fields)['生产要求（跟单填写）'], next.followerRequirements ?? payloadObject(next.fields)['生产要求（跟单填写）'])
  pushNumber('orderQuantity', '下单数量', prev.orderQuantity, next.orderQuantity)
  pushText('orderType', '订单类型', productionOrderTypeText(before.orderType, prev), productionOrderTypeText(after.orderType, next))
  pushText('supplier', '供应商', prev.supplier, next.supplier, true)
  pushText('salePrice', '售价（原币）', formatSalePrice(prev), formatSalePrice(next))
  pushNumber('customerVersionFee', '客户版费', prev.customerVersionFee, next.customerVersionFee, ' RMB')
  pushText('material', '材质', prev.material, next.material)
  pushText('style', '款式', prev.style, next.style)
  pushNumber('gramWeight', '克重', prev.gramWeight, next.gramWeight, 'g')
  pushNumber('castingWeight', '倒模重量', prev.castingWeight, next.castingWeight, 'g')
  pushText('remark', '业务备注', prev.remark, next.remark)

  return items
}

type DetailRowLike = {
  groupKey?: unknown
  auxiliaryInfo?: unknown
  unitPrice?: unknown
  quantity?: unknown
  subtotal?: unknown
  note?: unknown
  referenceBusinessId?: unknown
}

function formatSingleDetailRow(row: DetailRowLike): string {
  const parts: string[] = []
  const aux = normalizeText(row.auxiliaryInfo) || normalizeText(row.referenceBusinessId)
  if (aux) parts.push(aux)
  const unitPrice = normalizeNumberText(row.unitPrice)
  const quantity = normalizeNumberText(row.quantity)
  const subtotal = normalizeNumberText(row.subtotal)
  if (unitPrice || quantity || subtotal) {
    const expr = [unitPrice ? `单价${unitPrice}` : '', quantity ? `数量${quantity}` : '', subtotal ? `小计${subtotal}` : ''].filter(Boolean).join('/')
    parts.push(expr)
  }
  const note = normalizeText(row.note)
  if (note) parts.push(`备注:${note}`)
  return parts.join(' ') || '空项'
}

function groupDetailRows(rows: unknown): Map<string, string[]> {
  const grouped = new Map<string, string[]>()
  if (!Array.isArray(rows)) return grouped
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as DetailRowLike
    const key = normalizeText(row.groupKey) || '未分类明细'
    const list = grouped.get(key) ?? []
    list.push(formatSingleDetailRow(row))
    grouped.set(key, list)
  }
  return grouped
}

export function diffLaborDetailRowsChanges(
  beforeRows: unknown,
  afterRows: unknown,
  beforeSemiWeight?: unknown,
  afterSemiWeight?: unknown,
): ChangeListItem[] {
  const prevMap = groupDetailRows(beforeRows)
  const nextMap = groupDetailRows(afterRows)
  const keys = [...new Set([...prevMap.keys(), ...nextMap.keys()])]
  const items: ChangeListItem[] = []
  for (const key of keys) {
    const prevList = prevMap.get(key) ?? []
    const nextList = nextMap.get(key) ?? []
    const prevJoined = prevList.join('；')
    const nextJoined = nextList.join('；')
    if (prevJoined === nextJoined) continue
    items.push({
      fieldKey: `laborDetail:${key}`,
      fieldLabel: `工费明细（${key}）`,
      beforeText: clipText(prevJoined || '无'),
      afterText: clipText(nextJoined || '无'),
      sensitiveForSales: true,
    })
  }
  const prevWeight = normalizeNumberText(beforeSemiWeight)
  const nextWeight = normalizeNumberText(afterSemiWeight)
  if (prevWeight !== nextWeight) {
    items.push({
      fieldKey: 'semiFinishedWeight',
      fieldLabel: '半成品重量',
      beforeText: prevWeight ? `${prevWeight}g` : '未填写',
      afterText: nextWeight ? `${nextWeight}g` : '未填写',
      sensitiveForSales: true,
    })
  }
  return items
}

export function diffLaborFinalAmountChanges(
  before: { finalPrice?: string | number | null; finalPlateFee?: string | number | null; sampleFee?: string | number | null },
  after: { finalPrice?: string | number | null; finalPlateFee?: string | number | null; sampleFee?: string | number | null },
): ChangeListItem[] {
  const items: ChangeListItem[] = []
  const prevPrice = normalizeNumberText(before.finalPrice)
  const nextPrice = normalizeNumberText(after.finalPrice)
  if (prevPrice !== nextPrice) {
    items.push({
      fieldKey: 'finalPrice',
      fieldLabel: '最终价格',
      beforeText: formatMoneyText(prevPrice),
      afterText: formatMoneyText(nextPrice),
      sensitiveForSales: true,
    })
  }
  const prevPlate = normalizeNumberText(before.finalPlateFee)
  const nextPlate = normalizeNumberText(after.finalPlateFee)
  if (prevPlate !== nextPlate) {
    items.push({
      fieldKey: 'finalPlateFee',
      fieldLabel: '最终版费',
      beforeText: formatMoneyText(prevPlate),
      afterText: formatMoneyText(nextPlate),
      sensitiveForSales: true,
    })
  }
  const prevSample = normalizeNumberText(before.sampleFee)
  const nextSample = normalizeNumberText(after.sampleFee)
  if (prevSample !== nextSample) {
    items.push({
      fieldKey: 'sampleFee',
      fieldLabel: '样品费',
      beforeText: formatMoneyText(prevSample),
      afterText: formatMoneyText(nextSample),
      sensitiveForSales: true,
    })
  }
  return items
}

export function filterChangesForSales(changes: readonly ChangeListItem[]): ChangeListItem[] {
  return changes.filter((item) => !item.sensitiveForSales)
}

export function formatContractChangeListBody(input: {
  sourceLabel: string
  changes: readonly ChangeListItem[]
  operatorName: string
  actedAt: Date | string
  beforeContractStatus?: string | null
  afterContractStatus?: string | null
  forSales?: boolean
}): string {
  const lines: string[] = [
    `${input.sourceLabel}，变更清单（共 ${input.changes.length} 项）：`,
    ...input.changes.map((item, index) => `${index + 1}. ${item.fieldLabel}：${item.beforeText} → ${item.afterText}`),
    `操作人：${input.operatorName.trim() || '系统'}`,
    `操作时间（北京时间）：${formatNotificationTime(input.actedAt)}`,
  ]
  const beforeLabel = contractIssueStatusLabel(input.beforeContractStatus)
  const afterLabel = contractIssueStatusLabel(input.afterContractStatus)
  const contractChanged = Boolean(input.afterContractStatus && beforeLabel !== afterLabel)
  if (contractChanged && !input.forSales) {
    lines.push(`合同状态：${beforeLabel} → ${afterLabel}（待重新下发）`)
  }
  lines.push(
    input.forSales
      ? '下一步：请查看生产单最新资料并同步跟进客户确认。'
      : contractChanged
        ? '下一步：原合同已下发，当前已标记为「合同已变更（待重新下发）」，请采购员核对变更清单并重新导出 Excel 发送给供应商。'
        : '下一步：请核对本次变更清单；如关联合同已下发供应商，请采购员重新导出 Excel 发送给供应商。',
  )
  return lines.join('\n')
}

async function resolveOperatorName(client: QueryClient, operatorName: string | null | undefined, operatorUnionId: string | null | undefined): Promise<string> {
  if (operatorName?.trim()) return operatorName.trim()
  const unionId = operatorUnionId?.trim()
  if (!unionId) return '系统'
  try {
    const result = await client.query<{ name: string | null }>('SELECT name FROM users WHERE feishu_union_id = $1 LIMIT 1', [unionId])
    return result.rows[0]?.name?.trim() || '系统'
  } catch {
    return '系统'
  }
}

function cleanUnionIds(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    const id = raw?.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

async function dispatchCardNotification(
  client: QueryClient,
  input: {
    recipientUnionId: string
    actorUnionId?: string | null
    notificationType: 'production.contract_changed' | 'labor.contract_changed' | 'contract.status_changed'
    title: string
    body: string
    entityType: 'production_order' | 'labor_fee_confirmation' | 'supplier_contract'
    entityId: string
    actionUrl: string
    dedupeKey: string
  },
) {
  const notificationId = await writeNotification(client, {
    recipientUnionId: input.recipientUnionId,
    notificationType: input.notificationType,
    title: input.title,
    body: input.body,
    entityType: input.entityType,
    entityId: input.entityId,
    actionUrl: input.actionUrl,
    deliveryChannel: 'feishu',
    dedupeKey: input.dedupeKey,
    actorUnionId: input.actorUnionId,
  })
  if (!notificationId) return null
  const outbox = await client.query<{ id: string }>(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING id`,
    [
      PRODUCTION_NOTIFY_JOB,
      input.entityType,
      input.entityId,
      { notificationId },
      `${PRODUCTION_NOTIFY_JOB}:${notificationId}`,
    ],
  )
  await enqueueJob(client, PRODUCTION_NOTIFY_JOB, {
    notificationId,
    ...(outbox.rows[0]?.id ? { outboxId: outbox.rows[0].id } : {}),
  })
  return notificationId
}

async function resolveSupplierContractRouteId(
  client: QueryClient,
  input: { contractId?: string | null; productionQuoteId: string; fallback?: string | null },
) {
  const explicit = input.contractId?.trim()
  if (explicit) return explicit
  try {
    const result = await client.query<{ id: string }>(
      `SELECT id::text AS id
         FROM supplier_contracts
        WHERE production_quote_id = $1 AND deleted_at IS NULL
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [input.productionQuoteId],
    )
    const found = result.rows[0]?.id?.trim()
    if (found) return found
  } catch {
    // Fall back to the existing route key when the optional lookup is unavailable.
  }
  return input.fallback?.trim() || input.productionQuoteId
}

export async function enqueueProductionContractChangeNotifications(
  client: QueryClient,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    orderId: string
    changes: readonly ChangeListItem[]
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    actedAt?: Date | string
    eventKey: string
    salespersonUnionId?: string | null
    followerUnionId?: string | null
    quoterUnionId?: string | null
    beforePurchaserUnionId?: string | null
    afterPurchaserUnionId?: string | null
    beforeSupplierName?: string | null
    afterSupplierName?: string | null
    beforeContractStatus: string | null
    afterContractStatus?: string | null
  },
) {
  if (!input.changes.length || !shouldNotifyContractContentChange(input.beforeContractStatus)) return []
  const operatorName = await resolveOperatorName(client, input.operatorName, input.operatorUnionId)
  const actedAt = input.actedAt ?? new Date()
  const extraCc: string[] = []
  if (supplierMatchesExtraContractNotify(input.beforeSupplierName, input.afterSupplierName)) {
    try {
      extraCc.push(...await loadExtraContractNotifyUnionIds(client))
    } catch {
      // Extra CC lookup must not block primary notifications.
    }
  }
  const salesId = input.salespersonUnionId?.trim() || null
  const fullRecipients = cleanUnionIds([
    input.followerUnionId,
    input.quoterUnionId,
    input.beforePurchaserUnionId,
    input.afterPurchaserUnionId,
    ...extraCc,
    input.operatorUnionId && input.operatorUnionId.trim() !== salesId ? input.operatorUnionId : null,
  ])
  const fullRecipientSet = new Set(fullRecipients)
  const salesOnlyRecipient = salesId && !fullRecipientSet.has(salesId) ? salesId : null

  const contractChanged = Boolean(
    input.afterContractStatus && contractIssueStatusLabel(input.beforeContractStatus) !== contractIssueStatusLabel(input.afterContractStatus),
  )
  const fullTitle = contractChanged ? '生产单资料已变更（合同待重新下发）' : '生产单资料已变更'
  const salesTitle = '生产单资料已变更'
  const actionUrl = productionEntityUrl(config, input.orderId)
  const notificationIds: string[] = []

  const fullBody = formatContractChangeListBody({
    sourceLabel: '跟单已修改生产单合同相关资料',
    changes: input.changes,
    operatorName,
    actedAt,
    beforeContractStatus: input.beforeContractStatus,
    afterContractStatus: input.afterContractStatus,
    forSales: false,
  })
  for (const unionId of fullRecipients) {
    const id = await dispatchCardNotification(client, {
      recipientUnionId: unionId,
      actorUnionId: input.operatorUnionId,
      notificationType: 'production.contract_changed',
      title: fullTitle,
      body: fullBody,
      entityType: 'production_order',
      entityId: input.orderId,
      actionUrl,
      dedupeKey: `production.contract_changed:${input.orderId}:${input.eventKey}:${unionId}`,
    })
    if (id) notificationIds.push(id)
  }

  if (salesOnlyRecipient) {
    const salesChanges = filterChangesForSales(input.changes)
    if (salesChanges.length > 0) {
      const salesBody = formatContractChangeListBody({
        sourceLabel: '跟单已修改生产单资料',
        changes: salesChanges,
        operatorName,
        actedAt,
        forSales: true,
      })
      const id = await dispatchCardNotification(client, {
        recipientUnionId: salesOnlyRecipient,
        actorUnionId: input.operatorUnionId,
        notificationType: 'production.contract_changed',
        title: salesTitle,
        body: salesBody,
        entityType: 'production_order',
        entityId: input.orderId,
        actionUrl,
        dedupeKey: `production.contract_changed:${input.orderId}:${input.eventKey}:${salesOnlyRecipient}`,
      })
      if (id) notificationIds.push(id)
    }
  }

  return notificationIds
}

export async function enqueueLaborContractChangeNotifications(
  client: QueryClient,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    laborId: string
    productionQuoteId: string
    feishuRecordId?: string | null
    contractId?: string | null
    productionOrderId?: string | null
    sourceLabel: string
    changes: readonly ChangeListItem[]
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    actedAt?: Date | string
    eventKey: string
    quoterUnionId?: string | null
    followerUnionId?: string | null
    laborStatus?: string | null
    purchaserUnionIds?: Array<string | null | undefined>
    supplierNames?: Array<string | null | undefined>
    beforeContractStatus?: string | null
    afterContractStatus?: string | null
  },
) {
  if (!input.changes.length || !shouldNotifyContractContentChange(input.beforeContractStatus)) return []
  const operatorName = await resolveOperatorName(client, input.operatorName, input.operatorUnionId)
  const actedAt = input.actedAt ?? new Date()
  let bossUnionIds: string[] = []
  try {
    bossUnionIds = await loadActiveBossUnionIds(client as Pool)
  } catch {
    bossUnionIds = []
  }
  const extraCc: string[] = []
  if (supplierMatchesExtraContractNotify(...(input.supplierNames ?? []))) {
    try {
      extraCc.push(...await loadExtraContractNotifyUnionIds(client))
    } catch {
      // Extra CC lookup must not block primary notifications.
    }
  }
  const laborSideSet = new Set(cleanUnionIds([input.quoterUnionId, ...bossUnionIds, input.operatorUnionId]))
  const purchaserVisible = isContractInPurchaserScope(input.laborStatus, input.afterContractStatus ?? input.beforeContractStatus)
  const purchaserSet = new Set(purchaserVisible
    ? cleanUnionIds([...(input.purchaserUnionIds ?? []), ...extraCc])
    : [])
  const followerId = input.followerUnionId?.trim() || null
  // Never include pure salesperson; include quoter, boss, follower, purchaser, and operator self.
  const allRecipients = cleanUnionIds([
    input.quoterUnionId,
    ...bossUnionIds,
    followerId,
    ...purchaserSet,
    input.operatorUnionId,
  ])
  if (!allRecipients.length) return []

  const contractChanged = Boolean(
    input.afterContractStatus && contractIssueStatusLabel(input.beforeContractStatus) !== contractIssueStatusLabel(input.afterContractStatus),
  )
  const title = contractChanged ? '工费资料已变更（合同待重新下发）' : '工费资料已变更'
  const body = formatContractChangeListBody({
    sourceLabel: input.sourceLabel,
    changes: input.changes,
    operatorName,
    actedAt,
    beforeContractStatus: input.beforeContractStatus,
    afterContractStatus: input.afterContractStatus,
    forSales: false,
  })
  const laborRouteId = input.feishuRecordId?.trim() || input.laborId
  const laborUrl = laborEntityUrl(config, laborRouteId)
  const contractRouteId = purchaserSet.size
    ? await resolveSupplierContractRouteId(client, {
      contractId: input.contractId,
      productionQuoteId: input.productionQuoteId,
      fallback: input.feishuRecordId,
    })
    : null
  const contractUrl = contractRouteId ? contractEntityUrl(config, contractRouteId) : null
  const productionUrl = input.productionOrderId ? productionEntityUrl(config, input.productionOrderId) : laborUrl

  const notificationIds: string[] = []
  for (const unionId of allRecipients) {
    if (unionId === followerId && !input.productionOrderId) continue
    const route = laborSideSet.has(unionId)
      ? 'labor'
      : purchaserSet.has(unionId)
        ? 'contract'
        : unionId === followerId
          ? 'production'
          : 'labor'
    if (route === 'contract' && !contractUrl) continue
    const actionUrl = route === 'contract'
      ? contractUrl!
      : route === 'production'
        ? productionUrl
        : laborUrl
    const notificationType = route === 'contract'
      ? 'contract.status_changed'
      : route === 'production'
        ? 'production.contract_changed'
        : 'labor.contract_changed'
    const entityType = route === 'contract'
      ? 'supplier_contract'
      : route === 'production'
        ? 'production_order'
        : 'labor_fee_confirmation'
    const entityId = route === 'contract'
      ? contractRouteId!
      : route === 'production'
        ? input.productionOrderId!
        : input.laborId
    const id = await dispatchCardNotification(client, {
      recipientUnionId: unionId,
      actorUnionId: input.operatorUnionId,
      notificationType,
      title,
      body,
      entityType,
      entityId,
      actionUrl,
      dedupeKey: `${notificationType}:${input.laborId}:${input.eventKey}:${unionId}`,
    })
    if (id) notificationIds.push(id)
  }
  return notificationIds
}
