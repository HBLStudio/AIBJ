import type { ProductionAttachment, ProductionDetail } from './productionWorkspaceTypes'

export type ProductionImageTab = 'product' | 'cad' | 'sample'

export const PRODUCTION_IMAGE_TABS: Array<{ id: ProductionImageTab; label: string }> = [
  { id: 'product', label: '产品图' },
  { id: 'cad', label: 'CAD图' },
  { id: 'sample', label: '样品图' },
]

export function productionImagesFor(detail: ProductionDetail, tab: ProductionImageTab): ProductionAttachment[] {
  if (tab === 'cad') return detail.cadImages ?? []
  if (tab === 'sample') return detail.sampleImages ?? []
  if (detail.productImages?.length) return detail.productImages
  return detail.image ? [{ url: detail.image, name: '产品图', fileToken: 'product' }] : []
}

export function firstProductionImageTab(detail: ProductionDetail): ProductionImageTab {
  for (const tab of PRODUCTION_IMAGE_TABS) {
    if (productionImagesFor(detail, tab.id).length) return tab.id
  }
  return 'product'
}

export function productionPreferredImageTab(input: {
  needsFiles?: 'cad' | 'sample' | null
  primaryAction?: string | null
}): ProductionImageTab {
  if (input.needsFiles === 'cad' || input.primaryAction === 'confirm_cad') return 'cad'
  if (input.needsFiles === 'sample' || input.primaryAction === 'confirm_sample') return 'sample'
  return 'product'
}

export function nextProductionImageTab(applied: ProductionImageTab | null, preferred: ProductionImageTab): ProductionImageTab | null {
  return applied === preferred ? null : preferred
}

export function productionImageTabEnabled(
  tab: ProductionImageTab,
  images: ProductionAttachment[] | undefined,
  allowEmpty = false,
) {
  if (tab === 'product' || allowEmpty) return true
  return Boolean(images?.length)
}

export function productionImageTabLabel(label: string, images: ProductionAttachment[] | undefined | null): string {
  const count = images?.length ?? 0
  if (!count) return `${label}（无）`
  return count > 1 ? `${label} ${count}` : label
}
