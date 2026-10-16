import { isReferenceImageField } from '../../shared/reference-field-types.js'

type ReferenceImageSource = { token: string } | { url: string } | { assetId: string }
export type ReferenceImageAsset = (ReferenceImageSource | { assetId: string }) & { label: string; name: string; extra?: string }
export type ReferenceImageDownload = { token: string; extra?: string } | { assetId: string }

const ASSET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const MAX_REFERENCE_PAYLOAD_DEPTH = 12
export const MAX_REFERENCE_CHILDREN = 100
const MAX_REFERENCE_IMAGE_ASSETS = 100

export const isImageField = isReferenceImageField

function imageFileToken(item: Record<string, unknown>) {
  for (const key of ['file_token', 'fileToken', 'attachmentToken'] as const) {
    const value = item[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function imageExtra(item: Record<string, unknown>) {
  return typeof item.extra === 'string' && item.extra.trim() ? item.extra.trim() : undefined
}

function imageAssetId(item: Record<string, unknown>) {
  return typeof item.asset_id === 'string' && item.asset_id.trim() ? item.asset_id.trim() : null
}

function tokenAsset(token: string, imageLabel: string, name: string, extra?: string): ReferenceImageAsset {
  return extra ? { token, label: imageLabel, name, extra } : { token, label: imageLabel, name }
}

export function findReferenceImageSource(value: unknown, imageContext = false, depth = 0): ReferenceImageSource | null {
  if (depth > MAX_REFERENCE_PAYLOAD_DEPTH) return null
  if (typeof value === 'string') {
    return imageContext && /^https?:\/\//i.test(value) ? { url: value } : null
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, MAX_REFERENCE_CHILDREN)) {
      const source = findReferenceImageSource(item, imageContext, depth + 1)
      if (source) return source
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const type = typeof item.type === 'string' ? item.type : ''
  const isImageObject = imageContext || type.toLowerCase().includes('image')
  const token = imageFileToken(item)
  if (isImageObject && token) return { token }
  const assetId = imageAssetId(item)
  if (isImageObject && assetId) return { assetId }
  for (const [key, child] of Object.entries(item).slice(0, MAX_REFERENCE_CHILDREN)) {
    const source = findReferenceImageSource(child, imageContext || isImageField(key), depth + 1)
    if (source) return source
  }
  return null
}

export function findReferenceImageAssets(value: unknown, imageContext = false, imageLabel = '参考图片', depth = 0): ReferenceImageAsset[] {
  if (depth > MAX_REFERENCE_PAYLOAD_DEPTH) return []
  if (typeof value === 'string') {
    return imageContext && /^https?:\/\//i.test(value) ? [{ url: value, label: imageLabel, name: '参考图片' }] : []
  }
  if (Array.isArray(value)) return value.slice(0, MAX_REFERENCE_CHILDREN).flatMap((item) => findReferenceImageAssets(item, imageContext, imageLabel, depth + 1)).slice(0, MAX_REFERENCE_IMAGE_ASSETS)
  if (!value || typeof value !== 'object') return []
  const item = value as Record<string, unknown>
  const type = typeof item.type === 'string' ? item.type : ''
  const isImageObject = imageContext || type.toLowerCase().includes('image')
  const name = typeof item.name === 'string' && item.name ? item.name : '参考图片'
  const token = imageFileToken(item)
  if (isImageObject && token) return [tokenAsset(token, imageLabel, name, imageExtra(item))]
  const assetId = imageAssetId(item)
  if (isImageObject && assetId) return [{ assetId, label: imageLabel, name }]
  if (isImageObject && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) return [{ url: item.url, label: imageLabel, name }]
  return Object.entries(item).slice(0, MAX_REFERENCE_CHILDREN).flatMap(([key, child]) => findReferenceImageAssets(child, imageContext || isImageField(key), isImageField(key) ? key : imageLabel, depth + 1)).slice(0, MAX_REFERENCE_IMAGE_ASSETS)
}

export function isReferenceAssetId(value: string) {
  return ASSET_ID_RE.test(value)
}

export function downloadFromReferenceImage(source: ReferenceImageAsset | null | undefined): ReferenceImageDownload | null {
  if (!source) return null
  if ('assetId' in source) return { assetId: source.assetId }
  if ('token' in source) return source.extra ? { token: source.token, extra: source.extra } : { token: source.token }
  return null
}

export function findReferenceImageDownload(payload: unknown, targetToken: string): ReferenceImageDownload | null {
  const source = findReferenceImageAssets(payload).find((item) => (
    ('token' in item && item.token === targetToken) || ('assetId' in item && item.assetId === targetToken)
  ))
  return downloadFromReferenceImage(source)
}

export function firstReferenceImageDownload(payload: unknown): ReferenceImageDownload | null {
  return downloadFromReferenceImage(findReferenceImageAssets(payload)[0])
}

export function referenceImageToken(payload: unknown, targetToken?: string): string | null {
  const source = findReferenceImageAssets(payload).find((item) => 'token' in item && (!targetToken || item.token === targetToken))
  return source && 'token' in source ? source.token : null
}

export function publicReferenceImageId(image: ReferenceImageAsset) {
  if ('token' in image) return `token:${image.token}`
  if ('assetId' in image) return `asset:${image.assetId}`
  return undefined
}

export function publicReferenceImageKey(image: ReferenceImageAsset) {
  if ('token' in image) return image.token
  if ('assetId' in image) return image.assetId
  return null
}
