import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { DEFAULT_FEISHU_NOTIFICATION_TABLE_ID, DEFAULT_FEISHU_NOTIFICATION_TYPE_TABLE_ID } from '../../shared/config.js'
import { createBitableRecord, findBitableRecordByField, updateBitableRecord } from './feishu-base.js'
import { personUnionIdSql } from './quote-store-records.js'
import { notificationTestRecordSql, unscopedNotificationAlertSql } from './test-record-bypass-sql.js'


export const notificationTypeDefinitions: Record<string, { name: string; startRole: string; receiveRole: string; template: string; relatedRecordType?: string }> = {
  'quote.submit_review': { name: '报价提交审核', startRole: '业务员', receiveRole: '报价员', template: 'quote_review_card' },
  'quote.urgent': { name: '报价加急', startRole: '业务员', receiveRole: '报价员', template: 'quote_review_card' },
  'quote.approve': { name: '报价审核通过', startRole: '报价员', receiveRole: '业务员', template: 'quote_status' },
  'quote.return': { name: '报价退回业务', startRole: '报价员', receiveRole: '业务员', template: 'quote_status' },
  'quote.transfer': { name: '报价转交报价员', startRole: '报价员', receiveRole: '报价员', template: 'quote_review_card' },
  'quote.comment': { name: '报价评论提醒', startRole: '业务员', receiveRole: '报价员', template: 'quote_comment' },
  'labor.comment': { name: '工费评论提醒', startRole: '报价员', receiveRole: '报价员', template: 'text', relatedRecordType: '工费确认记录' },
  'labor.submit_review': { name: '工费提交审核', startRole: '报价员', receiveRole: '老板', template: 'labor_review_card', relatedRecordType: '工费确认记录' },
  'labor.urgent': { name: '工费加急', startRole: '报价员', receiveRole: '老板', template: 'labor_review_card', relatedRecordType: '工费确认记录' },
  'labor.order_created': { name: '确认工费下单', startRole: '跟单员', receiveRole: '报价员', template: 'labor_order_card', relatedRecordType: '工费确认记录' },
  'labor.approve': { name: '工费审核通过', startRole: '老板', receiveRole: '报价员', template: 'labor_approve_card', relatedRecordType: '工费确认记录' },
  'labor.return': { name: '工费退回报价', startRole: '老板', receiveRole: '报价员', template: 'labor_return_card', relatedRecordType: '工费确认记录' },
  'labor.return_to_follower': { name: '工费退回跟单', startRole: '报价员', receiveRole: '跟单员', template: 'labor_return_card', relatedRecordType: '工费确认记录' },
  'labor.supplier_contract': { name: '工费进入合同下单', startRole: '老板', receiveRole: '采购员', template: 'labor_contract_card', relatedRecordType: '工费确认记录' },
  'contract.status_changed': { name: '合同状态变更通知', startRole: '系统', receiveRole: '采购员', template: 'contract_change_card', relatedRecordType: '供应商合同' },
  'contract.voided': { name: '供应商合同作废通知', startRole: '跟单员', receiveRole: '采购员', template: 'contract_void_card', relatedRecordType: '供应商合同' },
  'contract.return_modification': { name: '合同退回修改通知', startRole: '跟单员', receiveRole: '采购员', template: 'contract_change_card', relatedRecordType: '供应商合同' },
  'labor.return_modification': { name: '工费退回跟单修改通知', startRole: '跟单员', receiveRole: '报价员', template: 'labor_return_card', relatedRecordType: '工费确认记录' },
  'labor.update_labor': { name: '合同发起更新工费通知', startRole: '采购员', receiveRole: '报价员', template: 'labor_return_card', relatedRecordType: '工费确认记录' },
  'quote.approved_updated': { name: '已通过报价已更新', startRole: '报价员', receiveRole: '业务员', template: 'quote_status' },
  'quote.recognition_success': { name: '报价识别成功', startRole: '系统', receiveRole: '业务员', template: 'quote_status' },
  'quote.pre_recognition': { name: '生产要求预识别完成', startRole: '系统', receiveRole: '业务员', template: 'text' },
  'quote.recognition_timeout': { name: '报价识别超时', startRole: '系统', receiveRole: '超级管理员', template: 'quote_status' },
  'alert.aggregate.summary': { name: '同类失败汇总', startRole: '系统', receiveRole: '超级管理员', template: 'quote_status' },
}


export type NotificationProjection = {
  testRecord?: boolean
  notificationId: string
  notificationType: string
  typeName: string
  startRole: string
  receiveRole: string
  template: string
  senderUnionId: string | null
  recipientUnionId: string
  entityType: string
  entityId: string
  content: string
  createdAt: Date | string
}


export async function ensureNotificationType(config: AppConfig, notificationType: string) {
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN || config.FEISHU_QUOTE_BASE_TOKEN
  const tableId = config.FEISHU_NOTIFICATION_TYPE_TABLE_ID ?? DEFAULT_FEISHU_NOTIFICATION_TYPE_TABLE_ID
  if (!baseToken) throw new Error('feishu_notification_base_not_configured')
  const definition = notificationTypeDefinitions[notificationType] ?? { name: notificationType, startRole: '超级管理员', receiveRole: '超级管理员', template: 'text' }
  const fields = {
    通知类型ID: notificationType,
    关联记录类型: definition.relatedRecordType ?? '珠宝报价记录',
    通知类型名称: definition.name,
    通知发起角色: [definition.startRole],
    通知接收角色: [definition.receiveRole],
    通知模板: definition.template,
  }
  const existing = await findBitableRecordByField(config, baseToken, tableId, '通知类型ID', notificationType)
  if (existing?.record_id) {
    await updateBitableRecord(config, baseToken, tableId, existing.record_id, fields)
    return existing.record_id
  }
  return (await createBitableRecord(config, baseToken, tableId, fields)).record_id
}


export async function syncNotificationTypesToFeishu(config: AppConfig) {
  for (const notificationType of Object.keys(notificationTypeDefinitions)) {
    await ensureNotificationType(config, notificationType)
  }
}


export async function loadNotificationProjection(pool: Pool, notificationId: string): Promise<NotificationProjection> {
  const result = await pool.query<{
    id: string; notification_type: string; recipient_union_id: string; body: string; entity_id: string; created_at: Date; dedupe_key: string | null;
    quote_payload: { fields?: Record<string, unknown> } | null; feishu_record_id: string | null; salesperson_union_id: string | null;
    labor_feishu_record_id: string | null; labor_quoter_union_id: string | null;
    test_record?: boolean;
  }>(
    `SELECT (${notificationTestRecordSql('n.entity_type', 'n.entity_id')}
              OR ${unscopedNotificationAlertSql('n')}) AS test_record,
            n.id, n.notification_type, n.recipient_union_id, n.body, n.entity_id, n.created_at, n.dedupe_key,
            q.payload AS quote_payload, q.feishu_record_id,
            salesperson.feishu_union_id AS salesperson_union_id,
            pq.feishu_record_id AS labor_feishu_record_id,
            labor_quoter.feishu_union_id AS labor_quoter_union_id
     FROM notifications n
     LEFT JOIN quotes q ON q.id = n.entity_id
     LEFT JOIN labor_fee_confirmations l ON l.id = n.entity_id
     LEFT JOIN production_quotes pq ON pq.id = l.production_quote_id
     LEFT JOIN users labor_quoter ON labor_quoter.feishu_union_id = pq.effective_quoter_union_id
     LEFT JOIN LATERAL (
       SELECT u.feishu_union_id
       FROM users u
       WHERE u.feishu_union_id = ${personUnionIdSql('业务员')}
          OR (
            u.name = q.payload #>> '{fields,业务员,0,name}'
            AND (SELECT COUNT(*) FROM users same_name WHERE same_name.name = u.name) = 1
          )
       ORDER BY (u.feishu_union_id = ${personUnionIdSql('业务员')}) DESC
       LIMIT 1
     ) salesperson ON true
     WHERE n.id = $1 AND n.delivery_channel = 'feishu'`, [notificationId],
  )
  const row = result.rows[0]
  if (!row) throw new Error('notification_not_found')
  const definition = notificationTypeDefinitions[row.notification_type] ?? { name: row.notification_type, startRole: '超级管理员', receiveRole: '超级管理员', template: 'text' }
  const isLabor = row.notification_type.startsWith('labor.')
  let senderUnionId = isLabor ? row.labor_quoter_union_id : row.salesperson_union_id
  let startRole = definition.startRole
  if (row.notification_type === 'quote.comment' && row.dedupe_key) {
    const commentId = row.dedupe_key.split(':')[1]
    if (commentId) {
      const comment = await pool.query<{ author_union_id: string; author_name: string }>('SELECT author_union_id, author_name FROM quote_comments WHERE id = $1', [commentId])
      senderUnionId = comment.rows[0]?.author_union_id ?? senderUnionId
      if (senderUnionId && senderUnionId !== row.salesperson_union_id) startRole = '报价员'
    }
  }
  if (row.notification_type === 'labor.comment' && row.dedupe_key) {
    const commentId = row.dedupe_key.split(':')[1]
    if (commentId) {
      const comment = await pool.query<{ author_union_id: string }>('SELECT author_union_id FROM labor_comments WHERE id = $1', [commentId])
      senderUnionId = comment.rows[0]?.author_union_id ?? senderUnionId
    }
  }
  if (row.notification_type === 'labor.order_created') senderUnionId = null
  if (row.notification_type === 'labor.approve' || row.notification_type === 'labor.return' || row.notification_type === 'labor.return_to_follower' || row.notification_type === 'labor.update_labor' || row.notification_type === 'labor.supplier_contract') {
    const auditAction = row.notification_type === 'labor.supplier_contract' ? 'labor.approve' : row.notification_type
    const audit = await pool.query<{ union_id: string | null }>(
      `SELECT actor.feishu_union_id AS union_id
         FROM audit_logs a
         JOIN users actor ON actor.id = a.actor_id
        WHERE a.entity_type = 'labor_fee_confirmation' AND a.entity_id = $1 AND a.action = $2
        ORDER BY a.created_at DESC
        LIMIT 1`,
      [row.entity_id, auditAction],
    )
    senderUnionId = audit.rows[0]?.union_id ?? null
  }
  if (row.notification_type === 'quote.approved_updated') {
    const quoter = await pool.query<{ union_id: string | null }>(
      `SELECT COALESCE(
         q.payload #>> '{fields,报价员,0,union_id}',
         q.payload #>> '{fields,报价员,union_id}'
       ) AS union_id
         FROM quotes q
        WHERE q.id = $1
        LIMIT 1`,
      [row.entity_id],
    )
    senderUnionId = quoter.rows[0]?.union_id ?? senderUnionId
  }
  return {
    ...(row.test_record ? { testRecord: true } : {}),
    notificationId: row.id,
    notificationType: row.notification_type,
    typeName: definition.name,
    startRole,
    receiveRole: definition.receiveRole,
    template: definition.template,
    senderUnionId,
    recipientUnionId: row.recipient_union_id,
    entityType: definition.relatedRecordType ?? '珠宝报价记录',
    entityId: (isLabor ? row.labor_feishu_record_id : row.feishu_record_id) ?? row.entity_id,
    content: row.body,
    createdAt: row.created_at,
  }
}


export async function projectNotificationToFeishu(pool: Pool, config: AppConfig, notificationId: string) {
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN || config.FEISHU_QUOTE_BASE_TOKEN
  const tableId = config.FEISHU_NOTIFICATION_TABLE_ID ?? DEFAULT_FEISHU_NOTIFICATION_TABLE_ID
  if (!baseToken) throw new Error('feishu_notification_base_not_configured')
  const projection = await loadNotificationProjection(pool, notificationId)
  if (projection.testRecord) return null
  await ensureNotificationType(config, projection.notificationType)
  const fields = {
    通知记录ID: projection.notificationId,
    通知类型名称: projection.typeName,
    通知发起角色: projection.startRole,
    ...(projection.senderUnionId ? { 通知发起人: [{ id: projection.senderUnionId }] } : {}),
    通知接收角色: projection.receiveRole,
    通知接收人: [{ id: projection.recipientUnionId }],
    通知内容: projection.content,
    关联记录类型: projection.entityType,
    关联记录ID: projection.entityId,
    通知时间: new Date(projection.createdAt).getTime(),
  }
  const fieldsWithoutPeople = {
    通知记录ID: projection.notificationId,
    通知类型名称: projection.typeName,
    通知发起角色: projection.startRole,
    通知接收角色: projection.receiveRole,
    通知内容: projection.content,
    关联记录类型: projection.entityType,
    关联记录ID: projection.entityId,
    通知时间: new Date(projection.createdAt).getTime(),
  }
  const existing = await findBitableRecordByField(config, baseToken, tableId, '通知记录ID', notificationId)
  try {
    if (existing?.record_id) {
      await updateBitableRecord(config, baseToken, tableId, existing.record_id, fields)
      return existing.record_id
    }
    return (await createBitableRecord(config, baseToken, tableId, fields)).record_id
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'UserFieldConvFail') throw error
    if (existing?.record_id) {
      await updateBitableRecord(config, baseToken, tableId, existing.record_id, fieldsWithoutPeople)
      return existing.record_id
    }
    return (await createBitableRecord(config, baseToken, tableId, fieldsWithoutPeople)).record_id
  }
}
