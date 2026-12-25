import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits.js'
import { enqueueJob } from './job-enqueue.js'
import { writeNotification } from './notification-writer.js'
import { productionEntityUrl, shouldSendProductionNotification } from './production-order-notifications.js'
import { productionAssignmentSubmitted } from './production-order-access.js'
import { productionCurrentQuoteLateralSql } from './production-order-list-query.js'
import { listProductionImages } from './production-order-fields.js'

export type ProductionStateChangeType = 'pause' | 'resume' | 'void'
export type ProductionStateChangeStatus = 'pending_confirm' | 'confirmed' | 'direct_voided'

export type UploadedConfirmationImage = {
  filename: string
  mimetype: string
  filepath: string
}

export type PersistedConfirmationAttachment = {
  asset_id: string
  name: string
  content_type: string
  byte_size: number
}

export type ProductionStateChangeRecord = {
  id: string
  changeType: ProductionStateChangeType
  status: ProductionStateChangeStatus
  workflowStatusBefore: string | null
  requestedBy: { unionId: string; name: string | null }
  requestedAt: string
  requestReason: string | null
  confirmedBy: { unionId: string; name: string | null } | null
  confirmedAt: string | null
  confirmNote: string | null
  confirmationImages: Array<{ url: string; name: string; fileToken: string; contentType?: string }>
}

const MAX_CONFIRMATION_IMAGES = 10
const PRODUCTION_NOTIFY_JOB = 'feishu.notification.production.text'

function uploadError(message: string, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

export async function readProductionActionMultipart(request: FastifyRequest): Promise<{
  rawInput: unknown
  confirmationFiles: UploadedConfirmationImage[]
}> {
  let rawInput: unknown = {}
  const confirmationFiles: UploadedConfirmationImage[] = []
  let totalBytes = 0
  request.tmpUploads ??= []
  for await (const part of request.parts({ limits: { fileSize: Infinity, files: Infinity, parts: Infinity } })) {
    if (part.type === 'field') {
      if (part.fieldname === 'payload') {
        if (part.valueTruncated) throw uploadError('production_order_input_invalid', 400)
        try {
          rawInput = JSON.parse(String(part.value ?? '{}'))
        } catch {
          throw uploadError('production_order_input_invalid', 400)
        }
      }
      continue
    }
    if (part.fieldname !== 'confirmationImages') {
      throw uploadError('production_order_attachment_invalid', 400)
    }
    if (!part.mimetype.startsWith('image/')) {
      throw uploadError('production_order_supplier_screenshot_image_only', 415)
    }
    if (confirmationFiles.length >= MAX_CONFIRMATION_IMAGES) {
      throw uploadError('too_many_production_order_attachments', 413)
    }
    const filepath = path.join(os.tmpdir(), `aibj-state-confirm-${crypto.randomUUID()}`)
    const handle = await fs.open(filepath, 'wx')
    request.tmpUploads.push(filepath)
    let byteLength = 0
    try {
      for await (const chunk of part.file) {
        byteLength += chunk.length
        totalBytes += chunk.length
        if (byteLength > PRODUCTION_IMAGE_MAX_BYTES) throw uploadError('production_order_attachment_too_large', 413)
        if (totalBytes > PRODUCTION_IMAGE_MAX_BYTES) throw uploadError('production_order_attachment_total_too_large', 413)
        await handle.writeFile(chunk)
      }
    } finally {
      await handle.close()
    }
    if (byteLength === 0) throw uploadError('production_order_supplier_screenshot_required', 400)
    confirmationFiles.push({
      filename: part.filename || 'supplier-confirmation.png',
      mimetype: part.mimetype,
      filepath,
    })
  }
  return { rawInput, confirmationFiles }
}

export async function persistConfirmationImages(
  client: PoolClient,
  businessDataDir: string,
  orderId: string,
  files: UploadedConfirmationImage[],
): Promise<{ attachments: PersistedConfirmationAttachment[]; writtenPaths: string[] }> {
  const attachments: PersistedConfirmationAttachment[] = []
  const writtenPaths: string[] = []
  try {
    for (const file of files) {
      const assetId = crypto.randomUUID()
      const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'supplier-confirmation.png'
      const storagePath = path.posix.join('production-order-assets', orderId, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(businessDataDir, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      const buffer = await fs.readFile(file.filepath)
      await fs.writeFile(absolutePath, buffer, { flag: 'wx' })
      writtenPaths.push(absolutePath)
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'production_order')`,
        [assetId, storagePath, file.filename, file.mimetype, buffer.byteLength, sha256],
      )
      attachments.push({
        asset_id: assetId,
        name: file.filename,
        content_type: file.mimetype,
        byte_size: buffer.byteLength,
      })
    }
    return { attachments, writtenPaths }
  } catch (error) {
    await Promise.all(writtenPaths.map((p) => fs.unlink(p).catch(() => undefined)))
    throw error
  }
}

export async function recordStateChangeRequest(
  client: PoolClient,
  input: {
    orderId: string
    changeType: ProductionStateChangeType
    status: 'pending_confirm' | 'direct_voided'
    workflowStatusBefore: string | null
    actorUnionId: string
    actorName?: string | null
    reason?: string | null
    now: Date
  },
) {
  const result = await client.query<{ id: string }>(
    `INSERT INTO production_order_state_changes (
       production_order_id, change_type, status, workflow_status_before,
       requested_by_union_id, requested_by_name, requested_at, request_reason,
       confirmed_by_union_id, confirmed_by_name, confirmed_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $7)
     RETURNING id::text AS id`,
    [
      input.orderId,
      input.changeType,
      input.status,
      input.workflowStatusBefore,
      input.actorUnionId,
      input.actorName?.trim() || null,
      input.now,
      input.reason?.trim() || null,
      input.status === 'direct_voided' ? input.actorUnionId : null,
      input.status === 'direct_voided' ? (input.actorName?.trim() || null) : null,
      input.status === 'direct_voided' ? input.now : null,
    ],
  )
  return result.rows[0]?.id ?? null
}

export async function recordStateChangeConfirmation(
  client: PoolClient,
  input: {
    orderId: string
    changeType: ProductionStateChangeType
    workflowStatusBefore: string | null
    actorUnionId: string
    actorName?: string | null
    note?: string | null
    attachments: PersistedConfirmationAttachment[]
    now: Date
  },
) {
  const updated = await client.query<{ id: string }>(
    `WITH target AS (
       SELECT id
         FROM production_order_state_changes
        WHERE production_order_id = $1 AND change_type = $2 AND status = 'pending_confirm'
        ORDER BY requested_at DESC, id DESC
        LIMIT 1
        FOR UPDATE
     )
     UPDATE production_order_state_changes sc
        SET status = 'confirmed',
            confirmed_by_union_id = $3,
            confirmed_by_name = $4,
            confirmed_at = $5,
            confirm_note = $6,
            confirmation_attachments = $7::jsonb,
            updated_at = $5
       FROM target
      WHERE sc.id = target.id
      RETURNING sc.id::text AS id`,
    [
      input.orderId,
      input.changeType,
      input.actorUnionId,
      input.actorName?.trim() || null,
      input.now,
      input.note?.trim() || null,
      JSON.stringify(input.attachments),
    ],
  )
  if (updated.rows[0]?.id) return updated.rows[0].id
  // Legacy fallback: orders already in 待确认作废 before migration 152 have no pending row yet.
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO production_order_state_changes (
       production_order_id, change_type, status, workflow_status_before,
       requested_by_union_id, requested_by_name, requested_at,
       confirmed_by_union_id, confirmed_by_name, confirmed_at,
       confirm_note, confirmation_attachments, updated_at
     ) VALUES ($1, $2, 'confirmed', $3, $4, $5, $6, $4, $5, $6, $7, $8::jsonb, $6)
     RETURNING id::text AS id`,
    [
      input.orderId,
      input.changeType,
      input.workflowStatusBefore,
      input.actorUnionId,
      input.actorName?.trim() || null,
      input.now,
      input.note?.trim() || null,
      JSON.stringify(input.attachments),
    ],
  )
  return inserted.rows[0]?.id ?? null
}

export async function loadProductionStateChanges(
  pool: Pick<Pool, 'query'>,
  orderId: string,
): Promise<ProductionStateChangeRecord[]> {
  const result = await pool.query<{
    id: string
    change_type: ProductionStateChangeType
    status: ProductionStateChangeStatus
    workflow_status_before: string | null
    requested_by_union_id: string
    requested_by_name: string | null
    requested_user_name: string | null
    requested_at: string
    request_reason: string | null
    confirmed_by_union_id: string | null
    confirmed_by_name: string | null
    confirmed_user_name: string | null
    confirmed_at: string | null
    confirm_note: string | null
    confirmation_attachments: unknown
  }>(
    `SELECT sc.id::text AS id, sc.change_type, sc.status, sc.workflow_status_before,
            sc.requested_by_union_id, sc.requested_by_name, requester.name AS requested_user_name,
            sc.requested_at::text, sc.request_reason,
            sc.confirmed_by_union_id, sc.confirmed_by_name, confirmer.name AS confirmed_user_name,
            sc.confirmed_at::text, sc.confirm_note, sc.confirmation_attachments
       FROM production_order_state_changes sc
       LEFT JOIN users requester ON requester.feishu_union_id = sc.requested_by_union_id
       LEFT JOIN users confirmer ON confirmer.feishu_union_id = sc.confirmed_by_union_id
      WHERE sc.production_order_id = $1
      ORDER BY sc.requested_at DESC, sc.id DESC`,
    [orderId],
  )
  return result.rows.map((row) => ({
    id: row.id,
    changeType: row.change_type,
    status: row.status,
    workflowStatusBefore: row.workflow_status_before,
    requestedBy: {
      unionId: row.requested_by_union_id,
      name: row.requested_user_name || row.requested_by_name,
    },
    requestedAt: row.requested_at,
    requestReason: row.request_reason,
    confirmedBy: row.confirmed_by_union_id
      ? { unionId: row.confirmed_by_union_id, name: row.confirmed_user_name || row.confirmed_by_name }
      : null,
    confirmedAt: row.confirmed_at,
    confirmNote: row.confirm_note,
    confirmationImages: listProductionImages(orderId, row.confirmation_attachments, '供应商确认截图'),
  }))
}

async function resolveBossRecipientUnionIds(pool: Pick<Pool, 'query'>): Promise<string[]> {
  const named = await pool.query<{ feishu_union_id: string }>(
    `SELECT DISTINCT u.feishu_union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'boss'
      WHERE u.is_active = true AND u.name = '吴缺' AND u.feishu_union_id IS NOT NULL
        AND u.feishu_union_id NOT LIKE 'ou_%'`,
  )
  if (named.rows.length) return named.rows.map((row) => row.feishu_union_id)
  const fallback = await pool.query<{ feishu_union_id: string }>(
    `SELECT DISTINCT u.feishu_union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'boss'
      WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
        AND u.feishu_union_id NOT LIKE 'ou_%'`,
  )
  return fallback.rows.map((row) => row.feishu_union_id)
}

export type ProductionStateChangeNotifyAction =
  | 'request_pause'
  | 'confirm_pause'
  | 'request_resume'
  | 'confirm_resume'
  | 'void'
  | 'confirm_void'

export function productionStateChangeNotifyCopy(
  action: ProductionStateChangeNotifyAction,
  options: { directVoid?: boolean; actorName?: string | null; reason?: string | null; note?: string | null },
) {
  const actor = options.actorName?.trim() || (action.startsWith('confirm_') ? '跟单员' : '业务员')
  const reasonLine = options.reason?.trim() ? `\n说明/原因：${options.reason.trim()}` : ''
  const noteLine = options.note?.trim() ? `\n跟单备注：${options.note.trim()}` : ''
  if (action === 'request_pause') {
    return {
      title: '生产单申请暂停生产',
      body: `${actor}已发起「暂停生产」申请，原生产流程推进已锁定。${reasonLine}\n下一步：请跟单人员线下联系供应商确认已收到暂停通知，并在系统中上传供应商确认截图后提交。`,
      phase: 'request' as const,
    }
  }
  if (action === 'confirm_pause') {
    return {
      title: '生产单已暂停生产',
      body: `${actor}已上传供应商确认截图并提交，该生产单已正式暂停生产，本次变更流程结束。${noteLine}\n下一步：原生产流程已暂停锁定，后续如需恢复请由业务发起「启用生产」或「作废生产单」。`,
      phase: 'confirm' as const,
    }
  }
  if (action === 'request_resume') {
    return {
      title: '生产单申请启用生产',
      body: `${actor}已发起「启用生产」申请。${reasonLine}\n下一步：请跟单人员线下联系供应商确认已收到启用通知，并在系统中上传供应商确认截图后提交。`,
      phase: 'request' as const,
    }
  }
  if (action === 'confirm_resume') {
    return {
      title: '生产单已启用生产',
      body: `${actor}已上传供应商确认截图并提交，该生产单已恢复启用并回到原生产流程环节，本次变更流程结束。${noteLine}\n下一步：请按原流程环节继续推进生产办理。`,
      phase: 'confirm' as const,
    }
  }
  if (action === 'void' && options.directVoid) {
    return {
      title: '生产单已作废',
      body: `${actor}已直接作废生产单（尚未确认供应商，无需跟单上传确认截图），该生产流程已结束。${reasonLine}\n下一步：原单及历史记录保留在「已作废」视图中。`,
      phase: 'direct_void' as const,
    }
  }
  if (action === 'void') {
    return {
      title: '生产单申请作废',
      body: `${actor}已发起「作废生产单」申请。${reasonLine}\n下一步：请跟单人员线下联系供应商确认已收到作废通知，并在系统中上传供应商确认截图后提交。`,
      phase: 'request' as const,
    }
  }
  return {
    title: '生产单已作废',
    body: `${actor}已上传供应商确认截图并提交，该生产单已正式作废，生产流程已终止，本次变更流程结束。${noteLine}\n下一步：可在「已作废」视图查看详情与供应商确认截图；已产生的工费和合同记录保留。`,
    phase: 'confirm' as const,
  }
}

export async function notifyProductionStateChange(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    orderId: string
    action: ProductionStateChangeNotifyAction
    directVoid?: boolean
    actorUnionId?: string | null
    actorName?: string | null
    reason?: string | null
    note?: string | null
    eventId?: string | null
  },
) {
  try {
    const result = await pool.query<{
      salesperson_union_id: string | null
      handler_union_id: string | null
      payload_handler: string | null
      workflow_status: string | null
      quoter_union_id: string | null
      purchaser_union_id: string | null
    }>(
      `SELECT po.salesperson_union_id, po.handler_union_id, po.workflow_status,
              NULLIF(BTRIM(po.payload->>'handlerId'), '') AS payload_handler,
              COALESCE(current_pq.effective_quoter_union_id, NULLIF(BTRIM(po.payload->>'quoterUnionId'), '')) AS quoter_union_id,
              COALESCE(current_pq.purchaser_union_id, NULLIF(BTRIM(po.payload->>'purchaserUnionId'), '')) AS purchaser_union_id
         FROM production_orders po
         ${productionCurrentQuoteLateralSql('po')}
        WHERE po.id = $1 AND po.deleted_at IS NULL
        LIMIT 1`,
      [input.orderId],
    )
    const order = result.rows[0]
    if (!order) return new Error('production_order_notification_order_missing')
    const bossUnionIds = await resolveBossRecipientUnionIds(pool)
    const copy = productionStateChangeNotifyCopy(input.action, {
      directVoid: input.directVoid,
      actorName: input.actorName,
      reason: input.reason,
      note: input.note,
    })
    const followerCandidate = order.handler_union_id || order.payload_handler
    const submittedFollower = followerCandidate && productionAssignmentSubmitted(order.workflow_status, order.salesperson_union_id, followerCandidate)
      ? followerCandidate
      : null

    // Business initiates (request_pause / request_resume / void): notify follower, quoter, purchaser, boss.
    // Follower confirms (confirm_pause / confirm_resume / confirm_void): notify salesperson, quoter, purchaser, boss.
    const rawRecipients: Array<string | null | undefined> = copy.phase === 'confirm'
      ? [order.salesperson_union_id, order.quoter_union_id, order.purchaser_union_id, ...bossUnionIds]
      : [submittedFollower, order.quoter_union_id, order.purchaser_union_id, ...bossUnionIds]

    const uniqueRecipients = new Set(
      rawRecipients
        .map((id) => id?.trim())
        .filter((id): id is string => Boolean(id) && shouldSendProductionNotification(id, input.actorUnionId, false)),
    )
    const dedupeSuffix = input.eventId?.trim() || String(Date.now())
    for (const recipientUnionId of uniqueRecipients) {
      const notificationId = await writeNotification(pool, {
        recipientUnionId,
        notificationType: `production.${input.action}`,
        title: copy.title,
        body: copy.body,
        entityType: 'production_order',
        entityId: input.orderId,
        actionUrl: productionEntityUrl(config, input.orderId),
        deliveryChannel: 'feishu',
        dedupeKey: `production.${input.action}:${input.orderId}:${dedupeSuffix}:${recipientUnionId}`,
        actorUnionId: input.actorUnionId,
      })
      if (notificationId) {
        await enqueueJob(pool, PRODUCTION_NOTIFY_JOB, { notificationId })
      }
    }
    return null
  } catch (error) {
    return error instanceof Error ? error : new Error('production_order_notification_failed')
  }
}
