import type { LaborDetail, LaborImage, LaborImageTab } from './laborTypes'

export const LABOR_IMAGE_TABS: Array<{ id: LaborImageTab; label: string }> = [
  { id: 'product', label: '产品图' },
  { id: 'packaging', label: '包装图' },
  { id: 'logo', label: 'LOGO图' },
  { id: 'cad', label: 'CAD图' },
  { id: 'finalConfirmation', label: '最终确认图片' },
]

export type LaborImageDetail = Pick<LaborDetail, 'productImages' | 'packagingImages' | 'logoImages' | 'cadImages' | 'finalConfirmationImages'>

export function laborImagesFor(detail: LaborImageDetail, tab: LaborImageTab): LaborImage[] {
  if (tab === 'packaging') return detail.packagingImages ?? []
  if (tab === 'logo') return detail.logoImages ?? []
  if (tab === 'cad') return detail.cadImages ?? []
  if (tab === 'finalConfirmation') return detail.finalConfirmationImages ?? []
  return detail.productImages ?? []
}

export function laborAllImages(detail: LaborImageDetail): LaborImage[] {
  const seen = new Set<string>()
  return LABOR_IMAGE_TABS.flatMap((tab) => laborImagesFor(detail, tab.id)).filter((image) => {
    if (!image.url || seen.has(image.url)) return false
    seen.add(image.url)
    return true
  })
}

export function laborWarmPreviewImages(
  detail: LaborImageDetail,
  imageTab: LaborImageTab,
  imageIndex: number,
): LaborImage[] {
  const shown = new Set<string>()
  for (const tab of LABOR_IMAGE_TABS) {
    const images = laborImagesFor(detail, tab.id)
    const image = tab.id === imageTab ? images[imageIndex] ?? images[0] : images[0]
    if (image?.url) shown.add(image.url)
  }
  return laborAllImages(detail).filter((image) => !shown.has(image.url))
}

export function laborImageTabLabel(label: string, images: LaborImage[] | undefined | null): string {
  const count = images?.length ?? 0
  if (!count) return `${label}（无）`
  return count > 1 ? `${label} ${count}` : label
}

export function laborImageTabEnabled(images: LaborImage[] | undefined | null): boolean {
  return Boolean(images?.length)
}

export function firstLaborImageTab(detail: LaborImageDetail): LaborImageTab {
  if (detail.productImages?.length) return 'product'
  if (detail.packagingImages?.length) return 'packaging'
  if (detail.logoImages?.length) return 'logo'
  if (detail.cadImages?.length) return 'cad'
  if (detail.finalConfirmationImages?.length) return 'finalConfirmation'
  return 'product'
}
