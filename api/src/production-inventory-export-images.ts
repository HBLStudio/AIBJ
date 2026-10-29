import sharp from 'sharp'

export type ProductionInventoryImageRef = { fileToken: string; name?: string }
export type ProductionInventoryCombinedImage = { buffer: Buffer; extension: 'png' }

export async function combineProductionInventoryImages(groups: Array<ProductionInventoryImageRef[]>, load: (ref: ProductionInventoryImageRef) => Promise<Buffer | null>): Promise<ProductionInventoryCombinedImage | null> {
  const sources: Buffer[] = []
  for (const group of groups) {
    const ref = group[0]
    if (!ref) {
      sources.push(Buffer.alloc(0))
      continue
    }
    sources.push((await load(ref)) ?? Buffer.alloc(0))
  }
  if (!sources.some((source) => source.length)) return null
  const width = 1200
  const height = 720
  const tileWidth = Math.floor(width / 3)
  const tileHeight = height - 24
  const composites: sharp.OverlayOptions[] = []
  for (const [index, source] of sources.entries()) {
    if (!source.length) continue
    try {
      const tile = await sharp(source).resize(tileWidth - 24, tileHeight - 24, { fit: 'contain', background: '#ffffff' }).png().toBuffer()
      composites.push({ input: tile, left: index * tileWidth + 12, top: 12 })
    } catch {
      // An invalid or unavailable attachment should not block the rest of the export.
    }
  }
  if (!composites.length) return null
  const buffer = await sharp({ create: { width, height, channels: 4, background: '#ffffff' } }).composite(composites).png().toBuffer()
  return { buffer, extension: 'png' }
}
