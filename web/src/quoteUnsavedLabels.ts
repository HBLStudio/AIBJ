const PRODUCT_FIELD_LABELS: Record<string, string> = {
  material: '材质',
  style: '款式',
  specification: '规格',
  qualityRequirement: '品质要求',
  castingWeight: '倒模重量',
  customer: '客户名称',
  sku: 'SKU',
  description: '产品描述',
}

export function quoteUnsavedLabels(input: {
  productFields?: string[]
  catalogSelection?: boolean
  pricingFields?: string[]
  detailGroups?: string[]
  syncDraft?: boolean
}) {
  const labels = [
    ...(input.productFields ?? []).map((field) => PRODUCT_FIELD_LABELS[field] ?? field),
    ...(input.catalogSelection ? ['SKU目录关联'] : []),
    ...(input.pricingFields ?? []),
    ...(input.detailGroups ?? []),
    ...(input.syncDraft ? ['同步报价明细'] : []),
  ]
  return [...new Set(labels)]
}
