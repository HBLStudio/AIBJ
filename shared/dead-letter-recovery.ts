import { isRetiredFeishuLogProjectionJob } from './retired-log-projections.js'

export const DEAD_LETTER_RECOMMENDATIONS = [
  'archive_or_ignore',
  'reconcile_external_record',
  'retry_after_release',
  'fix_bot_configuration',
  'fix_identity_data',
  'fix_base_field_mapping',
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
  manual_review: '请先核对失败原因再决定是否重试',
}

export function isDeadLetterRetryable(recommendation: DeadLetterRecommendation) {
  return recommendation === 'retry_after_release' || recommendation === 'manual_review'
}

export function classifyDeadLetter(input: {
  jobType: string
  errorSummary: string | null | undefined
  quoteExists?: boolean
  outboxExists?: boolean
  recordId?: string | null
}): DeadLetterRecommendation {
  if (isRetiredFeishuLogProjectionJob(input.jobType)) return 'retry_after_release'
  const error = (input.errorSummary ?? '').toLowerCase()
  const recordId = input.recordId?.trim() || null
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
