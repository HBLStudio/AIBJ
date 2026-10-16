export type PreviewImage = {
  url: string
  name?: string
}

export function normalizePreviewImages(images: PreviewImage | PreviewImage[] | null | undefined): PreviewImage[] {
  const list = Array.isArray(images) ? images : images ? [images] : []
  return list.filter((item): item is PreviewImage => Boolean(item?.url))
}
