type MediaAttachment = {
  name?: unknown
  content_type?: unknown
  contentType?: unknown
  mime_type?: unknown
  type?: unknown
}

export function isProductionImageAttachment(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as MediaAttachment
  const contentType = [item.content_type, item.contentType, item.mime_type, item.type]
    .find((candidate): candidate is string => typeof candidate === 'string')
    ?.toLowerCase()
  if (contentType?.startsWith('image/')) return true
  const name = typeof item.name === 'string' ? item.name.toLowerCase() : ''
  return /\.(avif|bmp|gif|heic|heif|jpeg|jpg|png|tif|tiff|webp)$/.test(name)
}

export function isProductionVideoAttachment(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as MediaAttachment
  const contentType = [item.content_type, item.contentType, item.mime_type, item.type]
    .find((candidate): candidate is string => typeof candidate === 'string')
    ?.toLowerCase()
  if (contentType?.startsWith('video/') || contentType === 'video') return true
  const name = typeof item.name === 'string' ? item.name.toLowerCase() : ''
  return /\.(mp4|mov|m4v|webm|3gp|avi|mkv)$/.test(name)
}

function productionHasMedia(payload: unknown, key: string, fieldKey: string, predicate: (value: unknown) => boolean) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const record = payload as Record<string, unknown>
  const fields = record.fields && typeof record.fields === 'object' && !Array.isArray(record.fields)
    ? record.fields as Record<string, unknown>
    : {}
  return [record[key], fields[fieldKey]].some((attachments) =>
    Array.isArray(attachments) && attachments.some(predicate),
  )
}

export function productionHasSampleVideo(payload: unknown) {
  return productionHasMedia(payload, 'sampleImages', '样品实物图', isProductionVideoAttachment)
}

export function productionHasSampleImage(payload: unknown) {
  return productionHasMedia(payload, 'sampleImages', '样品实物图', isProductionImageAttachment)
}

export function missingProductionMedia(payload: unknown, key: string, fieldKey = ''): 'photo' | 'video' | null {
  if (!productionHasMedia(payload, key, fieldKey, isProductionImageAttachment)) return 'photo'
  if (!productionHasMedia(payload, key, fieldKey, isProductionVideoAttachment)) return 'video'
  return null
}

export function missingProductionSampleMedia(payload: unknown): 'photo' | 'video' | null {
  return missingProductionMedia(payload, 'sampleImages', '样品实物图')
}

export function isMobileProductionClient(userAgent: string, platform = '', maxTouchPoints = 0) {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
    || (platform === 'MacIntel' && maxTouchPoints > 1)
}

export function isMobileProductionRequest(userAgent: string, mobileHeader = '') {
  return isMobileProductionClient(userAgent) || mobileHeader.trim() === '1'
}
