import { isImageUploadTooSmall } from '../../shared/image-dimensions'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits'
import { IMAGE_TOO_SMALL_IGNORED_MESSAGE, IMAGE_TOO_SMALL_MESSAGE, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'

export const MAX_QUOTE_PRODUCT_IMAGES = 400

export type QuoteProductImage = { url: string; name?: string; id?: string }

export type QuoteImagePlanError = { error: string }
export type QuoteImagePlanOk = {
  keepIds: string[]
  files: File[]
  insertAt: number[]
  nextIndex: number
  warning?: string | null
}
export type QuoteImagePlan = QuoteImagePlanError | QuoteImagePlanOk

export function quoteProductImageIds(images: QuoteProductImage[]): string[] | null {
  const ids = images.map((image) => image.id?.trim() ?? '')
  if (ids.some((id) => !id)) return null
  return ids
}

export function clipboardImageFiles(data: DataTransfer | null): File[] {
  const files = Array.from(data?.files ?? [])
  if (files.length) return files.filter((file) => file.type.startsWith('image/'))
  return Array.from(data?.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file && file.type.startsWith('image/')))
}

export function isEditablePasteTarget(target: EventTarget | null) {
  return target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || (target instanceof HTMLInputElement && target.type !== 'file')
    || (target instanceof HTMLElement && target.isContentEditable)
}

export async function quoteImageFileTooSmall(file: File) {
  try {
    return isImageUploadTooSmall(new Uint8Array(await file.arrayBuffer()))
  } catch {
    return true
  }
}

export async function filterQuoteImageFiles(
  files: File[],
  options: { currentCount: number; replacing?: boolean },
): Promise<{ files: File[]; error: string | null }> {
  const imageFiles = files.filter((file) => file.type.startsWith('image/'))
  if (!imageFiles.length) {
    return { files: [], error: files.length ? '产品图片格式不支持，请重新选择图片。' : null }
  }
  const oversized = imageFiles.filter((file) => file.size > MAX_IMAGE_UPLOAD_BYTES)
  const withinSize = imageFiles.filter((file) => file.size <= MAX_IMAGE_UPLOAD_BYTES)
  const tooSmallFlags = await Promise.all(withinSize.map(quoteImageFileTooSmall))
  const sized = withinSize.filter((_, index) => !tooSmallFlags[index])
  const tooSmall = tooSmallFlags.some(Boolean)
  let total = 0
  const accepted: File[] = []
  let totalOverflow = false
  for (const file of sized) {
    if (total + file.size > MAX_IMAGE_UPLOAD_TOTAL_BYTES) {
      totalOverflow = true
      continue
    }
    total += file.size
    accepted.push(file)
  }
  const remaining = options.replacing ? 1 : Math.max(0, MAX_QUOTE_PRODUCT_IMAGES - options.currentCount)
  const limited = accepted.slice(0, remaining)
  const messages = [
    oversized.length ? `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。` : '',
    tooSmall ? (limited.length ? IMAGE_TOO_SMALL_IGNORED_MESSAGE : IMAGE_TOO_SMALL_MESSAGE) : '',
    totalOverflow ? '图片总大小超过限制。' : '',
    accepted.length > remaining ? '产品图片数量超出上限。' : '',
  ].filter(Boolean)
  if (!limited.length) return { files: [], error: messages[0] || '请选择有效的产品图片。' }
  return { files: limited, error: messages[0] ?? null }
}

export async function planQuoteImageAdd(images: QuoteProductImage[], files: File[]): Promise<QuoteImagePlan> {
  const keepIds = quoteProductImageIds(images)
  if (images.length && !keepIds) return { error: '产品图片更新无效，请刷新后重试。' }
  const filtered = await filterQuoteImageFiles(files, { currentCount: images.length })
  if (!filtered.files.length) return { error: filtered.error || '请选择有效的产品图片。' }
  const keep = keepIds ?? []
  return {
    keepIds: keep,
    files: filtered.files,
    insertAt: filtered.files.map((_, index) => keep.length + index),
    nextIndex: keep.length,
    warning: filtered.error,
  }
}

export async function planQuoteImageReplace(images: QuoteProductImage[], index: number, file: File): Promise<QuoteImagePlan> {
  const keepIds = quoteProductImageIds(images)
  if (!keepIds) return { error: '产品图片更新无效，请刷新后重试。' }
  if (index < 0 || index >= keepIds.length) return { error: '产品图片更新无效，请刷新后重试。' }
  const filtered = await filterQuoteImageFiles([file], { currentCount: images.length, replacing: true })
  if (!filtered.files.length) return { error: filtered.error || '请选择有效的产品图片。' }
  return {
    keepIds: keepIds.filter((_, keepIndex) => keepIndex !== index),
    files: filtered.files.slice(0, 1),
    insertAt: [index],
    nextIndex: index,
    warning: filtered.error,
  }
}

export function planQuoteImageDelete(images: QuoteProductImage[], index: number): QuoteImagePlan {
  const keepIds = quoteProductImageIds(images)
  if (!keepIds) return { error: '产品图片更新无效，请刷新后重试。' }
  if (keepIds.length < 2) return { error: '请至少保留一张产品图片。' }
  if (index < 0 || index >= keepIds.length) return { error: '产品图片更新无效，请刷新后重试。' }
  const nextKeep = keepIds.filter((_, keepIndex) => keepIndex !== index)
  return {
    keepIds: nextKeep,
    files: [] as File[],
    insertAt: [] as number[],
    nextIndex: Math.min(index, nextKeep.length - 1),
  }
}

export function buildQuoteImageForm(keepIds: string[], files: File[], insertAt: number[]) {
  const form = new FormData()
  form.append('keep', JSON.stringify(keepIds))
  form.append('insertAt', JSON.stringify(insertAt))
  for (const file of files) form.append('file', file, file.name)
  return form
}
