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
  description: z.string().trim().max(10_000).optional(),
  specification: z.string().trim().max(500).optional(),
  qualityRequirement: z.string().trim().refine((value) => !value || ['普通品质', '高品质'].includes(value)).optional(),
  castingWeight: z.string().trim().max(40).refine((value) => !value || /^\d+(?:\.\d+)?$/.test(value)).optional(),
  customer: z.string().trim().max(200).optional(),
  sku: z.string().trim().max(200).optional(),
  material: z.string().trim().max(100).optional(),
  style: z.string().trim().max(100).optional(),
  kGoldPlainChainBusinessId: z.string().trim().min(1).max(40).optional(),
}).strict()
