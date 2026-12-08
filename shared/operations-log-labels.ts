export const OPERATIONS_LOG_CATEGORIES = [
  { id: 'notification', name: '飞书通知' },
  { id: 'comment', name: '评论' },
  { id: 'approval', name: '审批' },
  { id: 'export', name: '导出' },
  { id: 'sync', name: '飞书同步' },
] as const

export type OperationsLogCategory = (typeof OPERATIONS_LOG_CATEGORIES)[number]['id']

export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  'quote.submit_review': '报价提交审核',
  'quote.urgent': '报价加急',
  'quote.approve': '报价审核通过',
  'quote.return': '报价退回业务',
  'quote.transfer': '报价转交报价员',
  'quote.comment': '报价评论提醒',
  'labor.comment': '工费评论提醒',
  'labor.submit_review': '工费提交审核',
  'labor.urgent': '工费加急',
  'labor.order_created': '工费审核下单',
  'labor.approve': '工费审核通过',
  'labor.return': '工费退回报价',
  'labor.return_to_follower': '工费退回跟单',
  'labor.update_labor': '合同发起更新工费通知',
  'labor.supplier_contract': '工费进入合同下单',
  'contract.status_changed': '合同状态变更通知',
  'contract.voided': '供应商合同作废通知',
  'quote.approved_updated': '已通过报价已更新',
  'quote.recognition_success': '报价识别成功',
  'quote.pre_recognition': '生产要求预识别完成',
  'quote.recognition_timeout': '报价识别超时',
  'alert.aggregate.summary': '同类失败汇总',
  'sync.dead_letter': '同步失败',
  'sync.retrying': '同步重试中',
  'sync.retry_succeeded': '同步重试成功',
  'action.success': '操作成功',
  'action.failure': '操作失败',
}

export const COMMENT_TYPE_LABELS: Record<string, string> = {
  general: '普通评论',
  quoter_note: '报价员备注',
  supplier_note: '供应商备注',
  private: '私密评论',
  business_note: '生产单业务备注',
  follower_note: '工费单跟单备注',
}

export const APPROVAL_TYPE_LABELS: Record<string, string> = {
  'quote.submit_review': '提交审核',
  'quote.urgent': '报价加急',
  'quote.approve': '报价审核通过',
  'quote.return': '退回业务',
  'quote.transfer': '转交报价员',
  'labor.submit_review': '提交工费审核',
  'labor.urgent': '工费加急',
  'labor.withdraw_review': '撤回工费审核',
  'labor.withdraw_approval': '撤回工费审核通过',
  'labor.approve': '工费审核通过',
  'labor.return': '工费退回报价',
  'labor.return_to_follower': '工费退回跟单',
  'labor.update_labor': '更新工费',
  'labor.increase_labor': '涨价工费',
  'labor.local_entry.delete': '删除设计开发工费单',
}

export const EXPORT_TYPE_LABELS: Record<string, string> = {
  contract: '合同导出',
}

export const SYNC_TYPE_LABELS: Record<string, string> = {
  'labor.record.created': '工费审核记录新增同步',
  'labor.record.updated': '工费审核记录修改同步',
  'labor.record.deleted': '工费审核记录删除同步',
  'quote.record.created': '珠宝报价记录新增同步',
  'quote.record.updated': '珠宝报价记录修改同步',
  'quote.record.deleted': '珠宝报价记录删除同步',
  'role.record.created': '人员角色记录新增同步',
  'role.record.updated': '人员角色记录修改同步',
  'role.record.deleted': '人员角色记录删除同步',
  'reference.record.created': '参考资料记录新增同步',
  'reference.record.updated': '参考资料记录修改同步',
  'reference.record.deleted': '参考资料记录删除同步',
}

export const SYNC_STATUS_LABELS: Record<string, string> = {
  pending: '待同步',
  retrying: '同步中',
  succeeded: '成功',
  failed: '失败',
}

export const QUOTE_STATUS_LABELS: Record<string, string> = {
  business_confirmation: '报价待业务确认',
  quote_review: '报价审核',
  approved: '报价审核通过',
  returned: '退回业务',
  draft: '草稿',
}

export const RECORD_KIND_LABELS: Record<string, string> = {
  quote: '珠宝报价',
  production: '生产单',
  labor: '工费审核',
  contract: '供应商合同',
}

export const TIMELINE_KIND_LABELS: Record<string, string> = {
  save: '保存',
  comment: '评论',
  approval: '审批',
  notification: '通知',
  export: '导出',
  job: '任务',
  sync: '同步',
}

export const ACCESS_REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  approved: '已同意',
  rejected: '已拒绝',
}

export const ACCESS_REQUEST_GRANT_LABELS: Record<string, string> = {
  pending: '开通中',
  succeeded: '已开通',
  failed: '开通失败',
}

export const JOB_STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  retrying: '重试中',
  running: '处理中',
  completed: '已完成',
  processed: '已处理',
  ignored: '已忽略',
  failed: '失败',
  archived: '已归档',
  dead_letter: '死信',
}

export function isOperationsLogCategory(value: string): value is OperationsLogCategory {
  return OPERATIONS_LOG_CATEGORIES.some((item) => item.id === value)
}

export function operationsLogCategoryName(id: string) {
  return OPERATIONS_LOG_CATEGORIES.find((item) => item.id === id)?.name ?? id
}

export function operationsLogTypeLabel(category: OperationsLogCategory, type: string) {
  if (category === 'notification') return NOTIFICATION_TYPE_LABELS[type] ?? type
  if (category === 'comment') return COMMENT_TYPE_LABELS[type] ?? type
  if (category === 'approval') return APPROVAL_TYPE_LABELS[type] ?? type
  if (category === 'export') return EXPORT_TYPE_LABELS[type] ?? type
  if (category === 'sync') return SYNC_TYPE_LABELS[type] ?? type
  return type
}

export function operationsLogTypes(category: OperationsLogCategory) {
  const source = category === 'notification' ? NOTIFICATION_TYPE_LABELS
    : category === 'comment' ? COMMENT_TYPE_LABELS
      : category === 'approval' ? APPROVAL_TYPE_LABELS
        : category === 'export' ? EXPORT_TYPE_LABELS
          : SYNC_TYPE_LABELS
  return Object.entries(source).map(([id, label]) => ({ id, label }))
}
