import type { ProductionHistoryAttachment, ProductionHistoryEntry } from '../../shared/production-order-history.js'

export type HistoryAuditRow = {
  id: string; action: string; actor_name: string | null; created_at: string
  before_value: unknown; after_value: unknown
}
type Access = { canSeeSupplier: boolean; canSeeFollowerSku: boolean; canSeeConfirmedLaborFee?: boolean }
type Field = { label: string; keys: string[]; supplier?: boolean; followerSku?: boolean; person?: boolean; files?: boolean }
const fields: Field[] = [
  { label: '业务 SKU', keys: ['sku', 'businessSku'] },
  { label: '跟单 SKU', keys: ['followerSku', 'SKU(跟单提供)', 'SKU（跟单提供）'], followerSku: true },
  { label: '业务生产要求', keys: ['productionRequirements', '生产要求（业务填写）', '生产要求(业务填写)'] },
  { label: '跟单生产要求', keys: ['followerRequirements', '生产要求（跟单填写）', '生产要求(跟单填写)'] },
  { label: '马帮单号', keys: ['mabangOrder', '马帮订单'] },
  { label: '订单类型', keys: ['order_type', 'orderType'] },
  { label: '紧急程度', keys: ['urgency'] },
  { label: '下单数量', keys: ['orderQuantity'] },
  { label: '预计大货数量', keys: ['expectedQuantity'] },
  { label: '款式', keys: ['style'] },
  { label: '材质', keys: ['material'] },
  { label: '需要确认CAD图', keys: ['needsCadConfirmation'] },
  { label: '是否需要版种', keys: ['needsMold'] },
  { label: '销售价', keys: ['salePrice'] },
  { label: '销售币种', keys: ['saleCurrency'] },
  { label: '销售汇率', keys: ['saleExchangeRate'] },
  { label: '客户版费', keys: ['customerVersionFee'] },
  { label: '报价明细', keys: ['quoteDetails'] },
  { label: '生产单业务备注', keys: ['remark'] },
  { label: '跟单员', keys: ['handler_union_id', 'handlerId'], person: true },
  { label: '报价员', keys: ['quoterUnionId'], person: true },
  { label: '采购员', keys: ['purchaserUnionId'], person: true, supplier: true },
  { label: '供应商', keys: ['supplier'], supplier: true },
  { label: '供应商单价', keys: ['supplierUnitPrice'], supplier: true },
  { label: '确认工费', keys: ['confirmedLaborFee'], supplier: true },
  { label: '供应商备注', keys: ['supplierNote'], supplier: true },
  { label: '导入合计', keys: ['importedTotal'], supplier: true },
  { label: '克重', keys: ['gramWeight'] },
  { label: '倒模重量', keys: ['castingWeight'] },
  { label: '是否需要工费审核', keys: ['skipLaborConfirmation', 'laborFlow'] },
  { label: '流程状态', keys: ['workflow_status', 'status'] },
  { label: '暂停状态', keys: ['pause_status', 'pauseStatus'] },
  { label: 'CAD图确认结果', keys: ['cad_result', 'cadResult'] },
  { label: '样品确认结果', keys: ['sample_result', 'sampleResult'] },
  { label: '重做确认结果', keys: ['remake_result', 'remakeResult'] },
  { label: '作废状态', keys: ['void_status', 'voidStatus'] },
  { label: '发货状态', keys: ['shipped'] },
  { label: '产品图片', keys: ['productImages', '产品图片', '产品图'], files: true },
  { label: 'LOGO图', keys: ['customerLogos', '客户logo'], files: true },
  { label: '镭射 DXF 文件', keys: ['dxfFiles', '镭射DXF文件'], files: true },
  { label: 'CAD图', keys: ['cadImages', 'CAD图'], files: true },
  { label: '样品/大货影像', keys: ['sampleImages', '样品实物图'], files: true },
  { label: '版种影像', keys: ['moldImages', '模具影像'], files: true },
  { label: '最终确认图片', keys: ['finalConfirmationImages'], files: true },
  { label: '供应商确认截图', keys: ['supplierConfirmImages'], files: true },
]
const labels: Record<string, string> = {
  'production_order.assignment_time_backfill': '补录业务指派跟单时间',
  'production_order.fields.save': '修改生产资料',
  'production_order.save_assignment_draft': '修改业务资料',
  'production_order.save_handler': '修改跟单员',
  'production_order.save_supplier_draft': '修改供应商资料',
  'production_order.create': '创建生产单',
  'production_order.manual_create': '创建生产单',
  'production_order.create_manual': '创建生产单',
  'production_order.confirm_order': '业务指派跟单',
  'production_order.submit_cad': '跟单提交CAD图',
  'production_order.confirm_cad': '业务确认CAD图',
  'production_order.confirm_supplier': '跟单确认供应商',
  'production_order.confirm_mold': '业务确认版种影像',
  'production_order.submit_sample_photos': '跟单提交样品/大货影像',
  'production_order.confirm_sample': '业务确认样品/大货',
  'production_order.confirm_remake': '跟单确认是否重做',
  'production_order.confirm_remake:恢复返工': '恢复返工',
  'production_order.void': '申请作废',
  'production_order.confirm_void': '确认作废',
  'production_order.request_pause': '发起暂停生产',
  'production_order.confirm_pause': '确认暂停生产',
  'production_order.request_resume': '发起启用生产',
  'production_order.confirm_resume': '确认启用生产',
  'production_order.resubmit': '作废单再次提交',
  'production_order.mark_shipped': '确认发货',
  'production_order.withdraw_submission': '撤回提交',
  'production_order.return_to_step': '退回前置节点',
  'production_order.return_to_product_media': '退回跟单提交产品影像',
  'production_order.contract_update_labor': '更新工费并退回生产流程',
  'labor.submit_review': '提交工费审核',
  'labor.withdraw_review': '撤回工费提交',
  'labor.approve': '老板通过工费审批',
  'labor.withdraw_approval': '撤回工费审核通过',
  'labor.return': '退回工费审批',
  'labor.return_to_follower': '工费退回跟单',
  'labor.urgent': '催办工费审核',
  'labor.update_labor': '重新确认工费',
  'labor.increase_labor': '增加工费',
  'contract.export': '合同下单',
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function snapshot(value: unknown) {
  const root = object(value)
  const payload = object(root.payload)
  return { ...object(payload.fields), ...object(root.fields), ...payload, ...root }
}
function read(value: Record<string, unknown>, field: Field) {
  const key = field.keys.find((key) => Object.hasOwn(value, key))
  return { known: key !== undefined, value: key === undefined ? undefined : value[key] }
}
function attachment(value: unknown) {
  const item = object(value)
  const text = (...values: unknown[]) => values.find((candidate): candidate is string => typeof candidate === 'string' && Boolean(candidate.trim()))?.trim()
  return {
    name: text(item.name, item.fileName, item.filename, item.original_name, typeof value === 'string' ? value : undefined) || '附件',
    assetId: text(item.asset_id),
    fileToken: text(item.file_token, item.fileToken, item.attachmentToken, item.id),
    contentType: text(item.content_type, item.contentType, item.mime_type, item.type),
  }
}
export function productionHistoryAttachment(row: HistoryAuditRow, fieldKey: string, side: 'before' | 'after', index: number) {
  const field = fields.find((candidate) => candidate.files && candidate.keys[0] === fieldKey)
  if (!field || !Number.isInteger(index) || index < 0) return null
  const value = read(snapshot(side === 'before' ? row.before_value : row.after_value), field).value
  if (!Array.isArray(value) || index >= value.length) return null
  const file = attachment(value[index])
  return file.assetId || file.fileToken ? file : null
}
function historyAttachments(value: unknown, orderId: string, entryId: string, field: Field, side: 'before' | 'after'): ProductionHistoryAttachment[] {
  if (typeof value === 'string' && value.trim()) return [{ name: value }]
  if (!Array.isArray(value)) return []
  return value.map((item, index) => {
    const file = attachment(item)
    return {
      name: file.name,
      ...(file.contentType ? { contentType: file.contentType } : {}),
      ...(file.assetId || file.fileToken ? { url: '/api/production-workspace/' + encodeURIComponent(orderId) + '/history/' + encodeURIComponent(entryId) + '/attachments/' + field.keys[0] + '/' + side + '/' + index } : {}),
    }
  })
}
function visible(field: Field, access: Access) {
  return !(field.supplier && !access.canSeeSupplier || field.followerSku && !access.canSeeFollowerSku || field.keys.includes('confirmedLaborFee') && access.canSeeConfirmedLaborFee === false)
}
function format(value: unknown, field: Field, people: ReadonlyMap<string, string>): string {
  if (value === null || value === undefined || value === '') return '未填写'
  if (field.keys[0] === 'assignedAt' && typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(value))
  }
  if (field.keys[0] === 'workflow_status' && typeof value === 'string') {
    if (value === '待提交CAD') return '待提交CAD图'
    if (value === '待确认CAD') return '待确认CAD图'
    if (value === '待提交模具影像') return '待提交版种影像'
    if (value === '待确认模具影像') return '待确认版种影像'
  }
  if (field.person && typeof value === 'string') return people.get(value) || '未知人员（' + value + '）'
  if (field.keys[0] === 'skipLaborConfirmation') {
    if (value === true || value === 'true' || value === '直接合同下单' || value === '否') return '否'
    if (value === false || value === 'false' || value === '是') return '是'
    return '未填写'
  }
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.length ? value.map((item) => field.files ? attachment(item).name : format(item, field, people)).join('、') : '未填写'
  return '未填写'
}
export function productionHistoryPeopleIds(rows: HistoryAuditRow[], access: Access) {
  return [...new Set(rows.flatMap((row) => [row.before_value, row.after_value].flatMap((value) => fields.filter((field) => field.person && visible(field, access)).flatMap((field) => {
    const person = read(snapshot(value), field).value
    return typeof person === 'string' && person ? [person] : []
  }))))]
}
export function mapProductionHistoryEntry(row: HistoryAuditRow, access: Access, people: ReadonlyMap<string, string> = new Map(), orderId?: string): ProductionHistoryEntry {
  const before = snapshot(row.before_value)
  const after = snapshot(row.after_value)
  const change = ['production_order.fields.save', 'production_order.save_assignment_draft', 'production_order.save_handler', 'production_order.save_supplier_draft', 'production_order.assignment_time_backfill'].includes(row.action)
  const entryFields: Field[] = row.action.startsWith('labor.') ? [
    { label: '工费审核状态', keys: ['status'] },
    { label: '合同状态', keys: ['contractStatus'] },
    { label: '工费类型', keys: ['laborType'], supplier: true },
  ] : row.action === 'production_order.assignment_time_backfill' ? [{ label: '业务指派跟单时间', keys: ['assignedAt'] }]
    : row.action === 'contract.export' ? [{ label: '合同状态', keys: ['status'] }] : fields
  const changes = entryFields.filter((field) => visible(field, access)).flatMap((field) => {
    const previous = read(before, field)
    const next = read(after, field)
    if (!next.known) return []
    const beforeText = previous.known ? format(previous.value, field, people) : '未记录'
    const afterText = format(next.value, field, people)
    const changedFile = field.files && previous.known && JSON.stringify(previous.value) !== JSON.stringify(next.value)
    return beforeText === afterText && !changedFile ? [] : [{
      label: field.label, before: beforeText, after: beforeText === afterText && changedFile ? afterText + '（附件已更新）' : afterText,
      ...(field.files && orderId ? {
        beforeAttachments: historyAttachments(previous.value, orderId, row.id, field, 'before'),
        afterAttachments: historyAttachments(next.value, orderId, row.id, field, 'after'),
      } : {}),
    }]
  })
  // The action key was reused after moving submission from sales to the follower.
  // Use the saved destination, never today's order state or the actor's current role.
  const moldSubmissionStatus = read(after, fields.find((field) => field.keys[0] === 'workflow_status')!).value
  const label = row.action === 'production_order.submit_mold_photos'
    ? moldSubmissionStatus === '待确认模具影像' ? '跟单提交版种影像'
      : moldSubmissionStatus === '待确认样品' ? '业务提交版种影像' : '提交版种影像（历史记录）'
    : row.action === 'production_order.submit_sample_photos' && after.needsProductImages === false
      ? (after.workflow_status === '已完成' || after.sample_result === '入库发货' ? '跟单直接入库（免影像）' : '跟单免影像提交确认')
    : row.action === 'production_order.void' && after.workflow_status === '已作废' ? '确认作废'
    : labels[row.action] ?? '历史操作'
  return {
    id: row.id, kind: change ? 'change' : 'workflow', label,
    actorName: row.actor_name?.trim() || '系统或未知用户', createdAt: row.created_at,
    reason: typeof after.reason === 'string' && after.reason.trim() ? after.reason.trim() : null,
    changes,
  }
}
