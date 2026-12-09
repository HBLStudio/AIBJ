import crypto from 'node:crypto'
import { isGoldMaterial } from '../../shared/quote-calculation.js'
import { isContractSilverMaterial, supplierDueDate, supplierDueDays } from './contract-export-dates.js'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { contractExportFollowerIdentity } from './contract-export-people.js'
import type { ContractExportImageRef } from './contract-export-workbook.js'
import { effectiveContractStatus } from './contract-access.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { mapLaborDetail, type RelatedQuoteSnapshot } from './labor-workspace-map.js'
import { displayProductionOrderType, payloadFieldText, payloadFields } from './new-quote-fields.js'

export const COLLABORATION_CONTRACT_TYPES = [
  '供应商合同-银',
  '供应商合同-非银',
  '易发配件',
  '金货',
] as const

export type CollaborationContractType = (typeof COLLABORATION_CONTRACT_TYPES)[number]

export type CollaborationField =
  | { 状态: '有值'; 值: string }
  | { 状态: '未填写' | '已清空' | '不提供' }

export type CollaborationAttachment = {
  附件编号: string
  归属合同: string
  分类: '产品' | '最终确认' | 'CAD' | '包装' | 'LOGO' | '供应商备注'
  文件名: string
  实际类型: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'
  字节数: number
  内容摘要: string
  资料版本: string
  可见范围: '供应商可见'
}

export type CollaborationImageStatus = '有值' | '未填写' | '已清空' | '不提供' | '待补'
export type CollaborationImageColumns = Record<'产品图' | '最终确认图片', CollaborationImageStatus>

export type CollaborationContractSnapshot = {
  合同永久编号: string
  采购批次号: string | null
  合同显示编号: string
  合同类型: CollaborationContractType
  关联生产单编号: string
  来源状态: '已下发' | '已作废' | '已删除' | '已撤回'
  供应商永久编号: string
  供应商名称: string
  采购员飞书统一身份: string
  采购员姓名: string
  明细永久编号: string
  SKU: string
  材质: CollaborationField
  款式: CollaborationField
  规格: CollaborationField
  品质要求: CollaborationField
  生产要求: CollaborationField
  下单数量: CollaborationField
  数量单位: CollaborationField
  数量取值来源: string
  存在数量冲突: boolean
  订单类型: CollaborationField
  跟单员: CollaborationField
  跟单员飞书统一身份?: string | null
  工费: CollaborationField
  版费: CollaborationField
  样品费: CollaborationField
  银价: CollaborationField
  石头重量: CollaborationField
  单个银重: CollaborationField
  总银重: CollaborationField
  金重: CollaborationField
  总金重: CollaborationField
  成色: CollaborationField
  金价: CollaborationField
  连耗折足: CollaborationField
  补口费: CollaborationField
  单款总价: CollaborationField
  合计: CollaborationField
  首次成功下发时间: CollaborationField
  来源最晚交期: CollaborationField
  货期天数: CollaborationField
  日期计算依据: string
  供应商备注: CollaborationField
  附件清单: CollaborationAttachment[]
  附件资料状态: '完整' | '待补'
  图片栏状态?: CollaborationImageColumns
  来源更新时间: string
  最近相关导出批次: string
  来源核对警告: string[]
}

export type CollaborationEventPayload = {
  协议版本: 1
  事件编号: string
  事件类型: '首次下发' | '内容变化' | '来源状态变化' | '负责关系变化' | '历史补推'
  来源系统: 'AIBJ'
  运行环境: '开发' | '测试' | '正式'
  数据范围: '隔离测试' | '正式业务'
  合同永久编号: string
  同步序号: number
  事件发生时间: string
  内容摘要: string
  合同快照: CollaborationContractSnapshot
}

const fieldVal = (v: string): CollaborationField => ({ 状态: '有值', 值: v })
const fieldEmpty: CollaborationField = { 状态: '未填写' }
const fieldNa: CollaborationField = { 状态: '不提供' }

export function collaborationOrderType(fields: Record<string, unknown>, previous?: CollaborationField): CollaborationField {
  const saved = displayProductionOrderType(fields.订单类型)
  if (saved) return fieldVal(saved)
  if (!Object.hasOwn(fields, '订单类型')) return fieldEmpty
  if (previous?.状态 === '有值' || previous?.状态 === '已清空') return { 状态: '已清空' }
  return fieldEmpty
}

function textField(value: string | null | undefined): CollaborationField {
  const trimmed = (value ?? '').trim()
  return trimmed ? fieldVal(trimmed) : fieldEmpty
}

function numField(value: number | '' | null | undefined, digits?: number): CollaborationField {
  if (value === '' || value == null || !Number.isFinite(value)) return fieldEmpty
  const text = digits != null ? Number(value).toFixed(digits) : String(value)
  return fieldVal(text)
}

export function classifyCollaborationContractType(input: {
  skipLaborConfirmation: boolean
  supplier: string
  material: string
}): CollaborationContractType {
  if (!input.skipLaborConfirmation) {
    return isContractSilverMaterial(input.material) ? '供应商合同-银' : '供应商合同-非银'
  }
  if (!input.supplier.trim().includes('易发配件') && isGoldMaterial(input.material)) {
    return '金货'
  }
  return '易发配件'
}

export function canonicalCollaborationJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalCollaborationJson).join(',')}]`
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonicalCollaborationJson(obj[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function collaborationDigest(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalCollaborationJson(value)).digest('hex')
}

function mapSourceStatus(row: { contract_status?: string | null; deleted_at?: Date | string | null }): CollaborationContractSnapshot['来源状态'] {
  if (row.deleted_at) return '已删除'
  const status = effectiveContractStatus(row.contract_status)
  if (status === '已作废') return '已作废'
  if (status === '撤回工费审核') return '已撤回'
  return '已下发'
}

function formatIsoDateOnly(value: string): string {
  const match = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (!match) return value.trim()
  return `${match[1]}-${match[2]!.padStart(2, '0')}-${match[3]!.padStart(2, '0')}`
}

function sourceFollowerIdentity(row: LaborQueryRow & { collaboration_follower_identity?: string | null; collaboration_has_production?: boolean }, skipLabor: boolean): string | null {
  if (row.collaboration_has_production) {
    const identity = row.collaboration_follower_identity ?? ''
    return /^on_[A-Za-z0-9_-]{1,197}$/.test(identity) ? identity : null
  }
  return contractExportFollowerIdentity(row, skipLabor ? 'purchase' : 'supplier-contract')
}

export function buildCollaborationContractSnapshot(input: {
  row: LaborQueryRow & {
    supplier_code?: string | null
    purchaser_union_id?: string | null
    purchaser_name?: string | null
    deleted_at?: string | Date | null
    updated_at?: string | Date | null
    collaboration_follower_identity?: string | null
    collaboration_has_production?: boolean
  }
  related?: RelatedQuoteSnapshot | null
  supplierNotes?: string
  supplierNoteImages?: ContractExportImageRef[]
  followerNames?: ReadonlyMap<string, string>
  configuredDueDays?: number
  firstIssuedAt?: Date | null
  firstDueDate?: string | null
  firstLeadTimeDays?: number | null
  firstDateBasis?: string | null
  preserveHistoricalDates?: boolean
  exportBatchId?: string
  purchaseBatchNo?: string | null
  attachments?: CollaborationAttachment[]
  attachmentsComplete?: boolean
  imageColumns?: CollaborationImageColumns
  previousOrderType?: CollaborationField
  warnings?: string[]
}): CollaborationContractSnapshot {
  const { row, related } = input
  const fields = payloadFields(row.fields)
  const detail = mapLaborDetail(row, related)
  const skipLabor = row.skip_labor_confirmation === true
  const normalRecord = toContractExportRecord(row, related, input.supplierNotes ?? '', input.supplierNoteImages ?? [], input.followerNames)
  const purchaseRecord = skipLabor
    ? toPurchaseExportRecord(row, related, input.supplierNotes ?? '', input.supplierNoteImages ?? [], input.followerNames)
    : null

  const supplier = (purchaseRecord?.supplier ?? normalRecord.supplier).trim()
  const material = (purchaseRecord?.material ?? normalRecord.material).trim()
  const contractType = classifyCollaborationContractType({
    skipLaborConfirmation: skipLabor,
    supplier,
    material,
  })
  const isSilver = contractType === '供应商合同-银'
  const isNormal = isSilver || contractType === '供应商合同-非银'
  const isAccessory = contractType === '易发配件'
  const isGold = contractType === '金货'

  const sku = (purchaseRecord ? purchaseRecord.followerSku : normalRecord.sku).trim()
  const reqText = (purchaseRecord ? purchaseRecord.followerRequirements : normalRecord.productionRequirements).trim()
  const notesText = (purchaseRecord ? purchaseRecord.quoteNotes : normalRecord.quoteNotes).trim()
  const quantityNum = purchaseRecord ? purchaseRecord.quantity : normalRecord.quantity
  const laborFeeNum = purchaseRecord ? purchaseRecord.laborFee : normalRecord.laborFee

  const issuedAt = input.firstIssuedAt ?? null
  const leadDays = isNormal ? (input.firstLeadTimeDays ?? (input.preserveHistoricalDates ? null : supplierDueDays(supplier, input.configuredDueDays))) : null
  const dueDate = isNormal
    ? formatIsoDateOnly(input.firstDueDate ?? (issuedAt && !input.preserveHistoricalDates ? supplierDueDate(issuedAt, supplier, leadDays ?? undefined) : ''))
    : ''
  const dateBasis = input.firstDateBasis ?? (isNormal ? '首次成功下发北京自然日加供应商货期' : '跳过工费确认模板交货时间留空')

  const totalAmount = isNormal && typeof quantityNum === 'number' && typeof laborFeeNum === 'number'
    ? (quantityNum * laborFeeNum + normalRecord.versionFee).toFixed(2)
    : ''

  const rawUpdatedAt: unknown = row.updated_at
  const updatedAtIso = rawUpdatedAt instanceof Date
    ? rawUpdatedAt.toISOString()
    : typeof rawUpdatedAt === 'string' && rawUpdatedAt
      ? new Date(rawUpdatedAt).toISOString()
      : new Date().toISOString()

  const warnings = [...(input.warnings ?? [])]
  const supplierCode = (row.supplier_code ?? '').trim()
  if (!supplierCode) warnings.push('供应商永久编号未关联，待花名册显式确认')

  return {
    合同永久编号: row.id,
    采购批次号: input.purchaseBatchNo ?? null,
    合同显示编号: (row.business_id ?? '').trim(),
    合同类型: contractType,
    关联生产单编号: (row.production_record_id ?? '').trim(),
    来源状态: mapSourceStatus(row),
    供应商永久编号: supplierCode || `UNMAPPED:${supplier || row.id}`,
    供应商名称: supplier || '未命名供应商',
    采购员飞书统一身份: (row.purchaser_union_id ?? '').trim(),
    采购员姓名: (row.purchaser_name ?? '').trim(),
    明细永久编号: `${row.id}-line`,
    SKU: sku,
    材质: textField(material),
    款式: textField(payloadFieldText(fields.款式) ?? detail.style),
    规格: textField(reqText),
    品质要求: textField(detail.qualityRequirement),
    生产要求: textField(reqText),
    下单数量: numField(quantityNum),
    数量单位: fieldVal('件'),
    数量取值来源: '合同下单数量',
    存在数量冲突: false,
    订单类型: input.imageColumns ? collaborationOrderType(fields, input.previousOrderType) : isNormal ? textField(normalRecord.orderType) : fieldNa,
    跟单员: isGold ? fieldNa : textField(purchaseRecord ? purchaseRecord.handler : normalRecord.handler),
    跟单员飞书统一身份: sourceFollowerIdentity(row, skipLabor),
    工费: numField(laborFeeNum === '' ? 0 : laborFeeNum),
    版费: isNormal ? numField(normalRecord.versionFee) : fieldNa,
    样品费: numField(purchaseRecord ? purchaseRecord.sampleFee : normalRecord.sampleFee),
    银价: isAccessory ? numField(purchaseRecord?.silverPrice) : fieldNa,
    石头重量: isNormal ? numField(normalRecord.stoneWeight, 2) : fieldNa,
    单个银重: isSilver ? numField(normalRecord.singleSilverWeight, 2) : fieldNa,
    总银重: isSilver ? numField(normalRecord.totalSilverWeight, 2) : fieldNa,
    金重: isGold ? numField(purchaseRecord?.goldWeight, 2) : fieldNa,
    总金重: isGold ? numField(purchaseRecord?.totalGoldWeight, 2) : fieldNa,
    成色: isGold ? textField(purchaseRecord?.fineness) : fieldNa,
    金价: isGold ? numField(purchaseRecord?.goldPrice) : fieldNa,
    连耗折足: isGold ? numField(purchaseRecord?.chainLossToGold, 4) : fieldNa,
    补口费: isGold ? numField(purchaseRecord?.supplementFee) : fieldNa,
    单款总价: isGold ? numField(purchaseRecord?.singleTotalPrice, 2) : fieldNa,
    合计: isNormal ? textField(totalAmount) : fieldNa,
    首次成功下发时间: issuedAt ? fieldVal(issuedAt.toISOString()) : fieldEmpty,
    来源最晚交期: isNormal && dueDate ? fieldVal(dueDate) : fieldEmpty,
    货期天数: isNormal && leadDays != null ? fieldVal(String(leadDays)) : fieldEmpty,
    日期计算依据: dateBasis,
    供应商备注: notesText ? fieldVal(notesText) : fieldEmpty,
    附件清单: input.attachments ?? [],
    附件资料状态: input.attachmentsComplete === false ? '待补' : '完整',
    ...(input.imageColumns ? { 图片栏状态: input.imageColumns } : {}),
    来源更新时间: updatedAtIso,
    最近相关导出批次: input.exportBatchId ?? '',
    来源核对警告: [...new Set(warnings)],
  }
}
