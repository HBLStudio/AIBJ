export type DetailImage = {
  url: string
  name?: string
  id?: string
}

export function wrapImageIndex(index: number, length: number): number {
  if (length <= 0 || !Number.isFinite(index)) return 0
  return ((Math.trunc(index) % length) + length) % length
}

export function imageCountLabel(index: number, length: number): string {
  if (length <= 0) return ''
  return `${wrapImageIndex(index, length) + 1} / ${length}`
}

export function detailImageTabLabel(label: string, count: number): string {
  if (!count) return `${label}（无）`
  return count > 1 ? `${label} ${count}` : label
}

export function imagesForPreview(
  images: DetailImage[] | undefined | null,
  fallbackUrl: string | null | undefined,
  fallbackName: string,
): DetailImage[] {
  if (images?.length) return images
  return fallbackUrl ? [{ url: fallbackUrl, name: fallbackName }] : []
}
