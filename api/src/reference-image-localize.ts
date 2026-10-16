import { isReferenceImageField } from '../../shared/reference-field-types.js'
import { referenceImageIdentity } from './reference-data-images.js'

export type LocalizedAsset = { asset_id: string; name: string; content_type: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function referenceImageTokenKey(token: string, extra?: string) {
  return extra ? `${token}\n${extra}` : token
}

export function collectReferenceImageTokens(value: unknown, imageContext = false): Array<{ token: string; extra?: string; name: string }> {
  if (Array.isArray(value)) return value.flatMap((item) => collectReferenceImageTokens(item, imageContext))
  if (!isRecord(value)) return []
  const type = typeof value.type === 'string' ? value.type : ''
  const isImageObject = imageContext || type.toLowerCase().includes('image')
  const token = text(value.file_token) || text(value.fileToken) || text(value.attachmentToken)
  const assetId = text(value.asset_id)
  if (isImageObject && token && !assetId) {
    const extra = text(value.extra) || undefined
    return [{ token, extra, name: text(value.name) || '参考图片' }]
  }
  return Object.entries(value).flatMap(([key, child]) => collectReferenceImageTokens(child, imageContext || isReferenceImageField(key)))
}

export function rewriteReferenceImageValue(value: unknown, tokenMap: Map<string, LocalizedAsset>, imageContext = false): unknown {
  if (Array.isArray(value)) return value.map((item) => rewriteReferenceImageValue(item, tokenMap, imageContext))
  if (!isRecord(value)) return value
  const type = typeof value.type === 'string' ? value.type : ''
  const isImageObject = imageContext || type.toLowerCase().includes('image')
  const token = text(value.file_token) || text(value.fileToken) || text(value.attachmentToken)
  const extra = text(value.extra) || undefined
  const mapped = token ? tokenMap.get(referenceImageTokenKey(token, extra)) : undefined
  if (isImageObject && mapped) {
    return { asset_id: mapped.asset_id, name: text(value.name) || mapped.name, content_type: mapped.content_type }
  }
  const next: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    next[key] = rewriteReferenceImageValue(child, tokenMap, imageContext || isReferenceImageField(key))
  }
  return next
}

export function rewriteReferenceImageFields(fields: Record<string, unknown>, tokenMap: Map<string, LocalizedAsset>) {
  const next: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(fields)) {
    next[name] = isReferenceImageField(name) ? rewriteReferenceImageValue(value, tokenMap, true) : value
  }
  return next
}

export function referenceImageIdentityList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter(isRecord).map((item) => referenceImageIdentity(item)).filter(Boolean)
  if (isRecord(value)) {
    const id = referenceImageIdentity(value)
    return id ? [id] : []
  }
  return []
}

export function mostCommonImageValue(values: unknown[]) {
  const counts = new Map<string, { count: number; value: unknown }>()
  for (const value of values) {
    const key = referenceImageIdentityList(value).join('|')
    if (!key) continue
    const current = counts.get(key)
    if (current) current.count += 1
    else counts.set(key, { count: 1, value })
  }
  let best: { count: number; value: unknown } | null = null
  for (const item of counts.values()) {
    if (!best || item.count > best.count) best = item
  }
  return best?.value ?? []
}

export function sameReferenceImages(left: unknown, right: unknown) {
  const a = referenceImageIdentityList(left)
  const b = referenceImageIdentityList(right)
  return a.length > 0 && a.length === b.length && a.every((id, index) => id === b[index])
}
