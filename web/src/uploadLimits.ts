import { MIN_IMAGE_UPLOAD_EDGE } from '../../shared/upload-limits'

export { MAX_IMAGE_UPLOAD_BYTES, MIN_IMAGE_UPLOAD_EDGE } from '../../shared/upload-limits'

export const MAX_IMAGE_UPLOAD_LABEL = '16MB'
export const IMAGE_TOO_SMALL_MESSAGE = `图片尺寸过小，请换一张至少 ${MIN_IMAGE_UPLOAD_EDGE}×${MIN_IMAGE_UPLOAD_EDGE} 像素的清晰产品图。`
export const IMAGE_TOO_SMALL_IGNORED_MESSAGE = `图片尺寸过小，已忽略不足 ${MIN_IMAGE_UPLOAD_EDGE}×${MIN_IMAGE_UPLOAD_EDGE} 像素的文件。`
