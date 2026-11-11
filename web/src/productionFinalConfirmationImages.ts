import { isProductionImageAttachment } from '../../shared/production-media'

export function productionFinalConfirmationImagesError(images: readonly unknown[], files: readonly File[]) {
  if (files.some((file) => !file.type.startsWith('image/'))) return '最终确认图片仅支持图片文件。'
  if (images.length + files.length > 10) return '最终确认图片每单最多保存 10 张。'
  if (files.reduce((sum, file) => sum + file.size, 0) > 16 * 1024 * 1024) return '本次最终确认图片合计不能超过 16 MB。'
  if (!images.some(isProductionImageAttachment) && !files.length) return '请上传最终确认图片，跟单须在确认供应商时或之前提交。'
  return null
}
