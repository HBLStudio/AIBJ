const HIGH_PRIORITY_JOB_TYPES = [
  'feishu.production_order.create',
  'feishu.production_order.update',
  'feishu.quote.create',
  'feishu.quote.delete',
  'feishu.quote.product.update',
  'feishu.quote.description.update',
  'feishu.quote.status.update',
  'feishu.quote.save-record',
  'feishu.labor.save-record',
  'feishu.contract.save-record',
  'feishu.contract.export-record',
  'feishu.new_quote.update',
  'feishu.new_quote.create',
  'feishu.notification.quote.submit_review',
  'feishu.notification.quote.urgent',
  'feishu.notification.quote.comment',
  'feishu.notification.labor.comment',
  'feishu.notification.production.comment',
  'feishu.notification.labor.submit_review',
  'feishu.notification.labor.urgent',
  'feishu.notification.labor.order_created',
  'feishu.notification.labor.approve',
  'feishu.notification.labor.return',
  'feishu.notification.labor.return_to_follower',
  'feishu.notification.labor.supplier_contract',
  'feishu.notification.contract.status',
  'feishu.notification.production.text',
  'feishu.notification.quote.recognition_success',
  'feishu.notification.quote.status',
  'feishu.notification.quote.recognition_timeout',
  'feishu.notification.quote.pre_recognition',
  'feishu.pre_recognition.create',
  'feishu.notification.alert.aggregate.summary',
  'feishu.access_request.review_card',
  'feishu.access_request.grant',
  'feishu.access_request.notify_decision',
  'alert.aggregate.summary',
  'feishu.quote.comment.archive',
  'feishu.labor.comment.archive',
  'feishu.reference.write',
] as const

const SYNC_PRIORITY_JOB_TYPES = [
  'feishu.reference.sync',
  'feishu.pearl_price.sync',
  'feishu.quote.sync',
  'feishu.pre_recognition.sync',
  'feishu.new_quote.sync',
  'feishu.production_order.sync',
  'feishu.role.sync',
  'feishu.contact.sync',
  'quote.recognition.timeout',
] as const

const HIGH_PRIORITY_JOB_TYPE_SET = new Set<string>(HIGH_PRIORITY_JOB_TYPES)
const SYNC_PRIORITY_JOB_TYPE_SET = new Set<string>(SYNC_PRIORITY_JOB_TYPES)

function sqlStringList(types: readonly string[]) {
  return types.map((type) => `'${type.replaceAll("'", "''")}'`).join(', ')
}

export function jobLeasePriority(jobType: string) {
  if (HIGH_PRIORITY_JOB_TYPE_SET.has(jobType)) return 0
  if (SYNC_PRIORITY_JOB_TYPE_SET.has(jobType)) return 1
  return 2
}

export function recognizingInboundSyncSql() {
  return `job_type = 'feishu.quote.sync'
                  AND EXISTS (
                    SELECT 1
                      FROM quotes q
                     WHERE q.deleted_at IS NULL
                       AND q.feishu_record_id = payload->>'recordId'
                       AND q.payload #>> '{fields,识别状态}' = '识别中'
                  )`
}

export function jobLeasePrioritySql() {
  return `CASE
                  WHEN ${recognizingInboundSyncSql()} THEN -1
                  WHEN job_type IN (${sqlStringList(HIGH_PRIORITY_JOB_TYPES)}) THEN 0
                  WHEN job_type IN (${sqlStringList(SYNC_PRIORITY_JOB_TYPES)}) THEN 1
                  ELSE 2
                END`
}
