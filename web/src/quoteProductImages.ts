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

export const IMAGE_FILE_UNREADABLE_MESSAGE = '原图片文件已失效或无法读取（可能被移动、删除或临时缓存已清理），请删除该图片后重新选择。'
export const IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE = '部分图片文件无法读取（可能已被移动、删除或缓存已清理），已忽略这些文件。'

export function isUnreadableFileError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error && typeof error.name === 'string' ? error.name : ''
  const message = 'message' in error && typeof error.message === 'string' ? error.message : ''
  return name === 'NotReadableError' || /requested file could not be read|permission problems that have occurred after a reference/i.test(message)
}

export async function snapshotLocalFile(file: File): Promise<File> {
  try {
    const buffer = await file.arrayBuffer()
    return new File([buffer], file.name, { type: file.type, lastModified: file.lastModified })
  } catch (error) {
    if (isUnreadableFileError(error)) throw new Error(IMAGE_FILE_UNREADABLE_MESSAGE)
    throw error
  }
}

export type InspectedImageFile =
  | { status: 'ok'; file: File }
  | { status: 'too_small' }
  | { status: 'unreadable' }

export async function inspectAndSnapshotImageFile(file: File): Promise<InspectedImageFile> {
  let buffer: ArrayBuffer
  try {
    buffer = await file.arrayBuffer()
  } catch {
    return { status: 'unreadable' }
  }
  const bytes = new Uint8Array(buffer)
  if (isImageUploadTooSmall(bytes)) return { status: 'too_small' }
  return {
    status: 'ok',
    file: new File([bytes], file.name, { type: file.type, lastModified: file.lastModified }),
  }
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
  options: { currentCount: number; replacing?: boolean; imageLabel?: string },
): Promise<{ files: File[]; error: string | null }> {
  const imageLabel = options.imageLabel ?? '产品图片'
  const imageFiles = files.filter((file) => file.type.startsWith('image/'))
  if (!imageFiles.length) {
    return { files: [], error: files.length ? `${imageLabel}格式不支持，请重新选择图片。` : null }
  }
  const oversized = imageFiles.filter((file) => file.size > MAX_IMAGE_UPLOAD_BYTES)
  const withinSize = imageFiles.filter((file) => file.size <= MAX_IMAGE_UPLOAD_BYTES)
  const inspected = await Promise.all(withinSize.map(inspectAndSnapshotImageFile))
  const sized = inspected
    .filter((item): item is { status: 'ok'; file: File } => item.status === 'ok')
    .map((item) => item.file)
  const tooSmall = inspected.some((item) => item.status === 'too_small')
  const unreadable = inspected.some((item) => item.status === 'unreadable')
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
    unreadable ? (limited.length ? IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE : IMAGE_FILE_UNREADABLE_MESSAGE) : '',
    tooSmall ? (limited.length ? IMAGE_TOO_SMALL_IGNORED_MESSAGE : IMAGE_TOO_SMALL_MESSAGE) : '',
    totalOverflow ? '图片总大小超过限制。' : '',
    accepted.length > remaining ? `${imageLabel}数量超出上限。` : '',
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

export async function planQuoteCadImageReplace(images: QuoteProductImage[], index: number, file: File): Promise<QuoteImagePlan> {
  const keepIds = quoteProductImageIds(images)
  if (!keepIds) return { error: 'CAD图更新无效，请刷新后重试。' }
  if (images.length && (index < 0 || index >= keepIds.length)) return { error: 'CAD图更新无效，请刷新后重试。' }
  const filtered = await filterQuoteImageFiles([file], { currentCount: images.length, replacing: true, imageLabel: 'CAD图' })
  if (!filtered.files.length) return { error: filtered.error || '请选择有效的CAD图。' }
  const nextKeep = images.length ? keepIds.filter((_, keepIndex) => keepIndex !== index) : keepIds
  return {
    keepIds: nextKeep,
    files: filtered.files.slice(0, 1),
    insertAt: [images.length ? index : 0],
    nextIndex: images.length ? index : 0,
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
