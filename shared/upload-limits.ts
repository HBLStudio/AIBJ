export const MAX_IMAGE_UPLOAD_BYTES = 16 * 1024 * 1024
export const MAX_IMAGE_UPLOAD_FILES = 100
export const MAX_IMAGE_UPLOAD_TOTAL_BYTES = 128 * 1024 * 1024
export const MAX_FEISHU_MEDIA_DOWNLOAD_BYTES = 32 * 1024 * 1024
export const MIN_IMAGE_UPLOAD_EDGE = 32
export const MIN_IMAGE_UPLOAD_BYTES = 2048
export const MAX_EXCEL_IMPORT_BYTES = 128 * 1024 * 1024
export const MAX_EXCEL_IMPORT_LABEL = '128MB'
export const MAX_EXCEL_IMPORT_ROWS = 500
export const BULK_QUOTE_CREATE_WARN_COUNT = 10
export const MAX_EXCEL_IMPORT_IMAGES = 500
export const MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES = 256 * 1024 * 1024
export const EXCEL_IMPORT_PARSE_TIMEOUT_MS = 60_000

export function excelImportFileTooLargeMessage() {
  return `Excel 文件不能超过 ${MAX_EXCEL_IMPORT_LABEL}。`
}

export function imageTooManyMessage() {
  return `一次最多上传 ${MAX_IMAGE_UPLOAD_FILES} 张图片，请拆成多批后再提交。`
}

export function multipartLimitError(error: unknown): 'image_too_large' | 'image_too_many' | null {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
  if (code === 'FST_REQ_FILE_TOO_LARGE') return 'image_too_large'
  if (code === 'FST_FILES_LIMIT') return 'image_too_many'
  return null
}

export function assertImageUploadFileCount(count: number) {
  if (count > MAX_IMAGE_UPLOAD_FILES) throw new Error(imageTooManyMessage())
}
