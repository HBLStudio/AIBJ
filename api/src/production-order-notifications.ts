import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { enqueueJob } from './job-enqueue.js'
import { writeNotification } from './notification-writer.js'
import type { ProductionAction } from '../../shared/production-order-workflow.js'

export function productionEntityUrl(config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>, id: string) {
  const base = (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
  return `${base}/production-orders/${encodeURIComponent(id)}`
}

const PRODUCTION_NOTIFY_JOB = 'feishu.notification.production.text'

type NotifyCopy = { title: string; body: string; recipient: 'follower' | 'salesperson' | 'quoter' | 'purchaser' }

export function productionProcurementNotifyCopy(orderType: string | null | undefined, needsMold = false): { title: string; body: string; roles: Array<'follower' | 'salesperson'> } | null {
  if (orderType === '样品') return { title: '样品待提交影像', body: '采购已下单，请跟进样品生产，并使用手机提交照片和视频。', roles: ['follower'] }
  if (orderType === '大货' && needsMold) return { title: '大货待提交模具影像', body: '采购已下单，请使用手机提交模具照片和视频。', roles: ['salesperson'] }
  if (orderType === '大货') return { title: '大货待提交影像', body: '采购已下单，请跟进大货生产，并使用手机提交照片和视频。', roles: ['follower'] }
  return null
}

export function shouldSendProductionNotification(
  recipientUnionId: string | null | undefined,
  actorUnionId?: string | null,
  allowSelf = false,
) {
  const recipient = recipientUnionId?.trim()
  if (!recipient) return false
  return allowSelf || recipient !== actorUnionId?.trim()
}

export function productionNotifyCopy(action: ProductionAction, extra?: string, reason?: string, orderType?: string | null): NotifyCopy | null {
  const reasonText = reason?.trim() ? `\n原因：${reason.trim()}` : ''
  if (action === 'confirm_order') return { title: '有新生产单待处理', body: '已下单并分配给你，请按生产单当前流程处理。', recipient: 'follower' }
  if (action === 'submit_cad') return { title: 'CAD 图待确认', body: '跟单已提交或修改 CAD，请确认。', recipient: 'salesperson' }
  if (action === 'confirm_cad' && extra === '重画') return { title: '请重画 CAD', body: `业务要求重画 CAD。${reasonText}`, recipient: 'follower' }
  if (action === 'confirm_cad' && extra === '可生产') return { title: '待确认供应商', body: '业务已确认 CAD 可生产，请确认供应商和报价员。', recipient: 'follower' }
  if (action === 'confirm_cad' && extra === '作废') return { title: '请确认作废', body: `业务确认 CAD 作废。${reasonText}`, recipient: 'follower' }
  if (action === 'void') return { title: '请确认作废', body: `业务申请作废生产单。${reasonText}`, recipient: 'follower' }
  if (action === 'confirm_void') return { title: '生产单已作废', body: '跟单已确认作废，流程终止。', recipient: 'salesperson' }
  if (action === 'confirm_sample' && extra === '入库发货' && orderType === '大货') return { title: '大货流程已完成', body: '业务已确认大货入库发货，生产流程完成。', recipient: 'follower' }
  if (action === 'confirm_sample' && extra === '入库发货') return { title: '请处理发货', body: '业务确认样品入库发货。', recipient: 'follower' }
  if (action === 'confirm_sample' && extra === '确认做大货') return { title: '请下大货', body: '业务确认做大货，请填写大货数量、供应商和报价员。', recipient: 'follower' }
  if (action === 'confirm_sample' && extra === '重新做') return { title: '确认能否重新提供样品', body: '业务要求重新做样品。', recipient: 'follower' }
  if (action === 'confirm_remake' && extra === '可以重新提供样品') return { title: '跟单将重新提供样品', body: '跟单将重新提供样品，提交影像后再确认。', recipient: 'salesperson' }
  if (action === 'confirm_remake' && extra === '确认退货') return { title: '该单已退货', body: '本流程结束，请重新下单。', recipient: 'salesperson' }
  if (action === 'confirm_supplier' && extra === 'skip_labor') {
    return { title: '待合同下单', body: '跟单已确认供应商，无需确认工费，请合同下单。', recipient: 'purchaser' }
  }
  if (action === 'confirm_supplier') return { title: '待确认工费', body: '跟单已确认供应商，请确认工费。', recipient: 'quoter' }
  if (action === 'submit_sample_photos') return { title: '待确认产品', body: '产品影像已上传，请确认入库发货或重新制作。', recipient: 'salesperson' }
  return null
}

export async function notifyProductionAction(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    orderId: string
    action: ProductionAction
    extra?: string
    reason?: string
    actorUnionId?: string | null
  },
) {
  try {
    const row = await pool.query<{
      salesperson_union_id: string | null
      order_type: string | null
      handler_union_id: string | null
      payload_handler: string | null
      quoter_union_id: string | null
      purchaser_union_id: string | null
      skip_labor: string | null
    }>(
      `SELECT salesperson_union_id, handler_union_id, order_type,
              NULLIF(payload->>'handlerId', '') AS payload_handler,
              NULLIF(payload->>'quoterUnionId', '') AS quoter_union_id,
              NULLIF(payload->>'purchaserUnionId', '') AS purchaser_union_id,
              payload->>'skipLaborConfirmation' AS skip_labor
         FROM production_orders WHERE id = $1 AND deleted_at IS NULL`,
      [input.orderId],
    )
    const order = row.rows[0]
    if (!order) return
    const extra = input.action === 'confirm_supplier' && order.skip_labor === 'true' ? 'skip_labor' : input.extra
    const copy = productionNotifyCopy(input.action, extra, input.reason, order.order_type)
    if (!copy) return
    const follower = order.handler_union_id || order.payload_handler
    const recipient = copy.recipient === 'follower'
      ? follower
      : copy.recipient === 'quoter'
        ? order.quoter_union_id
        : copy.recipient === 'purchaser'
          ? order.purchaser_union_id
          : order.salesperson_union_id
    await sendProductionTextNotification(pool, config, {
      orderId: input.orderId,
      recipientUnionId: recipient,
      actorUnionId: input.actorUnionId,
      allowSelf: input.action === 'confirm_order',
      notificationType: `production.${input.action}`,
      title: copy.title,
      body: copy.body,
      dedupeKey: `production.${input.action}:${input.orderId}:${input.extra ?? ''}:${Date.now()}`,
    })
  } catch {
    return
  }
}

async function sendProductionTextNotification(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    orderId: string
    recipientUnionId?: string | null
    actorUnionId?: string | null
    allowSelf?: boolean
    notificationType: string
    title: string
    body: string
    dedupeKey: string
  },
) {
  const recipient = input.recipientUnionId?.trim()
  if (!shouldSendProductionNotification(recipient, input.actorUnionId, input.allowSelf)) return
  const notificationId = await writeNotification(pool, {
    recipientUnionId: recipient,
    notificationType: input.notificationType,
    title: input.title,
    body: input.body,
    entityType: 'production_order',
    entityId: input.orderId,
    actionUrl: productionEntityUrl(config, input.orderId),
    deliveryChannel: 'feishu',
    dedupeKey: input.dedupeKey,
  })
  if (!notificationId) return
  await enqueueJob(pool, PRODUCTION_NOTIFY_JOB, { notificationId })
}

export async function notifyProductionCreated(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: { orderId: string; actorUnionId?: string | null },
) {
  const copy = productionNotifyCopy('confirm_order')
  if (!copy) return
  try {
    const row = await pool.query<{ handler_union_id: string | null; payload_handler: string | null }>(
      `SELECT handler_union_id, NULLIF(payload->>'handlerId', '') AS payload_handler
         FROM production_orders WHERE id = $1 AND deleted_at IS NULL`,
      [input.orderId],
    )
    const follower = row.rows[0]?.handler_union_id || row.rows[0]?.payload_handler
    await sendProductionTextNotification(pool, config, {
      orderId: input.orderId,
      recipientUnionId: follower,
      actorUnionId: input.actorUnionId,
      allowSelf: true,
      notificationType: 'production.confirm_order',
      title: copy.title,
      body: copy.body,
      dedupeKey: `production.assigned:${input.orderId}`,
    })
  } catch {
    return
  }
}

export async function notifyProductionProcurementOrdered(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: { productionRecordId: string | null | undefined; actorUnionId?: string | null },
) {
  const recordId = input.productionRecordId?.trim()
  if (!recordId) return
  try {
    const row = await pool.query<{
      id: string
      order_type: string | null
      salesperson_union_id: string | null
      handler_union_id: string | null
      payload_handler: string | null
      needs_mold: string | null
    }>(
      `SELECT id, order_type, salesperson_union_id, handler_union_id,
              NULLIF(payload->>'handlerId', '') AS payload_handler,
              payload->>'needsMold' AS needs_mold
         FROM production_orders
        WHERE deleted_at IS NULL AND (id::text = $1 OR feishu_record_id = $1)
        LIMIT 1`,
      [recordId],
    )
    const order = row.rows[0]
    if (!order) return
    const copy = productionProcurementNotifyCopy(order.order_type, order.needs_mold === 'true')
    if (!copy) return
    const follower = order.handler_union_id || order.payload_handler
    for (const role of copy.roles) {
      await sendProductionTextNotification(pool, config, {
        orderId: order.id,
        recipientUnionId: role === 'follower' ? follower : order.salesperson_union_id,
        actorUnionId: input.actorUnionId,
        notificationType: 'production.procurement_ordered',
        title: copy.title,
        body: copy.body,
        dedupeKey: `production.procurement_ordered:${order.id}:${role}`,
      })
    }
  } catch {
    return
  }
}
