import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits'
import { isReferenceImageField, MAX_REFERENCE_FIELD_IMAGES } from '../../shared/reference-field-types'
import { MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import type { DataWorkspaceImage, DataWorkspaceRow } from './dataWorkspaceRecords'

export type DataWorkspaceImagePlanError = { error: string }
export type DataWorkspaceImagePlanOk = {
  keepIds: string[]
  files: File[]
  insertAt: number[]
}
export type DataWorkspaceImagePlan = DataWorkspaceImagePlanError | DataWorkspaceImagePlanOk

export function dataWorkspaceImageIds(images: DataWorkspaceImage[]): string[] | null {
  const ids = images.map((image) => image.id?.trim() ?? '')
  if (ids.some((id) => !id)) return null
  return ids
}

export function dataWorkspaceCellImages(record: Pick<DataWorkspaceRow, 'images'>, column: string) {
  const matched = record.images.filter((item) => item.label === column)
  if (matched.length) return matched
  if (isReferenceImageField(column)) return record.images.filter((item) => isReferenceImageField(item.label))
  return []
}

export function resolveDataWorkspaceImagePasteTarget(
  hovered: { recordId: string; column: string } | null,
  selected: { recordId: string; column: string } | null,
) {
  if (hovered && isReferenceImageField(hovered.column)) return hovered
  if (selected && isReferenceImageField(selected.column)) return selected
  return null
}

export function resolveCreateDialogImagePasteColumn(hoveredColumn: string | null, imageColumns: string[]) {
  if (hoveredColumn && imageColumns.includes(hoveredColumn)) return hoveredColumn
  return imageColumns[0] ?? null
}

function filterReferenceImageFiles(
  files: File[],
  options: { currentCount: number; replacing?: boolean },
): { files: File[]; error: string | null } {
  const imageFiles = files.filter((file) => file.type.startsWith('image/'))
  if (!imageFiles.length) {
    return { files: [], error: files.length ? '图片格式不支持，请重新选择图片。' : null }
  }
  const oversized = imageFiles.filter((file) => file.size > MAX_IMAGE_UPLOAD_BYTES)
  const withinSize = imageFiles.filter((file) => file.size <= MAX_IMAGE_UPLOAD_BYTES)
  let total = 0
  const accepted: File[] = []
  let totalOverflow = false
  for (const file of withinSize) {
    if (total + file.size > MAX_IMAGE_UPLOAD_TOTAL_BYTES) {
      totalOverflow = true
      continue
    }
    total += file.size
    accepted.push(file)
  }
  const remaining = options.replacing ? 1 : Math.max(0, MAX_REFERENCE_FIELD_IMAGES - options.currentCount)
  const limited = accepted.slice(0, remaining)
  const messages = [
    oversized.length ? `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。` : '',
    totalOverflow ? '图片总大小超过限制。' : '',
    accepted.length > remaining ? '参考图片数量超出上限。' : '',
  ].filter(Boolean)
  if (!limited.length) return { files: [], error: messages[0] || '请选择有效的图片。' }
  return { files: limited, error: messages[0] ?? null }
}

export function planDataWorkspaceImageAdd(images: DataWorkspaceImage[], files: File[]): DataWorkspaceImagePlan {
  const keepIds = dataWorkspaceImageIds(images)
  if (images.length && !keepIds) return { error: '参考图片更新无效，请刷新后重试。' }
  const filtered = filterReferenceImageFiles(files, { currentCount: images.length })
  if (!filtered.files.length) return { error: filtered.error || '请选择有效的图片。' }
  const keep = keepIds ?? []
  return {
    keepIds: keep,
    files: filtered.files,
    insertAt: filtered.files.map((_, index) => keep.length + index),
  }
}

export function planDataWorkspaceImageReplace(images: DataWorkspaceImage[], index: number, file: File): DataWorkspaceImagePlan {
  const keepIds = dataWorkspaceImageIds(images)
  if (!keepIds) return { error: '参考图片更新无效，请刷新后重试。' }
  if (index < 0 || index >= keepIds.length) return { error: '参考图片更新无效，请刷新后重试。' }
  const filtered = filterReferenceImageFiles([file], { currentCount: images.length, replacing: true })
  if (!filtered.files.length) return { error: filtered.error || '请选择有效的图片。' }
  return {
    keepIds: keepIds.filter((_, keepIndex) => keepIndex !== index),
    files: filtered.files.slice(0, 1),
    insertAt: [index],
  }
}

export function planDataWorkspaceImageDelete(images: DataWorkspaceImage[], index: number): DataWorkspaceImagePlan {
  const keepIds = dataWorkspaceImageIds(images)
  if (!keepIds) return { error: '参考图片更新无效，请刷新后重试。' }
  if (index < 0 || index >= keepIds.length) return { error: '参考图片更新无效，请刷新后重试。' }
  return {
    keepIds: keepIds.filter((_, keepIndex) => keepIndex !== index),
    files: [],
    insertAt: [],
  }
}

export function buildDataWorkspaceImageForm(
  column: string,
  sourceVersion: number,
  keepIds: string[],
  files: File[],
  insertAt: number[],
) {
  const form = new FormData()
  form.append('column', column)
  form.append('sourceVersion', String(sourceVersion))
  form.append('keep', JSON.stringify(keepIds))
  form.append('insertAt', JSON.stringify(insertAt))
  for (const file of files) form.append('file', file, file.name)
  return form
}
