const JOB_TYPE_LABELS: Record<string, string> = {
  'feishu.quote.sync': '报价同步',
  'feishu.pre_recognition.create': '生产要求预识别',
  'feishu.pre_recognition.sync': '生产要求预识别结果',
  'feishu.notification.quote.pre_recognition': '生产要求预识别通知',
  'feishu.quote.create': '创建飞书报价',
  'feishu.quote.delete': '删除飞书报价',
  'feishu.quote.save-record': '保存记录同步',
  'feishu.quote.product.update': '产品信息同步',
  'feishu.quote.description.update': '产品描述同步',
  'feishu.quote.status.update': '报价状态同步',
  'feishu.quote.comment.archive': '评论归档同步',
  'feishu.labor.comment.archive': '工费评论归档同步',
  'feishu.new_quote.sync': '工费报价单同步',
  'feishu.new_quote.update': '工费报价单更新',
  'feishu.new_quote.create': '创建工费报价单',
  'feishu.labor.save-record': '工费保存记录同步',
  'feishu.contract.save-record': '合同保存记录同步',
  'feishu.contract.export-record': '合同导出记录同步',
  'feishu.role.sync': '角色同步',
  'feishu.contact.sync': '通讯录同步',
  'feishu.reference.sync': '参考资料同步',
  'feishu.pearl_price.sync': '珍珠单价同步',
  'feishu.reference.write': '参考资料写回',
  'feishu.sync_record.project': '同步记录投影',
  'feishu.production_order.create': '生产单同步',
  'feishu.production_order.sync': '生产单入站同步',
  'feishu.production_order.update': '生产单更新',
  'feishu.notification.production.text': '生产单提醒',
  'feishu.notification.quote.submit_review': '提交审核通知',
  'feishu.notification.quote.urgent': '报价加急通知',
  'feishu.notification.quote.comment': '评论通知',
  'feishu.notification.labor.comment': '工费评论通知',
  'feishu.notification.production.comment': '生产单评论通知',
  'feishu.notification.labor.submit_review': '工费提交审核通知',
  'feishu.notification.labor.urgent': '工费加急通知',
  'feishu.notification.labor.order_created': '工费下单通知',
  'feishu.notification.labor.approve': '工费审核通过通知',
  'feishu.notification.labor.return': '工费退回报价通知',
  'feishu.notification.labor.return_to_follower': '工费退回跟单通知',
  'feishu.notification.labor.supplier_contract': '工费合同下单通知',
  'feishu.notification.contract.status': '合同变更通知',
  'feishu.notification.quote.recognition_success': '识别成功通知',
  'feishu.notification.quote.status': '报价状态通知',
  'feishu.notification.quote.recognition_timeout': '识别超时通知',
  'feishu.notification.alert.aggregate.summary': '同步失败汇总通知',
  'feishu.notification.supplier.roster': '供应商花名册提醒',
  'supplier.roster.duplicates.check': '供应商重复归属每日检查',
  'production.progress.summary': '生产进度每日汇总',
  'production.progress.deliver': '生产进度提醒发送',
  'feishu.access_request.review_card': '权限申请通知',
  'feishu.access_request.grant': '权限开通',
  'feishu.access_request.notify_decision': '权限申请结果通知',
  'quote.recognition.timeout': '识别超时检查',
  'alert.aggregate.summary': '失败汇总',
  'ops.disk.retention': '磁盘清理',
}

const JOB_ERROR_LABELS: Record<string, string> = {
  progress_date_invalid: '生产进度提醒的统计日期无效，请核对汇总日期',
  progress_summary_date_missing: '生产进度汇总缺少统计日期，请核对提醒任务',
  progress_delivery_id_missing: '生产进度提醒缺少待发汇总，请核对提醒任务',
  progress_delivery_receipt_uncertain: '提醒发送结果尚未确认，请先核对飞书回执，系统已停止自动补发以免重复',
  progress_delivery_data_changed: '提醒资料在生成期间发生变化，系统将重新核对后重试',
  progress_delivery_chat_changed: '提醒接收群已调整，请核对待发汇总的目标群',
  progress_delivery_before_schedule: '尚未到北京时间早上十点的提醒时间',
  progress_file_key_missing: '飞书未返回提醒文件凭证',
  progress_message_id_missing: '飞书未返回提醒消息回执',
  'Data not ready, please try again later': '飞书数据暂未就绪',
  external_request_timeout: '飞书请求超时',
  'fetch failed': '连接外部服务失败，具体原因请核对运行日志',
  feishu_dns_unavailable: '服务器暂时无法解析飞书域名',
  feishu_rate_limited: '飞书请求过于频繁，系统将按平台要求延后重试',
  feishu_rate_cooldown: '正在等待飞书限流冷却后自动重试',
  feishu_base_record_forbidden: '没有读取该飞书记录的权限',
  feishu_base_record_not_found: '飞书记录不存在',
  feishu_base_record_invalid: '飞书返回的记录不完整或格式异常',
  quote_feishu_record_missing: '飞书记录尚未就绪',
  feishu_quote_create_failed: '飞书报价创建失败',
  quote_creation_record_conflict: '报价与飞书记录的关联存在冲突，请核对关联资料',
  RecordIdNotFound: '飞书记录不存在',
  pre_recognition_job_not_found: '预识别任务不存在',
  pre_recognition_images_required: '预识别缺少产品图片',
  pre_recognition_record_deleted: '预识别飞书记录已删除',
  feishu_quote_base_not_configured: '飞书报价库未配置',
  recordidnotfound: '飞书记录不存在',
  contract_export_file_missing: '导出文件缺失',
  contract_export_record_not_found: '导出记录不存在',
  feishu_role_base_not_configured: '飞书角色表未配置',
  contact_directory_empty: '飞书通讯录为空，已停止同步以免误将全员标为离职',
  contact_sync_failed: '通讯录同步失败',
  feishu_contact_user_invalid: '飞书通讯录人员缺少 union_id',
  role_union_id_missing: '人员缺少 union_id',
  reference_sync_revision_missing: '参考资料缺少版本号',
  reference_business_id_missing: '参考资料缺少业务 ID',
  reference_table_id_missing: '参考资料缺少飞书表',
  reference_write_id_missing: '参考资料写回缺少记录',
  pearl_price_sync_table_id_missing: '珍珠单价同步缺少飞书表',
  pearl_price_sync_record_id_missing: '珍珠单价同步缺少记录',
  pearl_price_sync_action_invalid: '珍珠单价同步动作无效',
  SingleSelectFieldConvFail: '飞书单选字段无法写入',
  singleselectfieldconvfail: '飞书单选字段无法写入',
}

const LOCAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const JOB_TYPE_IN_TEXT = /\bfeishu\.[\w.-]+|\bquote\.recognition\.timeout\b|\balert\.aggregate\.summary\b|\bops\.disk\.retention\b|\bproduction\.progress\.(?:summary|deliver)\b/g
const LOCAL_UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi

export function looksLikeLocalUuid(value: string | null | undefined) {
  return Boolean(value && LOCAL_UUID.test(value.trim()))
}

export function publicRecordLabel(value: string | null | undefined) {
  const trimmed = value?.trim()
  if (!trimmed || looksLikeLocalUuid(trimmed)) return null
  return trimmed
}

export function quotePublicRef(feishuRecordId?: string | null) {
  const id = publicRecordLabel(feishuRecordId)
  return id ? `报价 ${id}` : '报价'
}

export function productSubjectLabel(input: { material?: string | null; style?: string | null; description?: string | null }) {
  const named = [input.material, input.style].map((part) => part?.trim()).filter(Boolean).join(' · ')
  if (named) return named
  const description = input.description?.trim()
  return description ? description.slice(0, 40) : '报价'
}

export function jobTypeLabel(jobType: string) {
  return JOB_TYPE_LABELS[jobType] ?? '后台同步'
}

export function jobErrorLabel(message: string) {
  const trimmed = message.trim()
  if (!trimmed) return '未知原因'
  const progressResponse = /^progress_(file_invalid|file_upload_failed|send_invalid|send_failed)_(\d{3})$/.exec(trimmed)
  if (progressResponse) {
    const descriptions: Record<string, string> = { file_invalid: '提醒文件上传返回内容异常', file_upload_failed: '提醒文件上传失败', send_invalid: '提醒发送返回内容异常', send_failed: '提醒发送失败' }
    return `${descriptions[progressResponse[1]!]}，飞书返回状态 ${progressResponse[2]}`
  }
  if (/ErrCode:\s*100290|invalid user resource \(at\/person\)/i.test(trimmed)) return '飞书卡片无法识别人员'
  if (/invalid input syntax for type uuid/i.test(trimmed)) return '人员标识不是有效的 union_id'
  if (/App does not enable bot feature/i.test(trimmed)) return '飞书应用未开通机器人能力'
  return JOB_ERROR_LABELS[trimmed] ?? JOB_ERROR_LABELS[trimmed.split(/[:\s]/)[0] ?? ''] ?? trimmed
}

export function humanizeJobText(value: string) {
  return value
    .replace(JOB_TYPE_IN_TEXT, (match) => jobTypeLabel(match))
    .replace(/报价已复制，新的报价编号为 [0-9a-f-]{36}。?/gi, '报价已复制到本地。')
    .replace(/报价 [0-9a-f-]{36}/gi, '报价')
    .replace(/新的报价编号为 [0-9a-f-]{36}/gi, '新报价已复制到本地')
    .replace(/原因：([^\n]+)/g, (_match, reason: string) => `原因：${jobErrorLabel(reason.trim())}`)
    .replace(LOCAL_UUID_IN_TEXT, '本地记录')
    .replace(/报价\s+已/g, '报价已')
    .replace(/\s+/g, ' ')
    .trim()
}

export function syncRetryingBody(jobType: string, retryNumber: number, maxRetries: number, errorMessage: string) {
  return `${jobTypeLabel(jobType)}未完成，正在进行第 ${retryNumber}/${maxRetries} 次自动重试。原因：${jobErrorLabel(errorMessage)}`
}

export function syncDeadLetterBody(jobType: string, attempts: number, errorMessage: string, requestId?: string | null) {
  const base = `${jobTypeLabel(jobType)}已连续失败 ${attempts} 次，自动重试已停止。原因：${jobErrorLabel(errorMessage)}。`
  return requestId ? `${base} 请求 ID：${requestId}` : base
}

export function syncRetrySucceededBody(jobType: string, attempts: number) {
  return `${jobTypeLabel(jobType)}已在第 ${attempts} 次尝试后完成。`
}
