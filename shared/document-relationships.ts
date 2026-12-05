export const documentKinds = ['quotation', 'production', 'labor', 'contract'] as const
export type DocumentKind = typeof documentKinds[number]
export type DocumentRef = { kind: DocumentKind; id: string }
export type DocumentNode = DocumentRef & { businessId: string | null; sku?: string | null }
export type DocumentDirection = 'upstream' | 'downstream'

export const documentKindLabels: Record<DocumentKind, string> = {
  quotation: '报价单', production: '生产单', labor: '工费单', contract: '合同',
}

export const documentRelationshipLabels = {
  quote_copy: '复制报价', quote_sync: '同步报价资料', labor_quote_sync: '同步工费资料到报价',
  quote_order: '下生产单', related_quote: '关联报价', production_bulk: '样品转大货',
  production_resubmit: '再次提交', production_derived: '派生生产单',
  production_labor: '生成工费单', labor_increase: '涨价工费',
  labor_production_increase: '涨价生成生产单', production_increase: '涨价派生', labor_sync: '同步工费资料',
  labor_contract: '关联供应商合同', production_contract: '直接合同下单',
} as const

export type DocumentRelationship = {
  node: DocumentNode
  relations: Array<keyof typeof documentRelationshipLabels>
}

export type DocumentRelationshipPage = {
  root: DocumentNode
  items: DocumentRelationship[]
  hasMore: boolean
}

export type DocumentRelationshipGraph = {
  root: DocumentNode
  nodes: DocumentNode[]
  edges: Array<{ from: DocumentRef; to: DocumentRef; relations: DocumentRelationship['relations'] }>
}
