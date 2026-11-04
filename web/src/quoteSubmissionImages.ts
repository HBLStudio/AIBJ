import { fetchWithTimeout, readResponseBlobWithLimit, RequestTimeoutError, ResponseBodyTimeoutError, ResponseBodyTooLargeError } from './apiClient'
import { compressImageForUpload } from './compressImageForUpload'
import type { DraftImage } from './quoteImport'
import { quoteImageFileTooSmall } from './quoteProductImages'
import { IMAGE_TOO_SMALL_MESSAGE, MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import { imageContentType } from '../../shared/image-content-type'

async function prepareUploadFile(file: File) {
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) throw new Error(`图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。`)
  const contentType = imageContentType(new Uint8Array(await file.slice(0, 256).arrayBuffer()))
  if (!contentType) throw new Error('图片格式无法识别，请重新导出为 PNG、JPEG 或 WebP 后选择。')
  const normalized = file.type === contentType ? file : new File([file], file.name, { type: contentType, lastModified: file.lastModified })
  if (await quoteImageFileTooSmall(file)) throw new Error(IMAGE_TOO_SMALL_MESSAGE)
  return compressImageForUpload(normalized)
}

export async function draftImageToUploadFile(image: DraftImage, fallbackName: string): Promise<File> {
  if (image.file) return prepareUploadFile(image.file)

  let response: Response
  try {
    response = await fetchWithTimeout(image.url)
  } catch (error) {
    if (error instanceof RequestTimeoutError) throw new Error('图片读取超时，请检查图片链接后重试。')
    throw error
  }
  if (!response.ok) throw new Error(`图片读取失败（HTTP ${response.status}），请重新选择图片后提交。`)

  let blob: Blob
  try {
    blob = await readResponseBlobWithLimit(response, MAX_IMAGE_UPLOAD_BYTES)
  } catch (error) {
    if (error instanceof ResponseBodyTooLargeError) throw new Error(`图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。`)
    if (error instanceof ResponseBodyTimeoutError) throw new Error('图片读取超时，请检查图片链接后重试。')
    throw error
  }
  return prepareUploadFile(new File([blob], image.name || fallbackName, { type: blob.type }))
}
