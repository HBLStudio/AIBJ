import type { BaseImage } from './feishu-base.js'

const MAX_TEXT_DEPTH = 8
const MAX_TEXT_ITEMS = 100
export const MAX_PRODUCT_IMAGES = 400

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isFeishuTextSegment(value: unknown): boolean {
  return isRecord(value) && value.type === 'text'
}

export function isBaseImage(value: unknown): value is BaseImage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const image = value as Record<string, unknown>
  return typeof image.filename === 'string' && typeof image.mimetype === 'string' && Buffer.isBuffer(image.buffer)
}

export function normalizeQuoteImageMetadata(value: unknown) {
  return Array.isArray(value)
    ? value.slice(0, MAX_PRODUCT_IMAGES).filter(isRecord)
    : []
}

export const text = (value: unknown, depth = 0): string => {
  if (depth > MAX_TEXT_DEPTH) return ''
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_TEXT_ITEMS)
    const parts = items.map((item) => text(item, depth + 1))
    if (items.length && items.every(isFeishuTextSegment)) return parts.join('')
    return parts.filter(Boolean).join(', ')
  }
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return text(record.text ?? record.name ?? record.users, depth + 1)
  }
  return value == null ? '' : String(value)
}

export function asIso(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  const timestamp = typeof value === 'number' ? value : typeof value === 'string' && /^\d{13}$/.test(value.trim()) ? Number(value) : null
  if (timestamp != null && Number.isFinite(timestamp)) {
    const date = new Date(timestamp)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  if (typeof value === 'string' && value) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return null
}

export function mergeImages(previous: unknown, incoming: unknown) {
  const prev = Array.isArray(previous) ? previous as Array<Record<string, unknown>> : []
  const next = Array.isArray(incoming) ? incoming as Array<Record<string, unknown>> : []
  if (!next.length) return prev
  return next.map((item, index) => {
    const prevItem = prev[index] ?? {}
    return {
      ...prevItem,
      ...item,
      asset_id: prevItem.asset_id ?? item.asset_id,
      file_token: item.file_token ?? prevItem.file_token,
    }
  })
}

export function applyUploadedImageTokens(latest: unknown, uploaded: Array<Record<string, unknown>>) {
  const latestImages = normalizeQuoteImageMetadata(latest)
  if (!latestImages.length) return latestImages
  const tokens = new Map<string, string>()
  for (const image of uploaded) {
    const assetId = text(image.asset_id)
    const token = text(image.file_token)
    if (assetId && token) tokens.set(assetId, token)
  }
  return latestImages.map((image) => {
    const assetId = text(image.asset_id)
    const existing = text(image.file_token)
    const token = existing || (assetId ? tokens.get(assetId) ?? '' : '')
    return token ? { ...image, file_token: token } : image
  })
}

export function hasUnsyncedLocalProductImages(previous: unknown) {
  return normalizeQuoteImageMetadata(previous).some((image) => Boolean(text(image.asset_id)) && !text(image.file_token))
}

export function shouldKeepLocalProductImages(syncStatus: string, previous: unknown) {
  return syncStatus === 'pending' || hasUnsyncedLocalProductImages(previous)
}

export function quoteImageIdentity(image: Record<string, unknown>) {
  const assetId = text(image.asset_id)
  if (assetId) return `asset:${assetId}`
  const token = text(image.file_token)
  return token ? `token:${token}` : ''
}

export function productImages(localId: string, feishuRecordId: string | null, value: unknown, label = '产品图片') {
  return normalizeQuoteImageMetadata(value).flatMap((attachment, index) => {
    const assetId = text(attachment.asset_id)
    const fileToken = text(attachment.file_token)
    const url = assetId
      ? `/api/quotes/${encodeURIComponent(localId)}/images/${encodeURIComponent(assetId)}`
      : fileToken && feishuRecordId
        ? `/api/quotes/${encodeURIComponent(feishuRecordId)}/images/${encodeURIComponent(fileToken)}`
        : null
    const id = quoteImageIdentity(attachment)

    return url ? [{ url, name: text(attachment.name) || `${label} ${index + 1}`, ...(id ? { id } : {}) }] : []
  })
}
