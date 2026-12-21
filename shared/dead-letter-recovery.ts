import { isRetiredFeishuLogProjectionJob } from './retired-log-projections.js'

export const DEAD_LETTER_RECOMMENDATIONS = [
  'archive_or_ignore',
  'reconcile_external_record',
  'retry_after_release',
  'fix_bot_configuration',
  'fix_identity_data',
  'fix_base_field_mapping',
  'check_feishu_connection',
  'contact_sync_queued',
  'confirm_progress_receipt',
  'expire_progress_delivery',
  'manual_review',
] as const

export type DeadLetterRecommendation = (typeof DEAD_LETTER_RECOMMENDATIONS)[number]

export const DEAD_LETTER_RECOMMENDATION_LABELS: Record<DeadLetterRecommendation, string> = {
  archive_or_ignore: '历史失效记录，应归档不要重试',
  reconcile_external_record: '先核对飞书记录是否已创建',
  retry_after_release: '根因已修复，可以重试',
  fix_bot_configuration: '先在飞书开通机器人能力',
  fix_identity_data: '先在飞书人员表补齐 union_id 或修正人员标识',
  fix_base_field_mapping: '先核对方飞书单选字段选项',
  check_feishu_connection: '先确认服务器能连接飞书；当日提醒或通讯录同步可再重试',
  contact_sync_queued: '后续通讯录同步任务已排队，等待自动处理，不要重复重试',
  confirm_progress_receipt: '请先与飞书核对送达结果，不要直接补发',
  expire_progress_delivery: '汇总日期已过且从未尝试发送；安全重试只会标记过期，不会补发',
  manual_review: '请先核对失败原因再决定是否重试',
}

export function isDeadLetterRetryable(recommendation: DeadLetterRecommendation) {
  return recommendation === 'retry_after_release' || recommendation === 'manual_review' || recommendation === 'check_feishu_connection' || recommendation === 'expire_progress_delivery'
}

export function classifyDeadLetter(input: {
  jobType: string
  errorSummary: string | null | undefined
  quoteExists?: boolean
  outboxExists?: boolean
  recordId?: string | null
  progressSummaryDate?: string | null
  currentProgressDate?: string | null
  progressFirstSendAttempted?: boolean
  progressHasReceipt?: boolean
  progressDeliveryStatus?: string | null
  contactSyncQueued?: boolean
}): DeadLetterRecommendation {
  if (isRetiredFeishuLogProjectionJob(input.jobType)) return 'retry_after_release'
  const error = (input.errorSummary ?? '').toLowerCase()
  const recordId = input.recordId?.trim() || null
  if (input.jobType === 'production.progress.deliver' && error === 'progress_delivery_receipt_uncertain') return 'confirm_progress_receipt'
  if (input.jobType === 'production.progress.deliver' && input.progressSummaryDate && input.currentProgressDate
    && input.progressSummaryDate < input.currentProgressDate && input.progressFirstSendAttempted === false
    && input.progressHasReceipt === false && input.progressDeliveryStatus === 'pending') return 'expire_progress_delivery'
  if (input.jobType === 'feishu.contact.sync' && input.contactSyncQueued === true) return 'contact_sync_queued'
  if ((input.jobType === 'production.progress.deliver' || input.jobType === 'feishu.contact.sync') && error === 'feishu_dns_unavailable') return 'check_feishu_connection'
  if (input.jobType === 'feishu.quote.sync' && error.includes('recordidnotfound') && input.quoteExists === false && recordId) {
    return 'archive_or_ignore'
  }
  if (input.jobType === 'feishu.reference.sync' && error.includes('recordidnotfound') && recordId) {
    return 'archive_or_ignore'
  }
  if (input.jobType === 'feishu.production_order.sync' && error.includes('recordidnotfound') && recordId) {
    return 'archive_or_ignore'
  }
  if (input.quoteExists && error.includes('quote_feishu_record_missing') && (input.outboxExists === undefined || input.outboxExists)) {
    return 'reconcile_external_record'
  }
  if (input.jobType === 'feishu.reference.sync' && error.includes('reference_sync_revision_missing') && !error.includes('for_delete') && recordId) {
    return 'retry_after_release'
  }
  if (input.jobType.startsWith('feishu.notification.') && error.includes('bot feature')) return 'fix_bot_configuration'
  if (error.includes('invalid input syntax for type uuid') || error.includes('role_union_id_missing')) return 'fix_identity_data'
  if (error.includes('singleselectfieldconvfail')) return 'fix_base_field_mapping'
  return 'manual_review'
}
