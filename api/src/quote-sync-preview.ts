import { quoteFieldText, mergeQuoteSyncStoredRows, syncProductPreview, syncRowsForScope } from './quote-sync-utils.js'
import { quoteSyncFields } from './quote-sync-fields.js'

function mergedSyncPreviewRows(
  targetRows: unknown,
  sourceRows: unknown,
  targetMaterial: string,
  targetStyle: string,
  sourceMaterial: string,
  scope: Parameters<typeof syncRowsForScope>[1],
) {
  return syncRowsForScope(mergeQuoteSyncStoredRows(targetRows, sourceRows, targetMaterial, targetStyle, sourceMaterial), scope)
}

export function quoteSyncDraftPreview(input: {
  draftId: string
  sourceType?: 'quote' | 'labor'
  source: { feishu_record_id?: string | null; id: string; updated_at: Date | string }
  sourceFields: Record<string, unknown>
  targetFields: Record<string, unknown>
  targetRows: unknown
  sourceRows: unknown
  material: string
  style: string
  scope: Parameters<typeof syncRowsForScope>[1]
}) {
  const salesOnly = input.scope.hasSalesRole && !input.scope.hasQuoterRole && !input.scope.isSuperAdmin
  return {
    draftId: input.draftId,
    source: {
      type: input.sourceType ?? 'quote',
      recordId: input.source.feishu_record_id ?? input.source.id,
      customer: quoteFieldText(input.sourceType === 'labor' ? input.sourceFields.SKU : input.sourceFields.客户名称) || '未填写',
      updatedAt: input.source.updated_at,
    },
    product: syncProductPreview(quoteSyncFields(input.targetFields, input.sourceFields)),
    rows: mergedSyncPreviewRows(input.targetRows, input.sourceRows, input.material, input.style, quoteFieldText(input.sourceFields.材质), input.scope),
    pricing: {
      silverPrice: quoteFieldText(input.targetFields.银价),
      silverPriceSource: input.targetFields.银价来源 === 'manual' ? 'manual' : 'auto',
      goldPrice: salesOnly ? '' : quoteFieldText(input.targetFields.足金金价),
      quoteQuantity: quoteFieldText(input.targetFields.报价数量),
      links: salesOnly ? [] : (Array.isArray(input.targetFields.链接) ? input.targetFields.链接 : []),
    },
    recognitionResult: salesOnly ? undefined : quoteFieldText(input.targetFields.识别结果),
  }
}
