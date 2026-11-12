import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits'
import { isProductionImageAttachment } from '../../shared/production-media'

export function productionFinalConfirmationImagesError(images: readonly unknown[], files: readonly File[], fromCad = false) {
  if (fromCad && files.length) return '最终确认图片使用 CAD 图，不能单独上传；请在 CAD 图中维护。'
  if (files.some((file) => !file.type.startsWith('image/'))) return '最终确认图片仅支持图片文件。'
  if (images.length + files.length > 10) return '最终确认图片每单最多保存 10 张。'
  if (files.reduce((sum, file) => sum + file.size, 0) > PRODUCTION_IMAGE_MAX_BYTES) return '本次最终确认图片合计不能超过 1024MB。'
  if (!images.some(isProductionImageAttachment) && !files.length) return fromCad ? '请先在 CAD 图中保存图片，最终确认图片将自动同步。' : '请上传最终确认图片，跟单须在确认供应商时或之前提交。'
  return null
}
