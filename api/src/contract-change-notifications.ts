import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { buildBusinessNotificationCard, formatNotificationTime, type NotificationTone } from './business-notification-card.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { uniqueUnionIds } from './comment-notifications.js'
import { contractEntityUrl } from './contract-notifications.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { loadNotificationProductImage, notificationText, sendInteractiveMessage, uploadMessageImage } from './feishu-notifications.js'
import { enqueueJob } from './job-enqueue.js'
import { abbreviate, MAX_REQUIREMENTS_LENGTH } from './labor-notification-cards.js'
import { quotePayloadFields } from './quote-payload.js'
import { loadExtraContractNotifyUnionIds, supplierMatchesExtraContractNotify } from './supplier-contract-extra-notify.js'
import { suppressTestRecordDelivery, testRecordNotificationDeliverySql } from './test-record-notification-delivery.js'

export const CONTRACT_CHANGE_JOB_TYPE = 'feishu.notification.contract.status'
export const contractChangeNotificationTypes = ['contract.status_changed', 'contract.voided'] as const
export type ContractChangeNotificationType = (typeof contractChangeNotificationTypes)[number]

export type ContractFieldChangeSummary = {
  laborId: string
  productionQuoteId: string
  contractId?: string | null
  feishuRecordId?: string | null
  laborStatus: string | null
  beforeContractStatus: string | null
  afterContractStatus: string | null
  beforeSupplierName?: string | null
  afterSupplierName?: string | null
  beforePurchaserUnionId?: string | null
  afterPurchaserUnionId?: string | null
  beforeFinalPrice?: string | null
  afterFinalPrice?: string | null
  beforeFinalPlateFee?: string | null
  afterFinalPlateFee?: string | null
  beforeSampleFee?: string | null
  afterSampleFee?: string | null
  beforeRequirements?: string | null
  afterRequirements?: string | null
  auditId?: string | null
  actedAt: Date | string
  sourceAction: 'labor.fields.save' | 'labor.fields.batch_save' | 'contract.fields.save'
}

export function contractIssueStatusLabel(status: string | null | undefined): string {
  const normalized = status?.trim() ?? ''
  if (!normalized || normalized === '未下发' || normalized === '未下发供应商') return '未下发供应商'
  if (normalized === '已下发' || normalized === '已下发供应商') return '已下发供应商'
  if (normalized === '已变更' || normalized === '合同已变更') return '合同已变更'
  if (normalized === '已撤回' || normalized === '撤回工费审核') return '撤回工费审核'
  if (normalized === '已作废') return '已作废'
  return normalized
}

export function isContractAlreadyIssuedStatus(status: string | null | undefined): boolean {
  const normalized = status?.trim() ?? ''
  return normalized === '已下发' || normalized === '已下发供应商' || normalized === '已变更' || normalized === '合同已变更'
}

export function isContractInPurchaserScope(laborStatus: string | null | undefined, contractStatus: string | null | undefined): boolean {
  const labor = laborStatus?.trim() ?? ''
  if (labor === '审核通过') return true
  return contractStatus?.trim() === '已撤回'
}

function formatMoneyDisplay(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? ''
  return trimmed ? `¥${trimmed}` : '未填写'
}

function sameText(left: string | null | undefined, right: string | null | undefined): boolean {
  return (left?.trim() ?? '') === (right?.trim() ?? '')
}

export function describeContractFieldChanges(change: ContractFieldChangeSummary): string[] {
  const details: string[] = []
  if (!sameText(change.beforeFinalPrice, change.afterFinalPrice)) {
    details.push(`最终价格：${formatMoneyDisplay(change.beforeFinalPrice)} → ${formatMoneyDisplay(change.afterFinalPrice)}`)
  }
  if (!sameText(change.beforeFinalPlateFee, change.afterFinalPlateFee)) {
    details.push(`最终版费：${formatMoneyDisplay(change.beforeFinalPlateFee)} → ${formatMoneyDisplay(change.afterFinalPlateFee)}`)
  }
  if (!sameText(change.beforeSampleFee, change.afterSampleFee)) {
    details.push(`样品费：${formatMoneyDisplay(change.beforeSampleFee)} → ${formatMoneyDisplay(change.afterSampleFee)}`)
  }
  if (!sameText(change.beforeSupplierName, change.afterSupplierName)) {
    details.push(`供应商：${change.beforeSupplierName?.trim() || '未填写'} → ${change.afterSupplierName?.trim() || '未填写'}`)
  }
  if (change.beforeRequirements !== undefined && change.afterRequirements !== undefined
    && !sameText(change.beforeRequirements, change.afterRequirements)) {
    const nextText = abbreviate(change.afterRequirements?.trim() || '已清空', 80)
    details.push(`生产要求已更新（最新：${nextText}）`)
  }
  return details
}

export function formatContractChangeBody(input: {
  beforeStatus: string
  afterStatus: string
  operatorName: string
  actedAt: Date | string
  operationContent: string
  nextStep: string
}): string {
  const lines = [
    `变更前合同下发状态：${input.beforeStatus}`,
    `变更后合同状态：${input.afterStatus}`,
    `操作人：${input.operatorName.trim() || '系统'}`,
    `操作时间（北京时间）：${formatNotificationTime(input.actedAt)}`,
    `操作内容：${input.operationContent.trim()}`,
    `下一步：${input.nextStep.trim()}`,
  ]
  return lines.join('\n')
}

function laborDetailUrl(config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>, id: string) {
  const base = (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
  return `${base}/labor-fee/${encodeURIComponent(id)}`
}

export function parseContractChangeBody(body: string | null | undefined): {
  beforeStatus: string
  afterStatus: string
  operatorName: string
  actedAtText: string
  operationContent: string
  nextStep: string
} {
  const result = {
    beforeStatus: '',
    afterStatus: '',
    operatorName: '',
    actedAtText: '',
    operationContent: '',
    nextStep: '',
  }
  if (!body) return result
  const lines = body.split('\n')
  let activeKey: keyof typeof result | null = null
  const prefixes: Array<[string, keyof typeof result]> = [
    ['变更前合同下发状态：', 'beforeStatus'],
    ['变更后合同状态：', 'afterStatus'],
    ['操作人：', 'operatorName'],
    ['操作时间（北京时间）：', 'actedAtText'],
    ['操作内容：', 'operationContent'],
    ['下一步：', 'nextStep'],
  ]
  for (const line of lines) {
    const matched = prefixes.find(([prefix]) => line.startsWith(prefix))
    if (matched) {
      activeKey = matched[1]
      result[activeKey] = line.slice(matched[0].length).trim()
    } else if (activeKey && line.trim()) {
      result[activeKey] = result[activeKey] ? `${result[activeKey]}\n${line.trim()}` : line.trim()
    }
  }
  return result
}

export async function resolveContractPurchaserRecipients(
  pool: Pick<Pool, 'query'>,
  input: {
    purchaserUnionIds: Array<string | null | undefined>
    supplierNames: Array<string | null | undefined>
    operatorUnionId: string | null | undefined
  },
): Promise<string[]> {
  const candidates: Array<string | null | undefined> = [...input.purchaserUnionIds]
  if (supplierMatchesExtraContractNotify(...input.supplierNames)) {
    try {
      candidates.push(...await loadExtraContractNotifyUnionIds(pool))
    } catch {
      // Extra CC lookup must not block the primary purchaser notification.
    }
  }
  return uniqueUnionIds(candidates, input.operatorUnionId)
}

async function resolveContractEntity(
  pool: Pick<Pool, 'query'>,
  input: { contractId?: string | null; productionQuoteId?: string | null; laborId?: string | null },
): Promise<{ entityType: 'supplier_contract' | 'labor_fee_confirmation'; entityId: string; contractId: string | null } | null> {
  if (input.contractId?.trim()) {
    return { entityType: 'supplier_contract', entityId: input.contractId.trim(), contractId: input.contractId.trim() }
  }
  if (input.productionQuoteId?.trim()) {
    try {
      const result = await pool.query<{ id: string }>(
        `SELECT id::text AS id
           FROM supplier_contracts
          WHERE production_quote_id = $1 AND deleted_at IS NULL
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
        [input.productionQuoteId.trim()],
      )
      const found = result.rows[0]?.id?.trim()
      if (found) return { entityType: 'supplier_contract', entityId: found, contractId: found }
    } catch {
      // Fall through to labor entity if supplier_contracts lookup fails in degraded/mocked environments.
    }
  }
  if (input.laborId?.trim()) {
    return { entityType: 'labor_fee_confirmation', entityId: input.laborId.trim(), contractId: null }
  }
  return null
}

async function lookupOperatorName(
  pool: Pick<Pool, 'query'>,
  operatorName: string | null | undefined,
  operatorUnionId: string | null | undefined,
): Promise<string> {
  if (operatorName?.trim()) return operatorName.trim()
  const unionId = operatorUnionId?.trim()
  if (!unionId) return '系统'
  try {
    const result = await pool.query<{ name: string | null }>(
      `SELECT name FROM users WHERE feishu_union_id = $1 LIMIT 1`,
      [unionId],
    )
    return result.rows[0]?.name?.trim() || '系统'
  } catch {
    return '系统'
  }
}

export async function enqueueContractChangeNotifications(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    notificationType: ContractChangeNotificationType
    title: string
    beforeStatus: string | null | undefined
    afterStatus: string | null | undefined
    operationContent: string
    nextStep: string
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    actedAt?: Date | string
    purchaserUnionIds: Array<string | null | undefined>
    supplierNames: Array<string | null | undefined>
    contractId?: string | null
    productionQuoteId?: string | null
    laborId?: string | null
    feishuRecordId?: string | null
    eventKey: string
  },
) {
  const recipients = await resolveContractPurchaserRecipients(pool, {
    purchaserUnionIds: input.purchaserUnionIds,
    supplierNames: input.supplierNames,
    operatorUnionId: input.operatorUnionId,
  })
  if (!recipients.length) return []
  const entity = await resolveContractEntity(pool, {
    contractId: input.contractId,
    productionQuoteId: input.productionQuoteId,
    laborId: input.laborId,
  })
  if (!entity) return []
  const operatorName = await lookupOperatorName(pool, input.operatorName, input.operatorUnionId)
  const beforeLabel = contractIssueStatusLabel(input.beforeStatus)
  const afterLabel = contractIssueStatusLabel(input.afterStatus)
  const actedAt = input.actedAt ?? new Date()
  const body = formatContractChangeBody({
    beforeStatus: beforeLabel,
    afterStatus: afterLabel,
    operatorName,
    actedAt,
    operationContent: input.operationContent,
    nextStep: input.nextStep,
  })
  // Prefer the resolved contract record. A notification's source Feishu record
  // can point at the production quote or another linked record, which the
  // contract detail route cannot always open after the contract has changed.
  const routeKey = entity.contractId || input.feishuRecordId?.trim() || input.productionQuoteId?.trim() || entity.entityId
  const actionUrl = entity.entityType === 'supplier_contract'
    ? contractEntityUrl(config, routeKey)
    : laborDetailUrl(config, input.laborId?.trim() || entity.entityId)
  const notificationIds: string[] = []
  for (const unionId of recipients) {
    const dedupeKey = `${input.notificationType}:${entity.entityId}:${input.eventKey}:${unionId}`
    const notification = await pool.query<{ id: string }>(
      `INSERT INTO notifications
         (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key, actor_union_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'workflow', 'feishu', 'pending', $8, $9)
       ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
         SET title = EXCLUDED.title, body = EXCLUDED.body, entity_type = EXCLUDED.entity_type,
             entity_id = EXCLUDED.entity_id, action_url = EXCLUDED.action_url,
             actor_union_id = EXCLUDED.actor_union_id, read_at = NULL,
             feishu_status = 'pending', feishu_message_id = NULL
       RETURNING id`,
      [unionId, input.notificationType, input.title, body, entity.entityType, entity.entityId, actionUrl, dedupeKey, input.operatorUnionId?.trim() || null],
    )
    const notificationId = notification.rows[0]?.id
    if (!notificationId) continue
    const outbox = await pool.query<{ id: string }>(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
       RETURNING id`,
      [
        CONTRACT_CHANGE_JOB_TYPE,
        entity.entityType,
        entity.entityId,
        { notificationId, contractId: entity.contractId, laborId: input.laborId ?? null },
        `${CONTRACT_CHANGE_JOB_TYPE}:${notificationId}`,
      ],
    )
    await enqueueJob(pool, CONTRACT_CHANGE_JOB_TYPE, {
      notificationId,
      contractId: entity.contractId,
      laborId: input.laborId ?? null,
      outboxId: outbox.rows[0]?.id,
    })
    notificationIds.push(notificationId)
  }
  return notificationIds
}

export function shouldUseContractChangeForLaborApprove(
  beforeContractStatus: string | null | undefined,
  afterContractStatus: string | null | undefined,
): boolean {
  const before = beforeContractStatus?.trim() ?? ''
  const after = afterContractStatus?.trim() ?? ''
  return before === '已撤回' || before === '已下发' || before === '已变更' || after === '已变更'
}

export async function notifyLaborContractStatusChange(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    action: 'withdraw_approval' | 'update_labor' | 'approve'
    beforeContractStatus: string | null | undefined
    afterContractStatus: string | null | undefined
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    actedAt?: Date | string
    auditId?: string | null
    reason?: string | null
    laborId: string
    productionQuoteId?: string | null
    feishuRecordId?: string | null
    purchaserUnionId?: string | null
    supplierName?: string | null
  },
) {
  const beforeLabel = contractIssueStatusLabel(input.beforeContractStatus)
  const afterLabel = contractIssueStatusLabel(input.afterContractStatus)
  const reason = input.reason?.trim()
  const reasonSuffix = reason ? `；原因：${reason}` : ''
  const issuedBefore = isContractAlreadyIssuedStatus(input.beforeContractStatus)
  let title: string
  let operationContent: string
  let nextStep: string
  if (input.action === 'withdraw_approval') {
    title = issuedBefore ? '已下发合同的工费审核已撤回' : '合同工费审核已撤回'
    operationContent = `老板撤回工费审核通过，合同下发状态由「${beforeLabel}」变更为「${afterLabel}」${reasonSuffix}`
    nextStep = issuedBefore
      ? '原合同已下发供应商，请及时联系供应商暂缓或等待重新审核通过后再下发最新合同。'
      : '原合同尚未下发，请暂勿下发供应商，待工费重新审核通过后再处理。'
  } else if (input.action === 'update_labor') {
    title = issuedBefore ? '已下发合同发起更新工费' : '合同发起更新工费并撤回'
    operationContent = `采购员发起更新工费并撤回原审核结果，合同下发状态由「${beforeLabel}」变更为「${afterLabel}」${reasonSuffix}`
    nextStep = issuedBefore
      ? '原合同已下发供应商，当前工费正在重新确认，请及时通知供应商暂缓或等待最新合同下发。'
      : '当前工费正在重新确认，请暂勿下发供应商，待重新审核通过后再处理。'
  } else {
    const changed = afterLabel === '合同已变更'
    title = changed ? '合同已变更，待重新下发供应商' : '工费重新审核通过，合同待下发'
    operationContent = `老板重新审核通过工费，合同下发状态由「${beforeLabel}」变更为「${afterLabel}」${reasonSuffix}`
    nextStep = changed
      ? '原合同已下发且内容或金额已发生变更，请核对最新合同资料并重新下发供应商。'
      : '工费已重新审核通过，请核对最新合同资料并下发供应商。'
  }
  return enqueueContractChangeNotifications(pool, config, {
    notificationType: 'contract.status_changed',
    title,
    beforeStatus: input.beforeContractStatus,
    afterStatus: input.afterContractStatus,
    operationContent,
    nextStep,
    operatorUnionId: input.operatorUnionId,
    operatorName: input.operatorName,
    actedAt: input.actedAt,
    purchaserUnionIds: [input.purchaserUnionId],
    supplierNames: [input.supplierName],
    productionQuoteId: input.productionQuoteId,
    laborId: input.laborId,
    feishuRecordId: input.feishuRecordId,
    eventKey: `labor.${input.action}:${input.auditId?.trim() || `${input.laborId}:${Date.now()}`}`,
  })
}

export async function notifyContractFieldsChanged(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    change: ContractFieldChangeSummary | null | undefined
    operatorUnionId: string | null | undefined
    operatorName?: string | null
  },
) {
  const change = input.change
  if (!change) return []
  if (!isContractInPurchaserScope(change.laborStatus, change.beforeContractStatus)) return []
  const fieldChanges = describeContractFieldChanges(change)
  const beforeLabel = contractIssueStatusLabel(change.beforeContractStatus)
  const afterLabel = contractIssueStatusLabel(change.afterContractStatus)
  const statusChanged = beforeLabel !== afterLabel
  if (!statusChanged && !fieldChanges.length) return []
  const sourceLabel = change.sourceAction === 'contract.fields.save'
    ? '修改合同资料'
    : change.sourceAction === 'labor.fields.batch_save'
      ? '批量修改工费确认结果'
      : '修改工费资料'
  const detailText = fieldChanges.join('；')
  const statusText = statusChanged ? `，合同下发状态由「${beforeLabel}」变更为「${afterLabel}」` : ''
  const operationContent = detailText
    ? `${sourceLabel}（${detailText}）${statusText}`
    : `${sourceLabel}${statusText}`
  const issuedBefore = isContractAlreadyIssuedStatus(change.beforeContractStatus)
  const title = statusChanged
    ? '合同已变更，待核对并重新下发'
    : issuedBefore
      ? '已下发合同资料有更新'
      : '合同资料有更新'
  const nextStep = issuedBefore || afterLabel === '合同已变更'
    ? '原合同已下发供应商，请核对最新价格、要求或供应商信息，必要时重新下发供应商合同。'
    : '请核对最新合同资料后再下发供应商合同。'
  try {
    return await enqueueContractChangeNotifications(pool, config, {
      notificationType: 'contract.status_changed',
      title,
      beforeStatus: change.beforeContractStatus,
      afterStatus: change.afterContractStatus,
      operationContent,
      nextStep,
      operatorUnionId: input.operatorUnionId,
      operatorName: input.operatorName,
      actedAt: change.actedAt,
      purchaserUnionIds: [change.afterPurchaserUnionId, change.beforePurchaserUnionId],
      supplierNames: [change.afterSupplierName, change.beforeSupplierName],
      contractId: change.contractId,
      productionQuoteId: change.productionQuoteId,
      laborId: change.laborId,
      feishuRecordId: change.feishuRecordId,
      eventKey: `${change.sourceAction}:${change.auditId?.trim() || `${change.laborId}:${Date.now()}`}`,
    })
  } catch {
    return []
  }
}

export async function notifyProductionOrderContractVoided(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    orderId: string
    action: 'void' | 'confirm_void'
    operatorUnionId: string | null | undefined
    operatorName?: string | null
    reason?: string | null
    actedAt?: Date | string
  },
) {
  try {
    const linked = await pool.query<{
      contract_id: string
      production_quote_id: string
      labor_id: string | null
      feishu_record_id: string | null
      contract_status: string | null
      purchaser_union_id: string | null
      supplier_name: string | null
      void_confirmed_at: Date | string | null
      audit_id: string | null
      prior_void_reason: string | null
    }>(
      `SELECT c.id::text AS contract_id,
              pq.id::text AS production_quote_id,
              l.id::text AS labor_id,
              pq.feishu_record_id,
              pq.contract_status,
              pq.purchaser_union_id,
              pq.supplier_name,
              po.void_confirmed_at,
              latest_void.id AS audit_id,
              prior_request.reason AS prior_void_reason
         FROM production_orders po
         JOIN production_quotes pq
           ON pq.deleted_at IS NULL
          AND (pq.production_order_id = po.id
            OR (po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id))
         JOIN supplier_contracts c
           ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
         LEFT JOIN labor_fee_confirmations l
           ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
         LEFT JOIN LATERAL (
           SELECT a.id::text AS id
             FROM audit_logs a
            WHERE a.entity_type = 'production_order'
              AND a.entity_id = po.id
              AND a.action IN ('production_order.confirm_void', 'production_order.void')
            ORDER BY a.created_at DESC, a.id DESC
            LIMIT 1
         ) latest_void ON true
         LEFT JOIN LATERAL (
           SELECT NULLIF(BTRIM(a.after_value->>'reason'), '') AS reason
             FROM audit_logs a
            WHERE a.entity_type = 'production_order'
              AND a.entity_id = po.id
              AND a.action IN ('production_order.void', 'production_order.confirm_cad')
              AND NULLIF(BTRIM(a.after_value->>'reason'), '') IS NOT NULL
            ORDER BY a.created_at DESC, a.id DESC
            LIMIT 1
         ) prior_request ON true
        WHERE po.id = $1
          AND po.deleted_at IS NULL
          AND COALESCE(po.remake_result, '') <> '确认退货'
          AND (po.workflow_status = '已作废' OR po.void_status = '作废')
          AND (pq.labor_status = '审核通过' OR NULLIF(BTRIM(pq.contract_status), '') IN ('已下发', '已变更', '已撤回'))`,
      [input.orderId],
    )
    const notificationIds: string[] = []
    for (const contract of linked.rows) {
      const beforeLabel = contractIssueStatusLabel(contract.contract_status)
      const issuedBefore = isContractAlreadyIssuedStatus(contract.contract_status)
      const effectiveReason = input.reason?.trim() || contract.prior_void_reason?.trim() || ''
      const reasonSuffix = effectiveReason ? `；作废原因：${effectiveReason}` : ''
      const actionDesc = input.action === 'confirm_void'
        ? `跟单确认生产单作废，关联供应商合同状态由「${beforeLabel}」变更为「已作废」${reasonSuffix}`
        : `业务确认生产单作废，关联供应商合同状态由「${beforeLabel}」变更为「已作废」${reasonSuffix}`
      const nextStep = issuedBefore
        ? '该合同作废前已下发供应商，请立即通知供应商停止生产或取消订单。'
        : '该合同已作废，请勿下发供应商。'
      const ids = await enqueueContractChangeNotifications(pool, config, {
        notificationType: 'contract.voided',
        title: issuedBefore ? '已下发供应商合同已作废' : '供应商合同已作废',
        beforeStatus: contract.contract_status,
        afterStatus: '已作废',
        operationContent: actionDesc,
        nextStep,
        operatorUnionId: input.operatorUnionId,
        operatorName: input.operatorName,
        actedAt: input.actedAt ?? contract.void_confirmed_at ?? new Date(),
        purchaserUnionIds: [contract.purchaser_union_id],
        supplierNames: [contract.supplier_name],
        contractId: contract.contract_id,
        productionQuoteId: contract.production_quote_id,
        laborId: contract.labor_id,
        feishuRecordId: contract.feishu_record_id,
        eventKey: `production_order.${input.action}:${contract.audit_id || input.orderId}`,
      })
      notificationIds.push(...ids)
    }
    return notificationIds
  } catch {
    return []
  }
}

export function buildContractChangeCard(input: {
  notificationType: ContractChangeNotificationType
  title: string
  imageKey?: string | null
  recordLabel: string
  recordId: string
  sku: string
  supplier: string
  material: string
  style: string
  beforeStatus: string
  afterStatus: string
  operatorName: string
  actedAtText: string
  operationContent: string
  nextStep: string
  createdAt: Date | string
  actionUrl?: string | null
}) {
  const tone: NotificationTone = input.notificationType === 'contract.voided'
    ? 'danger'
    : input.afterStatus === '未下发供应商'
      ? 'info'
      : 'warning'
  const summaryLines = [
    input.notificationType === 'contract.voided'
      ? '关联供应商合同已作废，请采购员及时核对处理。'
      : '关联供应商合同状态或内容已变更，请采购员及时核对处理。',
    ...(input.nextStep.trim() ? [`下一步：${input.nextStep.trim()}`] : []),
  ]
  const fields = [
    { label: 'SKU', value: input.sku },
    { label: '供应商', value: input.supplier },
    { label: '材质 · 款式', value: [input.material, input.style].map((part) => part.trim()).filter(Boolean).join(' · ') },
    { label: '变更前合同下发状态', value: input.beforeStatus },
    { label: '变更后合同状态', value: input.afterStatus },
    { label: '操作人', value: input.operatorName },
    { label: '操作时间（北京时间）', value: input.actedAtText },
  ]
  return buildBusinessNotificationCard({
    title: input.title,
    scope: '合同下单',
    body: summaryLines.join('\n'),
    tone,
    imageKey: input.imageKey,
    fields,
    sections: [{ label: '操作内容', value: abbreviate(input.operationContent, MAX_REQUIREMENTS_LENGTH * 2) }],
    recordLabel: input.recordLabel,
    recordId: input.recordId,
    createdAt: input.createdAt,
    actionUrl: input.actionUrl,
    buttonLabel: '查看合同',
  })
}

type ContractChangeNotificationRow = {
  test_record_delivery_allowed?: boolean
  id: string
  notification_type: string
  title: string
  body: string | null
  entity_type: string | null
  entity_id: string | null
  recipient_union_id: string
  action_url: string | null
  feishu_message_id: string | null
  feishu_image_key: string | null
  created_at: Date | string
  actor_name: string | null
  business_id: string | null
  feishu_record_id: string | null
  source_base_token: string | null
  source_table_id: string | null
  supplier_name: string | null
  quote_payload: { fields?: Record<string, unknown> } | null
}

function isContractChangeType(value: string): value is ContractChangeNotificationType {
  return (contractChangeNotificationTypes as readonly string[]).includes(value)
}

export async function sendContractChangeNotification(pool: Pool, config: AppConfig, notificationId: string) {
  const result = await pool.query<ContractChangeNotificationRow>(
    `SELECT ${testRecordNotificationDeliverySql('n')} AS test_record_delivery_allowed,
            n.id, n.notification_type, n.title, n.body, n.entity_type, n.entity_id,
            n.recipient_union_id, n.action_url, n.feishu_message_id, n.feishu_image_key, n.created_at,
            actor.name AS actor_name,
            CASE n.entity_type
              WHEN 'supplier_contract' THEN ${businessRecordIdSql('contract', 'n.entity_id')}
              WHEN 'labor_fee_confirmation' THEN ${businessRecordIdSql('labor', 'n.entity_id')}
            END AS business_id,
            pq.feishu_record_id,
            pq.source_base_token,
            pq.source_table_id,
            COALESCE(NULLIF(BTRIM(pq.supplier_name), ''), NULLIF(BTRIM(c.supplier_name), '')) AS supplier_name,
            pq.payload AS quote_payload
       FROM notifications n
       LEFT JOIN users actor ON actor.feishu_union_id = n.actor_union_id
       LEFT JOIN supplier_contracts c ON n.entity_type = 'supplier_contract' AND c.id = n.entity_id
       LEFT JOIN labor_fee_confirmations l ON n.entity_type = 'labor_fee_confirmation' AND l.id = n.entity_id
       LEFT JOIN production_quotes pq ON pq.id = COALESCE(c.production_quote_id, l.production_quote_id)
      WHERE n.id = $1 AND n.notification_type = ANY($2::text[]) AND n.delivery_channel = 'feishu'`,
    [notificationId, [...contractChangeNotificationTypes]],
  )
  const notification = result.rows[0]
  if (!notification || !isContractChangeType(notification.notification_type)) throw new Error('notification_not_found')
  if (await suppressTestRecordDelivery(pool, notificationId, notification.test_record_delivery_allowed)) return null
  if (notification.feishu_message_id) return notification.feishu_message_id

  const fields = quotePayloadFields(notification.quote_payload)
  let imageKey = notification.feishu_image_key
  if (!imageKey) {
    try {
      const image = await loadNotificationProductImage(pool, config, fields, notification)
      if (image) {
        imageKey = await uploadMessageImage(config, image)
        await pool.query('UPDATE notifications SET feishu_image_key = $2 WHERE id = $1', [notificationId, imageKey])
      }
    } catch {
      imageKey = null
    }
  }
  const parsed = parseContractChangeBody(notification.body)
  const recordLabel = notification.entity_type === 'labor_fee_confirmation' ? '关联工费 ID' : '合同 ID'
  const recordId = notification.business_id || notification.entity_id || notificationId
  const fallbackRouteKey = notification.feishu_record_id || notification.entity_id || ''
  const actionUrl = notification.action_url || (fallbackRouteKey ? contractEntityUrl(config, fallbackRouteKey) : null)
  const card = buildContractChangeCard({
    notificationType: notification.notification_type,
    title: notification.title,
    imageKey,
    recordLabel,
    recordId,
    sku: notificationText(fields.SKU),
    supplier: notification.supplier_name?.trim() || notificationText(fields.修改供应商) || notificationText(fields.供应商),
    material: notificationText(fields.材质),
    style: notificationText(fields.款式),
    beforeStatus: parsed.beforeStatus || '未记录',
    afterStatus: parsed.afterStatus || (notification.notification_type === 'contract.voided' ? '已作废' : '未记录'),
    operatorName: parsed.operatorName || notification.actor_name?.trim() || '系统',
    actedAtText: parsed.actedAtText || formatNotificationTime(notification.created_at),
    operationContent: parsed.operationContent || notification.body?.trim() || notification.title,
    nextStep: parsed.nextStep,
    createdAt: notification.created_at,
    actionUrl,
  })
  const messageId = await sendInteractiveMessage(
    config,
    notification.recipient_union_id,
    card,
    feishuTextNotificationUuid(notification.notification_type, notificationId),
  )
  await pool.query(
    "UPDATE notifications SET feishu_status = 'sent', feishu_message_id = $2 WHERE id = $1",
    [notificationId, messageId],
  )
  return messageId
}
