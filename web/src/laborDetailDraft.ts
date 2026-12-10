import { numericCastingWeight, qualityRequirementValue } from './quote-detail-format'
import type { LaborDetail } from './laborTypes'

export const LABOR_CLIENT_SAVE_FIELDS = [
  '工费', '给供应商的版费', '修改供应商',
  '银价', '链接', '半成品重量',
  '材质', '款式', '规格', '品质要求', '客户名称', '下单数量', '倒模重量', '克重', '金价',
  '最终价格', '最终版费', '样品费', '生产要求',
] as const

export function laborDraftFromDetail(next: LaborDetail): Record<string, string> {
  return {
    'SKU': next.sku ?? '', '生产要求': next.productionRequirements ?? '', '规格': next.specification ?? '', '品质要求': qualityRequirementValue(next.qualityRequirement), '客户名称': next.customerName ?? '', '下单数量': next.quoteQuantity || next.quantity || '', '倒模重量': numericCastingWeight(next.castingWeight), '半成品重量': next.semiFinishedWeight ?? '', '银价': next.silverPrice ?? '', '金价': next.goldPrice ?? '', '链接': next.quoteLink ?? '', '报价信息': next.quoteInfo ?? '', '供应商': next.supplierName ?? '', '订单类型': next.orderType ?? '',
    '工费': next.laborFee ?? '', '给供应商的版费': next.supplierPlateFee ?? '', '最终价格': next.finalPrice ?? '', '最终版费': next.finalPlateFee ?? '', '样品费': next.sampleFee ?? '', '预计到仓库时间': next.expectedWarehouseTime ?? '', '跟单备注': next.followerNote ?? '', '业务备注': next.businessNote ?? '', '修改供应商': next.modifiedSupplier || (next.laborType === '涨价工费' ? (next.supplierName ?? '') : ''),
    '材质': next.material ?? '', '款式': next.style ?? '', '克重': next.gramWeight ?? '',
  }
}

export function laborDraftChanges(
  draft: Record<string, string>,
  original: Record<string, string>,
  requirementsOnly = false,
  allowedFields?: readonly string[],
) {
  const fields: Record<string, string> = {}
  const keys = allowedFields ?? (requirementsOnly ? ['生产要求'] : LABOR_CLIENT_SAVE_FIELDS)
  for (const key of keys) {
    // This value is persisted by the detail calculation, never by a text field save.
    if (key === '半成品重量') continue
    if (key === 'SKU') {
      const next = (draft[key] ?? '').trim()
      if (next !== (original[key] ?? '').trim()) fields[key] = next
      continue
    }
    const next = draft[key] ?? ''
    if (next !== (original[key] ?? '')) fields[key] = next
  }
  const includeGoldPrice = !requirementsOnly && (!allowedFields || allowedFields.includes('金价'))
  const goldPrice = (draft.金价 ?? '').trim()
  if (goldPrice && includeGoldPrice) fields.金价 = goldPrice
  return fields
}

export function laborCalculationFieldOverrides(draft: Record<string, string>) {
  return {
    ...(draft.银价?.trim() ? { 银价: draft.银价 } : {}),
    ...(Object.hasOwn(draft, '倒模重量') ? { 倒模重量: draft.倒模重量 } : {}),
    ...(draft.金价?.trim() ? { 足金金价: draft.金价 } : {}),
    ...(draft.规格?.trim() ? { 规格: draft.规格 } : {}),
  }
}

export const laborActionLabels: Record<string, string> = {
  submit_review: '提交审核',
  urgent: '加急',
  withdraw_review: '撤回审核',
  withdraw_approval: '撤回审核',
  approve: '审核通过',
  return: '退回报价',
  return_to_follower: '退回跟单',
  update_labor: '更新工费',
  increase_labor: '涨价工费',
}
