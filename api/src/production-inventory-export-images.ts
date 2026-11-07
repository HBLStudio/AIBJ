import sharp from 'sharp'

export type ProductionInventoryImageRef = { fileToken: string; name?: string }
export type ProductionInventoryImage = { buffer: Buffer; width: number; height: number }
export type ProductionInventoryImageLoader = (ref: ProductionInventoryImageRef) => Promise<Buffer | null>

export async function prepareProductionInventoryImages(
  refs: ProductionInventoryImageRef[],
  load: ProductionInventoryImageLoader,
  onFailure?: (name: string) => void,
) {
  const images: ProductionInventoryImage[] = []
  const notes: string[] = []
  for (const [index, ref] of refs.entries()) {
    try {
      const source = await load(ref)
      if (!source?.length) throw new Error('image_unavailable')
      const { data, info } = await sharp(source).rotate()
        .resize({ width: 480, height: 320, fit: 'inside', withoutEnlargement: true })
        .png().toBuffer({ resolveWithObject: true })
      images.push({ buffer: data, width: info.width, height: info.height })
    } catch {
      const name = ref.name || `图片${index + 1}`
      notes.push(`${name}（图片未导出，请重试或在系统查看原图）`)
      onFailure?.(name)
    }
  }
  return { images, text: notes.join('\n') }
}
