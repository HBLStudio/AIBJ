import sharp from 'sharp'

export type ProductionInventoryImageRef = { fileToken: string; name?: string }
export type ProductionInventoryCombinedImage = { buffer: Buffer; extension: 'png' }

export async function combineProductionInventoryImages(groups: Array<ProductionInventoryImageRef[]>, load: (ref: ProductionInventoryImageRef) => Promise<Buffer | null>): Promise<ProductionInventoryCombinedImage | null> {
  const productImages = groups[0] ?? []
  const otherImages = groups.slice(1).map((group) => group[0] ?? null)
  const productSources = await Promise.all(productImages.map(async (ref) => (await load(ref)) ?? Buffer.alloc(0)))
  const otherSources = await Promise.all(otherImages.map(async (ref) => ref ? ((await load(ref)) ?? Buffer.alloc(0)) : Buffer.alloc(0)))
  const productCount = productSources.length
  const sources = [...productSources, ...otherSources]
  if (!sources.some((source) => source.length)) return null
  const width = 1200
  const height = 720
  const productWidth = Math.floor(width / 3)
  const productTileHeight = Math.floor((height - 24) / Math.max(productCount, 1))
  const otherWidth = Math.floor((width - productWidth) / 2)
  const composites: sharp.OverlayOptions[] = []
  for (const [index, source] of sources.entries()) {
    if (!source.length) continue
    try {
      const isProduct = index < productCount
      const tileWidth = isProduct ? productWidth : otherWidth
      const tileHeight = isProduct ? productTileHeight : height
      const left = isProduct ? 0 : productWidth + (index - productCount) * otherWidth
      const top = isProduct ? 12 + index * productTileHeight : 12
      const tile = await sharp(source).resize(tileWidth - 24, tileHeight - 24, { fit: 'contain', background: '#ffffff' }).png().toBuffer()
      composites.push({ input: tile, left: left + 12, top })
    } catch {
      // An invalid or unavailable attachment should not block the rest of the export.
    }
  }
  if (!composites.length) return null
  const buffer = await sharp({ create: { width, height, channels: 4, background: '#ffffff' } }).composite(composites).png().toBuffer()
  return { buffer, extension: 'png' }
}
