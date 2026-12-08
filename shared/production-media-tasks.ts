export const PRODUCTION_MEDIA_KINDS = ['all', 'product', 'mold'] as const
export type ProductionMediaKind = (typeof PRODUCTION_MEDIA_KINDS)[number]

export type ProductionMediaTask = {
  id: string
  businessId: string | null
  sku: string | null
  businessSku: string | null
  followerSku: string | null
  mabangOrder: string | null
  orderType: string | null
  kind: 'product' | 'mold'
  needsProductImages?: boolean
  image: string | null
  productionRequirements: string | null
  followerRequirements: string | null
  createdAt: string
}

export type ProductionMediaTaskResponse = { records: ProductionMediaTask[]; total: number; page: number; pageSize: number }
