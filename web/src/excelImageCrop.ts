export function excelImageCropRect(xml: string, width: number, height: number) {
  const attrs = /<(?:\w+:)?srcRect\b([^>]*)\/?\s*>/.exec(xml)?.[1]
  if (attrs == null) return null
  const values = ['l', 't', 'r', 'b'].map((key) => {
    const value = new RegExp(`\\b${key}="([^"]*)"`).exec(attrs)?.[1]
    return value == null ? 0 : Number(value)
  })
  const [left, top, right, bottom] = values as [number, number, number, number]
  if (values.some((value) => !Number.isFinite(value) || value < -100000 || value > 100000) || left + right >= 100000 || top + bottom >= 100000 || left + right < -100000 || top + bottom < -100000) return null
  return { x: width * left / 100000, y: height * top / 100000, width: width * (100000 - left - right) / 100000, height: height * (100000 - top - bottom) / 100000 }
}

export async function cropExcelImage(url: string, xml: string): Promise<string> {
  if (!/<(?:\w+:)?srcRect\b/.test(xml)) return url
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const rect = excelImageCropRect(xml, image.naturalWidth, image.naturalHeight)
    if (!rect || rect.width < 1 || rect.height < 1) throw new Error('invalid crop')
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(rect.width))
    canvas.height = Math.max(1, Math.round(rect.height))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas unavailable')
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    context.drawImage(image, -rect.x * scaleX, -rect.y * scaleY, image.naturalWidth * scaleX, image.naturalHeight * scaleY)
    return canvas.toDataURL('image/png')
  } catch {
    throw new Error('Excel 图片裁剪失败，请检查图片后重试，避免导入错误图片。')
  }
}
