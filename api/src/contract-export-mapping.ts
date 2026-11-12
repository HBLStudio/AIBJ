import { contractExportImageGroups } from './contract-export-creation-images.js'
import { contractExportFollowerName } from './contract-export-people.js'
import type { ContractExportImageRef, ContractExportRecord } from './contract-export-workbook.js'
import { withSilverInventoryRemark } from './contract-export-notes.js'
import { contractExportWeightFields } from './contract-export-weights.js'
import { laborRelatedCalculationFields } from './labor-material.js'
import { getGoldValueRule, isGoldMaterial } from '../../shared/quote-calculation.js'
import { getKGoldPlainChainFineness, parseKGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain.js'
import { mapLaborDetail, numericOrNull, payloadNumber, type RelatedQuoteSnapshot } from './labor-workspace-map.js'
import { displayProductionOrderType, parseMaybeJson, payloadFieldText, payloadFields } from './new-quote-fields.js'
import { normalizeQuoteImageMetadata } from './quote-store-formatters.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import type { PurchaseExportRecord } from './purchase-export-workbook.js'

function attachmentRefs(value: unknown): ContractExportImageRef[] {
  return normalizeQuoteImageMetadata(parseMaybeJson(value)).flatMap((attachment) => {
    const fileToken = String(
      attachment.file_token ?? attachment.attachmentToken ?? attachment.id ?? attachment.asset_id ?? '',
    ).trim()
    if (!fileToken) return []
    return [{
      fileToken,
      name: typeof attachment.name === 'string' ? attachment.name : undefined,
      ...(typeof attachment.extra === 'string' ? { extra: attachment.extra } : {}),
    }]
  })
}

function uniqueAttachmentRefs(
  groups: Array<{ value: unknown; kind: NonNullable<ContractExportImageRef['kind']> }>,
): ContractExportImageRef[] {
  const seen = new Set<string>()
  const refs: ContractExportImageRef[] = []
  for (const group of groups) {
    for (const ref of attachmentRefs(group.value)) {
      if (seen.has(ref.fileToken)) continue
      seen.add(ref.fileToken)
      refs.push({ ...ref, kind: group.kind })
    }
  }
  return refs
}

function numberOrZero(...values: Array<number | string | null | undefined>): number {
  for (const value of values) {
    const parsed = typeof value === 'number' || typeof value === 'string' ? numericOrNull(value) : null
    if (parsed !== null) return parsed
  }
  return 0
}

function productionOrderFields(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return { ...(value as Record<string, unknown>), ...payloadFields(value) }
}

function systemProductionFinalConfirmationImages(row: Pick<LaborQueryRow, 'production_source_origin' | 'legacy_labor_id' | 'production_order_payload'>) {
  if (row.production_source_origin !== 'local_production_order' || row.legacy_labor_id) return []
  const productionFields = productionOrderFields(row.production_order_payload)
  return uniqueAttachmentRefs([{ value: productionFields.finalConfirmationImages, kind: 'cad' }])
}

export function toContractExportRecord(
  row: LaborQueryRow,
  related?: RelatedQuoteSnapshot | null,
  supplierNotes = '',
  supplierNoteImages: ContractExportImageRef[] = [],
  followerNames?: ReadonlyMap<string, string>,
): ContractExportRecord {
  const fields = payloadFields(row.fields)
  const detail = mapLaborDetail(row, related)
  const laborFee = numberOrZero(row.final_price, payloadNumber(fields.工费))
  const versionFee = numberOrZero(row.final_plate_fee, row.legacy_labor_id ? null : payloadNumber(fields.给供应商的版费))
  const quantity = numberOrZero(payloadNumber(fields.数量), payloadFieldText(fields.数量))
  const finalConfirmationImages = systemProductionFinalConfirmationImages(row)
  return {
    material: detail.material ?? '',
    supplier: payloadFieldText(fields.修改供应商) || row.supplier_name || '',
    sku: payloadFieldText(fields.SKU) ?? '',
    productionRequirements: detail.productionRequirements ?? '',
    quantity,
    laborFee,
    versionFee,
    orderType: displayProductionOrderType(fields.订单类型),
    handler: contractExportFollowerName(row, 'supplier-contract', followerNames),
    quoteNotes: withSilverInventoryRemark(detail.productionRequirements, supplierNotes),
    cadImages: finalConfirmationImages.length ? finalConfirmationImages : uniqueAttachmentRefs(
      contractExportImageGroups(fields, detail.material ?? '', Boolean(detail.designDevUpload)),
    ),
    supplierRemarkImages: supplierNoteImages,
    ...contractExportWeightFields({
      material: detail.material ?? '',
      quantity,
      castingWeight: detail.castingWeight,
      semiFinishedWeight: detail.semiFinishedWeight,
      calculationSemiFinishedWeight: laborRelatedCalculationFields(related).半成品重量,
      detailRows: detail.detailRows,
    }),
  }
}

function numberOrEmpty(...values: unknown[]): number | '' {
  for (const value of values) {
    const parsed = numericOrNull(value)
    if (parsed !== null) return parsed
  }
  return ''
}

function calculationRecord(related: RelatedQuoteSnapshot | null | undefined) {
  return related?.calculation_inputs && typeof related.calculation_inputs === 'object' && !Array.isArray(related.calculation_inputs)
    ? related.calculation_inputs as Record<string, unknown>
    : {}
}

function calculationBreakdownNumber(related: RelatedQuoteSnapshot | null | undefined, key: string) {
  const breakdown = calculationRecord(related).breakdown
  return breakdown && typeof breakdown === 'object' && !Array.isArray(breakdown)
    ? numericOrNull((breakdown as Record<string, unknown>)[key])
    : null
}

function purchaseFollowerSku(fields: Record<string, unknown>, productionFields: Record<string, unknown>) {
  return payloadFieldText(productionFields['SKU(跟单提供)'])
    || payloadFieldText(productionFields['SKU（跟单提供）'])
    || payloadFieldText(productionFields['SKU(跟单填写)'])
    || payloadFieldText(productionFields['SKU（跟单填写）'])
    || payloadFieldText(productionFields.followerSku)
    || payloadFieldText(fields['SKU(跟单提供)'])
    || payloadFieldText(fields['SKU（跟单提供）'])
    || ''
}

function purchaseFollowerRequirements(fields: Record<string, unknown>, productionFields: Record<string, unknown>) {
  return payloadFieldText(productionFields['生产要求（跟单填写）'])
    || payloadFieldText(productionFields['生产要求(跟单填写)'])
    || payloadFieldText(productionFields.followerRequirements)
    || payloadFieldText(fields['生产要求（跟单填写）'])
    || payloadFieldText(fields['生产要求(跟单填写)'])
    || ''
}

export function toPurchaseExportRecord(
  row: LaborQueryRow,
  related?: RelatedQuoteSnapshot | null,
  supplierNotes = '',
  supplierNoteImages: ContractExportImageRef[] = [],
  followerNames?: ReadonlyMap<string, string>,
): PurchaseExportRecord {
  const base = toContractExportRecord(row, related, supplierNotes, supplierNoteImages)
  const fields = payloadFields(row.fields)
  const productionFields = productionOrderFields(row.production_order_payload)
  const detail = mapLaborDetail(row, related)
  const calculationFields = laborRelatedCalculationFields(related)
  const material = detail.material || payloadFieldText(productionFields.材质) || payloadFieldText(fields.材质) || ''
  const castingWeight = numericOrNull(detail.castingWeight) ?? numericOrNull(calculationFields.倒模重量)
  const semiFinishedWeight = numericOrNull(detail.semiFinishedWeight) ?? numericOrNull(calculationFields.半成品重量)
  const totalWeight = castingWeight == null && semiFinishedWeight == null
    ? ''
    : (castingWeight ?? 0) + (semiFinishedWeight ?? 0)
  const goldRule = getGoldValueRule(material)
  const snapshot = parseKGoldPlainChainSnapshot(calculationFields.上架款K金素链)
  const fineness = getKGoldPlainChainFineness(material) ?? goldRule?.fineness ?? null
  const loss = numericOrNull(calculationFields.损耗) ?? snapshot?.损耗 ?? goldRule?.loss ?? null
  const finalConfirmationImages = systemProductionFinalConfirmationImages(row)
  const cadImages = finalConfirmationImages.length
    ? finalConfirmationImages
    : [productionFields.CAD图, productionFields.cadImages, fields.CAD图]
      .map((value) => uniqueAttachmentRefs([{ value, kind: 'cad' }]))
      .find((images) => images.length > 0)
      ?? [productionFields.产品图, productionFields.productImages, fields.产品图]
        .map((value) => uniqueAttachmentRefs([{ value, kind: 'product' }]))
        .find((images) => images.length > 0)
      ?? []
  const purchaseRecord = {
    material,
    supplier: base.supplier,
    followerSku: row.labor_status === '审核通过'
      ? payloadFieldText(fields.SKU) ?? ''
      : purchaseFollowerSku(fields, productionFields),
    followerRequirements: row.labor_status === '审核通过'
      ? detail.productionRequirements ?? ''
      : purchaseFollowerRequirements(fields, productionFields),
    quantity: base.quantity,
    silverPrice: numberOrEmpty(detail.silverPrice, calculationFields.银价),
    // Purchase templates must distinguish an unpriced item from an explicitly free one.
    laborFee: numberOrEmpty(row.final_price, payloadNumber(fields.工费)),
    handler: contractExportFollowerName(row, 'purchase', followerNames),
    quoteNotes: withSilverInventoryRemark(
      row.labor_status === '审核通过' ? detail.productionRequirements : purchaseFollowerRequirements(fields, productionFields),
      supplierNotes,
    ),
    cadImages,
    goldWeight: isGoldMaterial(material) ? totalWeight : '',
    totalGoldWeight: isGoldMaterial(material) && typeof totalWeight === 'number' ? totalWeight * base.quantity : '',
    fineness: isGoldMaterial(material) ? material : '',
    goldPrice: isGoldMaterial(material) ? numberOrEmpty(detail.goldPrice, calculationFields.足金金价, calculationFields.金价) : '',
    chainLossToGold: isGoldMaterial(material) && fineness != null && loss != null ? fineness * loss : '',
    supplementFee: isGoldMaterial(material) ? (calculationBreakdownNumber(related, '补口费') ?? numberOrEmpty(calculationFields.补口费)) : '',
    singleTotalPrice: isGoldMaterial(material) ? (numericOrNull(calculationRecord(related).result) ?? numericOrNull(related?.final_amount) ?? '') : '',
  } satisfies PurchaseExportRecord
  return purchaseRecord
}

