import { quoteImageIdentity } from './quote-store-formatters.js'

export function selectProductionOrderQuoteImages(images: Array<Record<string, unknown>>, keepIds?: string[]) {
  if (keepIds === undefined) return { images, error: null }
  const uniqueIds = new Set(keepIds)
  if (uniqueIds.size !== keepIds.length) return { images: [], error: 'production_order_product_images_invalid' }
  const byId = new Map(images.flatMap((image) => {
    const id = quoteImageIdentity(image)
    return id ? [[id, image] as const] : []
  }))
  if (keepIds.some((id) => !byId.has(id))) return { images: [], error: 'production_order_product_images_invalid' }
  return { images: keepIds.map((id) => byId.get(id)!), error: null }
}
