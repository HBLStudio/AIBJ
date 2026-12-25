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

export async function enqueueProductionWithdrawalNotifications(
  client: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: { orderId: string; eventId: string; actorUnionId: string; recipientUnionIds: Array<string | null | undefined>; reason: string },
) {
  const copy = productionNotifyCopy('withdraw_submission', undefined, input.reason)!
  const recipients = new Set(input.recipientUnionIds.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))
  for (const recipientUnionId of recipients) {
    await sendProductionTextNotification(client, config, {
      orderId: input.orderId, recipientUnionId, actorUnionId: input.actorUnionId,
      notificationType: 'production.withdraw_submission', title: copy.title, body: copy.body,
      requirePersisted: true,
      dedupeKey: `production.withdraw_submission:${input.orderId}:${input.eventId}:${recipientUnionId}`,
    })
  }
}

export async function notifyProductionCloseAction(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    orderId: string
    action: 'request_close' | 'approve_close' | 'reject_close'
    actorUnionId: string
    actorName?: string | null
    reason?: string | null
  },
) {
  try {
    const orderResult = await pool.query<{
      close_requested_by_union_id: string | null
      close_request_note: string | null
      close_review_note: string | null
    }>(
      `SELECT close_requested_by_union_id, close_request_note, close_review_note
         FROM production_orders WHERE id = $1 AND deleted_at IS NULL`,
      [input.orderId],
    )
    const order = orderResult.rows[0]
    if (!order) return new Error('production_order_notification_order_missing')
    let recipients: string[] = []
    let title = ''
    let body = ''
    if (input.action === 'request_close') {
      const reviewers = await pool.query<{ union_id: string }>(
        `SELECT DISTINCT u.feishu_union_id AS union_id
           FROM users u
           JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
           JOIN roles r ON r.id = ra.role_id AND r.code = 'production_closer'
          WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL AND u.feishu_union_id NOT LIKE 'ou_%'`,
      )
      recipients = reviewers.rows.map((row) => row.union_id)
      title = '生产单待审核结单'
      const requester = input.actorName?.trim() || '跟单员'
      body = `${requester}已为生产单提交结单申请。\n下一步：请核对生产单及关联工费、合同，选择通过或拒绝。`
      if (order.close_request_note?.trim() || input.reason?.trim()) body += `\n申请说明：${order.close_request_note?.trim() || input.reason?.trim()}`
    } else if (input.action === 'approve_close') {
      recipients = order.close_requested_by_union_id ? [order.close_requested_by_union_id] : []
      title = '生产单已结单'
      body = '结单申请已通过，生产流程已结束，关联工费和合同已归入结单视图。\n下一步：可查看详情核对结单结果。'
      const note = input.reason?.trim() || order.close_review_note?.trim()
      if (note) body += `\n审核意见：${note}`
    } else {
      recipients = order.close_requested_by_union_id ? [order.close_requested_by_union_id] : []
      title = '结单申请已拒绝'
      body = '结单申请未通过，生产流程保持原环节。\n下一步：请查看拒绝原因，按当前流程继续办理；资料完善后可重新申请结单。'
      const note = input.reason?.trim() || order.close_review_note?.trim()
      if (note) body += `\n拒绝原因：${note}`
    }
    const unique = new Set(recipients.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))
    if (!unique.size) return new Error('production_order_notification_recipient_missing')
    for (const recipientUnionId of unique) {
      await sendProductionTextNotification(pool, config, {
        orderId: input.orderId,
        recipientUnionId,
        actorUnionId: input.actorUnionId,
        notificationType: `production.${input.action}`,
        title,
        body,
        dedupeKey: `production.${input.action}:${input.orderId}:${Date.now()}:${recipientUnionId}`,
      })
    }
    return null
  } catch (error) {
    return error instanceof Error ? error : new Error('production_order_notification_failed')
  }
}

type NotifyCopy = { title: string; body: string; recipient: 'follower' | 'salesperson' | 'quoter' | 'purchaser' }

export function productionProcurementNotifyCopy(orderType: string | null | undefined, needsMold = false, needsProductImages = true): { title: string; body: string; roles: Array<'follower' | 'salesperson'> } | null {
  if (orderType !== '样品' && orderType !== '大货') return null
  if (orderType === '大货' && needsMold) return { title: '大货待提交版种影像', body: '供应商合同已下发，本次大货需要确认版种。\n下一步：请跟单使用手机提交版种照片（视频可选），提交后由业务确认版种。', roles: ['follower'] }
  if (!needsProductImages) {
    const product = orderType === '大货' ? '大货' : '样品'
    return { title: `${product}待直接入库`, body: `供应商合同已下发，本单无需提交产品影像。\n下一步：请跟进${product}生产，货品就绪后在生产数据中直接提交入库发货（无需上传影像）。`, roles: ['follower'] }
  }
  if (orderType === '样品') return { title: '样品待提交影像', body: '供应商合同已下发，流程进入样品影像提交。\n下一步：请跟进样品生产，产品就绪后使用手机提交照片（视频可选）。', roles: ['follower'] }
  return { title: '大货待提交影像', body: '供应商合同已下发，流程进入大货影像提交。\n下一步：请跟进大货生产，产品就绪后使用手机提交照片（视频可选）。', roles: ['follower'] }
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

export function productionNotifyCopy(action: ProductionAction, extra?: string, reason?: string, orderType?: string | null, workflowStatus?: string | null, needsProductImages = true): NotifyCopy | null {
  const product = orderType === '大货' ? '大货' : orderType === '样品' ? '样品' : '产品'
  const copy = (title: string, summary: string, next: string, recipient: NotifyCopy['recipient']): NotifyCopy => ({
    title, recipient, body: `${summary}\n下一步：${next}${reason?.trim() ? `\n原因：${reason.trim()}` : ''}`,
  })
  if (action === 'confirm_order') {
    const next = workflowStatus === '待提交CAD' ? '请上传CAD图并提交业务确认。'
      : workflowStatus === '待确认供应商' ? '请完善跟单 SKU 和生产要求，确认供应商、报价员及工费审核路径。'
        : '请打开生产单，按当前步骤处理。'
    return copy('生产单已分配给你', '你已被指派为该生产单的跟单员。', next, 'follower')
  }
  if (action === 'submit_cad') return copy('CAD图待确认', '跟单已提交CAD图，等待业务确认。', '请查看CAD图并选择可生产、退回重画或申请作废；退回或作废需填写原因。', 'salesperson')
  if (action === 'confirm_cad' && extra === '重画') return copy('CAD图已退回重画', '业务已退回CAD图，当前需重新提交。', '请根据原因修改CAD图，重新上传并提交业务确认。', 'follower')
  if (action === 'confirm_cad' && extra === '可生产') return copy('待确认供应商', '业务已确认CAD图可生产，流程进入供应商确认。', '请完善跟单 SKU 和生产要求，确认供应商、报价员及工费审核路径。', 'follower')
  if (action === 'void' && workflowStatus === '已作废') return copy('生产单已作废', '业务已确认作废生产单，流程已结束，无需跟单再次确认。', '可查看作废原因；已产生的工费和合同记录保留。', 'salesperson')
  if ((action === 'confirm_cad' && extra === '作废') || action === 'void') return copy('生产单待确认作废', '业务已申请作废生产单，等待跟单确认。', '请查看申请原因并确认是否作废；申请阶段尚未终止流程。', 'follower')
  if (action === 'confirm_void') return copy('生产单已作废', '跟单已确认作废，该生产流程已终止。', '可查看详情核对作废结果；本单无需继续处理。', 'salesperson')
  if (action === 'confirm_sample' && extra === '入库发货') return copy(`${product}流程已完成`, `业务已确认${product}入库发货，该生产流程已完成。`, '可查看详情核对处理结果；本单无需继续审批。', 'follower')
  if (action === 'confirm_sample' && extra === '确认做大货') return copy('样品已转大货，待确认供应商', '业务已确认做大货，系统已生成对应的大货生产单并带入下单数量。', '请打开大货生产单，完善跟单资料并确认供应商、报价员及工费审核路径。', 'follower')
  if (action === 'confirm_sample' && extra === '重新做') return copy(`待确认${product}能否重做`, `业务已要求重新制作${product}，等待跟单判断。`, '供应商可以返工时请选择「退回返工」。确定退货时，请选择「退货并终止」并填写原因。', 'follower')
  if (action === 'confirm_sample' && extra === '退回重交影像') return copy(`${product}影像已退回重交`, `业务确认${product}影像有误，已退回跟单重新提交。`, '请核对退回原因，重新使用手机上传正确的产品照片（视频可选），提交后由业务再次确认。', 'follower')
  if (action === 'confirm_remake' && extra === '可以重新提供样品') return copy(`${product}已安排重做`, '跟单已确认可以重新提供产品，流程进入新一轮办理。', needsProductImages ? '请等待跟单提交本轮照片（视频可选）后，再确认产品结果。' : '本单无需提交产品影像，请等待跟单直接确认入库发货。', 'salesperson')
  if (action === 'confirm_remake' && extra === '恢复返工') return copy('样品已恢复返工', '跟单已在原生产单恢复返工。', needsProductImages ? '请等待跟单重新提交样品照片，再确认样品。' : '本单无需提交产品影像，请等待跟单直接确认入库发货。', 'salesperson')
  if (action === 'confirm_remake' && extra === '确认退货') return copy('生产单已确认退货', '跟单已确认退货，该生产流程已终止。', '如供应商后来可以返工，请由本单跟单员打开原生产单恢复返工。', 'salesperson')
  if (action === 'confirm_supplier' && extra === 'skip_labor') return copy('待合同下单', '跟单已确认供应商，并选择直接合同下单；本次已跳过工费审核。', '请进入合同下单工作台，核对合同资料并下发供应商合同。', 'purchaser')
  if (action === 'confirm_supplier') return copy('工费待报价处理', '跟单已确认供应商，工费已进入报价处理。', '请进入工费审核工作台，完善工费后提交老板审核。', 'quoter')
  if (action === 'withdraw_submission') return copy('工费审核已撤回至待确认供应商', '跟单已撤回尚未提交老板审核的工费，流程已回到供应商确认。', '请暂停本轮工费处理；原工费审核记录保留，待跟单重新确认供应商、报价员和工费路径后继续处理。', 'quoter')
  if (action === 'return_to_step' && extra === '待指派跟单员') return copy('生产单待重新指派跟单', '跟单已退回生产单，原CAD图及本轮提交、确认信息已清空。', '请重新指派跟单员，由新跟单员重新上传并提交CAD图。', 'salesperson')
  if (action === 'submit_mold_photos') return copy('版种待业务确认', '版种照片已提交（视频可选），等待业务确认版种。', needsProductImages ? '请查看版种影像并确认版种；确认后由跟单采集产品照片（视频可选）。' : '请查看版种影像并确认版种；确认后由跟单直接办理大货入库，本单不需要提供产品影像。', 'salesperson')
  if (action === 'confirm_mold') return needsProductImages
    ? copy(`${product}待提交影像`, '业务已确认版种，流程进入产品影像提交。', '请跟进产品生产，产品就绪后使用手机提交照片（视频可选）。', 'follower')
    : copy('大货待直接入库', '业务已确认版种，本单不需要提供产品影像。', '请跟进大货生产，货品就绪后在生产数据中直接办理入库发货（无需上传影像）。', 'follower')
  if (action === 'submit_sample_photos') {
    if (!needsProductImages) {
      return copy(`${product}已直接入库完成`, `跟单已确认${product}直接入库发货，本单无需提交产品影像，该生产流程已完成。`, '可查看详情核对入库结果；本单无需继续审批。', 'salesperson')
    }
    const options = orderType === '大货' ? '入库发货或退回重交影像' : '入库发货、确认做大货或重新制作'
    return copy(`${product}待业务确认`, `${product}照片已提交（视频可选），等待业务确认${product}。`, `请查看影像资料并选择${options}。`, 'salesperson')
  }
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
      workflow_status: string | null
      skip_product_images: boolean | null
    }>(
      `SELECT salesperson_union_id, handler_union_id, order_type, workflow_status,
              NULLIF(payload->>'handlerId', '') AS payload_handler,
              NULLIF(payload->>'quoterUnionId', '') AS quoter_union_id,
              NULLIF(payload->>'purchaserUnionId', '') AS purchaser_union_id,
              CASE WHEN payload->>'skipLaborConfirmation' IN ('true', 'false') THEN payload->>'skipLaborConfirmation' WHEN payload->>'laborFlow' IN ('直接合同下单', '否') THEN 'true' ELSE 'false' END AS skip_labor,
              (payload->>'needsProductImages' = 'false') AS skip_product_images
         FROM production_orders WHERE id = $1 AND deleted_at IS NULL`,
      [input.orderId],
    )
    const order = row.rows[0]
    if (!order) return new Error('production_order_notification_order_missing')
    const extra = input.action === 'confirm_supplier' && order.skip_labor === 'true' ? 'skip_labor' : input.extra
    const copy = productionNotifyCopy(input.action, extra, input.reason, order.order_type, order.workflow_status, order.skip_product_images !== true)
    if (!copy) return null
    const follower = order.handler_union_id || order.payload_handler
    const recipients = [copy.recipient === 'follower'
        ? follower
        : copy.recipient === 'quoter'
          ? order.quoter_union_id
          : copy.recipient === 'purchaser'
            ? order.purchaser_union_id
            : order.salesperson_union_id]
    const recipientUnionIds = new Set(recipients.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))
    if (recipientUnionIds.size === 0) return new Error('production_order_notification_recipient_missing')
    for (const recipientUnionId of recipientUnionIds) {
      const notificationId = await sendProductionTextNotification(pool, config, {
        orderId: input.orderId,
        recipientUnionId,
        actorUnionId: input.actorUnionId,
        allowSelf: input.action === 'confirm_order',
        notificationType: `production.${input.action}`,
        title: copy.title,
        body: copy.body,
        dedupeKey: `production.${input.action}:${input.orderId}:${input.extra ?? ''}:${Date.now()}:${recipientUnionId}`,
      })
      if (!notificationId && shouldSendProductionNotification(recipientUnionId, input.actorUnionId, input.action === 'confirm_order')) {
        return new Error('production_order_notification_not_persisted')
      }
    }
    return null
  } catch (error) {
    return error instanceof Error ? error : new Error('production_order_notification_failed')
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
    requirePersisted?: boolean
  },
) {
  const recipient = input.recipientUnionId?.trim()
  if (!shouldSendProductionNotification(recipient, input.actorUnionId, input.allowSelf)) return null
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
    actorUnionId: input.actorUnionId,
  })
  if (!notificationId) {
    if (input.requirePersisted) throw new Error('production_order_notification_failed')
    return null
  }
  await enqueueJob(pool, PRODUCTION_NOTIFY_JOB, { notificationId })
  return notificationId
}

export async function notifyProductionCreated(
  pool: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: { orderId: string; actorUnionId?: string | null },
) {
  try {
    const row = await pool.query<{ handler_union_id: string | null; payload_handler: string | null; workflow_status: string | null }>(
      `SELECT handler_union_id, workflow_status, NULLIF(payload->>'handlerId', '') AS payload_handler
         FROM production_orders WHERE id = $1 AND deleted_at IS NULL`,
      [input.orderId],
    )
    const copy = productionNotifyCopy('confirm_order', undefined, undefined, undefined, row.rows[0]?.workflow_status)
    if (!copy) return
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
      skip_product_images: boolean | null
    }>(
      `SELECT id, order_type, salesperson_union_id, handler_union_id,
              NULLIF(payload->>'handlerId', '') AS payload_handler,
              payload->>'needsMold' AS needs_mold,
              (payload->>'needsProductImages' = 'false') AS skip_product_images
         FROM production_orders
        WHERE deleted_at IS NULL AND (id::text = $1 OR feishu_record_id = $1)
        LIMIT 1`,
      [recordId],
    )
    const order = row.rows[0]
    if (!order) return
    const copy = productionProcurementNotifyCopy(order.order_type, order.needs_mold === 'true', order.skip_product_images !== true)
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
