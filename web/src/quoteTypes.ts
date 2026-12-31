import type { QuoteCalculation } from '../../shared/quote-calculation'

export const MAX_QUOTE_EXPORT_RECORDS = 100

export type QuoteRow = {
  recordScope?: 'regular' | 'test'
  businessId?: string | null
  feishuRecordId: string | null
  bitableRecordUrl?: string | null
  localId: string | null
  item: string
  style: string
  customer: string
  sku?: string
  material: string
  amount: string
  status: string
  orderStatus?: string | null
  hasProductionOrder?: boolean
  image: string | null
  images?: Array<{ url: string; name?: string; id?: string }>
  cadImages?: Array<{ url: string; name?: string; id?: string }>
  submittedAt: string
  reviewSubmittedAt?: string | null
  urgentAt?: string | null
  approvedAt?: string | null
  returnedAt?: string | null
  submittedByName?: string | null
  submittedByUnionId?: string | null
  submittedByAvatarUrl?: string | null
  approvedByName?: string | null
  approvedByUnionId?: string | null
  approvedByAvatarUrl?: string | null
  returnedByName?: string | null
  returnedByUnionId?: string | null
  returnedByAvatarUrl?: string | null
  totalWeight?: string | null
  metalPrice?: { silverPrice: string | null; goldPrice: string | null } | null
  purchaseCost?: string | null
  designFees?: { plateFee: string | null; drawingFee: string | null } | null
  description: string
  salesperson?: string | null
  salespersonUnionId?: string | null
  salespersonAvatarUrl?: string | null
  quoter?: string | null
  quoterUnionId?: string | null
  quoterAvatarUrl?: string | null
  recognitionStatus?: string | null
  recognitionStartedAt?: string | null
  recognitionCompletedAt?: string | null
  recognitionViewedAt?: string | null
  recognitionResult?: string | null
  castingWeight?: string
  specification?: string
  qualityRequirement?: string
  pricingWeightMismatch?: { current: number; priced: number } | null
  legacySystemId?: string | null
  legacyQuoteUrl?: string | null
  recognitionDetails?: Array<{
    key: string
    label: string
    value: string
    itemIndex?: number
    itemCount?: number
    imageUrl?: string
  }>
  canEdit?: boolean
  hasWorkspaceEditor?: boolean
  canAccessForWorkflow?: boolean
  canEditForWorkflow?: boolean
  canEditImages?: boolean
  canEditCadImages?: boolean
  canCopy?: boolean
  canDelete?: boolean
  calculation?: QuoteCalculation
}

export type QuoteSyncPreview = {
  draftId: string
  source: { recordId: string; customer: string; updatedAt: string | Date }
  product: { customer: string; specification: string; qualityRequirement: string; castingWeight: string }
  rows: Array<Record<string, unknown>>
  pricing: { silverPrice: string; silverPriceSource: 'auto' | 'manual'; goldPrice: string; quoteQuantity: string; links: string[] }
  recognitionResult?: string
}
