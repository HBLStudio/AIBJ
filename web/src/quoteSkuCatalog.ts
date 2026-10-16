import { isPlainChainStyle, parseKGoldPlainChainSnapshot, type KGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain'
import { isGoldMaterial } from '../../shared/quote-calculation'
import { normalizeMaterial } from '../../shared/quote-product-options'
import type { ReferenceTableRecord } from './ReferenceTableModal'

export function isKGoldPlainChainPickerEligible(material: string, style: string) {
  return isGoldMaterial(material) && isPlainChainStyle(style)
}

export function canPickKGoldPlainChainCatalog(canEdit: boolean, isSalesView: boolean, material: string, style: string) {
  return canEdit && !isSalesView && isKGoldPlainChainPickerEligible(material, style)
}

export function fieldsFromReferenceRecord(record: ReferenceTableRecord) {
  return Object.fromEntries(record.fields.map((field) => [field.label, field.value]))
}

export function kGoldPlainChainSnapshotFromPickerRecord(record: ReferenceTableRecord): KGoldPlainChainSnapshot | null {
  return parseKGoldPlainChainSnapshot({
    businessId: record.businessId,
    ...fieldsFromReferenceRecord(record),
  })
}

export function catalogMaterialFromPickerRecord(record: ReferenceTableRecord) {
  return normalizeMaterial(fieldsFromReferenceRecord(record).材质)
}
