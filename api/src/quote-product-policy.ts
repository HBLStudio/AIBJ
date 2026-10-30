import { z } from 'zod'

export type ProductDetailUpdate = {
  description?: string
  specification?: string
  qualityRequirement?: string
  castingWeight?: string
  customer?: string
  sku?: string
  material?: string
  style?: string
  kGoldPlainChainBusinessId?: string
}

export const productDetailSchema = z.object({
  description: z.string().trim().max(10_000, '产品描述不能超过10000个字符。').optional(),
  specification: z.string().trim().max(500, '规格不能超过500个字符。').optional(),
  qualityRequirement: z.string().trim().refine((value) => !value || ['普通品质', '高品质'].includes(value), '品质要求请选择普通品质或高品质。').optional(),
  castingWeight: z.string().trim().max(40, '倒模重量不能超过40个字符。').refine((value) => !value || /^\d+(?:\.\d+)?$/.test(value), '倒模重量请填写非负整数或小数，例如3或3.5。').optional(),
  customer: z.string().trim().max(200, '客户名称不能超过200个字符。').optional(),
  sku: z.string().trim().max(200, 'SKU不能超过200个字符。').optional(),
  material: z.string().trim().max(100, '材质不能超过100个字符。').optional(),
  style: z.string().trim().max(100, '款式不能超过100个字符。').optional(),
  kGoldPlainChainBusinessId: z.string().trim().min(1, '请选择上架款K金素链。').max(40, '上架款K金素链记录ID不能超过40个字符。').optional(),
}).strict()

const fieldLabels: Record<string, string> = {
  description: '产品描述', specification: '规格', qualityRequirement: '品质要求', castingWeight: '倒模重量',
  customer: '客户名称', sku: 'SKU', material: '材质', style: '款式', kGoldPlainChainBusinessId: '上架款K金素链记录ID',
}

export function productDetailValidationMessage(error: z.ZodError): string {
  return [...new Set(error.issues.map((issue) => {
    if (issue.code === 'unrecognized_keys') return '报价包含不支持的字段，请刷新页面后重试。'
    const label = fieldLabels[String(issue.path[0])]
    if (!label) return '报价字段格式不正确，请刷新页面后重试。'
    return issue.code === 'invalid_type' ? `${label}必须为文本，请刷新页面后重试。` : issue.message
  }))].join(' ')
}
