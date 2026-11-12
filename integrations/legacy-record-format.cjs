// This adapter uses the old server's permission-filtered detail, never a second calculation.
const COMMON = [
  ['status', '流程状态'], ['sku', 'SKU'], ['templateMaterial', '材质'], ['templateStyle', '款式'],
  ['supplementalDescription', '产品描述'], ['productionRequirements', '生产要求'], ['quantity', '下单数量'],
  ['supplier', '供应商'], ['salesperson', '业务员'], ['quoter', '报价员'], ['handler', '跟单员'], ['purchaser', '采购员'],
  ['salesPrice', '销售价格'], ['finalPrice', '最终价格'], ['finalVersionFee', '最终版费'],
  ['laborFee', '工费'], ['versionFee', '版费'], ['supplierFee', '给供应商的版费'],
  ['silverPrice', '银价'], ['totalWeight', '总重'], ['procurementCost', '采购成本'],
  ['businessNotes', '业务备注'], ['followUpNotes', '跟单备注'],
  ['quoteDetails', '报价信息'], ['returnRemark', '退回备注'], ['quoterReturnRemark', '报价员退回备注'], ['bossReturnRemark', '老板退回备注'],
  ['reviewResult', '报价结果'], ['businessResult', '业务结果'],
  ['createdAt', '创建时间'], ['updatedAt', '更新时间'], ['submittedAt', '业务提交时间'], ['approvedAt', '审核通过时间'],
  ['quoteCreatedAt', '报价创建时间'], ['quoteSubmittedAt', '报价业务提交时间'], ['quoteApprovedAt', '报价审核通过时间'],
  ['quoteReviewSubmittedAt', '工费提交审核时间'], ['ownerConfirmedAt', '工费审核通过时间'],
  ['procurementOrderedAt', '采购下单时间'], ['supplierContractExportedAt', '供应商合同下发时间'],
  ['laborFeeType', '工费类型'], ['supplierContractStatus', '合同状态'], ['sentToOwner', '发送老板确认'],
  ['ownerConfirmation', '老板确认'], ['supplierConfirmation', '供应商确认'], ['supplierRejectionReason', '供应商拒绝原因'],
]
const IMAGE_FIELDS = [
  ['attachment', '产品图'], ['image', '产品图'], ['productImages', '产品图'], ['logoImages', 'LOGO图片'],
  ['cadImages', 'CAD图片'], ['quoterRemarkImages', '报价员备注图片'], ['internalRemarkImages', '内部备注图片'],
  ['returnImages', '退回图片'], ['quoterReturnImages', '报价员退回图片'], ['bossReturnImages', '老板退回图片'],
]
function text(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return value.map(text).filter((item) => item.trim()).join('、')
  if (typeof value === 'object') return text(value.name ?? value.text)
  return ''
}
function businessValues(value, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  if (depth > 6 || Object.keys(value).length > 500) throw new Error('historical_detail_too_large')
  return Object.entries(value).filter(([key]) => /[\u4e00-\u9fff]/.test(key)).map(([label, item]) => {
    if (Array.isArray(item) && item.some((row) => row && typeof row === 'object' && !('name' in row) && !('text' in row))) {
      if (item.length > 500) throw new Error('historical_detail_too_large')
      return { label, children: item.map((row, index) => ({ label: `第${index + 1}项`, children: businessValues(row, depth + 1) })) }
    }
    if (item && typeof item === 'object' && !Array.isArray(item) && !('name' in item) && !('text' in item)) return { label, children: businessValues(item, depth + 1) }
    return { label, value: text(item) }
  })
}
function attachments(record) {
  const result = []
  const seen = new Set()
  for (const [key, label] of IMAGE_FIELDS) {
    const values = Array.isArray(record[key]) ? record[key] : record[key] ? [record[key]] : []
    for (const value of values) {
      if (!value) continue
      if (typeof value !== 'object') throw new Error('historical_attachment_invalid')
      if (!value.fileToken && !value.url && !value.tmpUrl && !value.name) continue
      if (typeof value.fileToken !== 'string' || !/^[a-zA-Z0-9_-]{1,500}$/.test(value.fileToken)) throw new Error('historical_attachment_identity_missing')
      const unique = label + ':' + value.fileToken
      if (seen.has(unique)) continue
      seen.add(unique)
      result.push({ label, name: text(value.name) || label, fileToken: value.fileToken, source: value })
    }
  }
  return result
}
function formatLegacyRecord(kind, recordId, record) {
  const fields = []
  for (const [key, label] of COMMON) {
    if (!Object.hasOwn(record, key)) continue
    let value = text(record[key])
    if (/(?:At)$/.test(key) && value) {
      const date = new Date(value)
      if (!Number.isNaN(date.getTime())) value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date)
    }
    fields.push({ label, value })
  }
  if (Object.hasOwn(record, 'quoteNotes')) fields.push({ label: kind === 'labor' ? '历史工费单报价员备注' : '报价员备注', value: text(record.quoteNotes) })
  let saved = record.reviewData
  if (!saved && typeof record.quoteDraft === 'string' && record.quoteDraft.trim()) {
    try { saved = JSON.parse(record.quoteDraft) } catch { fields.push({ label: '历史保存资料', value: record.quoteDraft }) }
  }
  const values = businessValues(saved)
  if (values.length) fields.push({ label: '历史保存资料', children: values })
  if (typeof record.output === 'string' && record.output.trim()) fields.push({ label: '历史识别资料', value: record.output })
  return { kind, recordId, fields, images: attachments(record).map(({ source, ...item }) => item) }
}
module.exports = { formatLegacyRecord, attachments }
