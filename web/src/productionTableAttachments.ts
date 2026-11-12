import type { productionTableAttachmentSlots } from './productionTableFieldPolicy'
import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits'

export type ProductionUploadSlot = (typeof productionTableAttachmentSlots)[keyof typeof productionTableAttachmentSlots]
export const PRODUCTION_ATTACHMENT_MAX_BYTES = PRODUCTION_IMAGE_MAX_BYTES

export function productionClipboardFiles(data: DataTransfer | null): File[] {
  const files = Array.from(data?.files ?? [])
  if (files.length) return files
  return Array.from(data?.items ?? []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => Boolean(file))
}

export function productionAttachmentError(slot: ProductionUploadSlot, files: File[], existingCount = 0): string | null {
  if (files.length + (slot === 'cadImages' ? 0 : existingCount) > 10) return '每个附件栏最多保存 10 个文件。'
  if (files.some((file) => !file.size)) return '不能添加空文件，请重新复制文件。'
  if (files.reduce((sum, file) => sum + file.size, 0) > PRODUCTION_ATTACHMENT_MAX_BYTES) return '本次上传文件合计不能超过 1024MB。'
  if (slot !== 'dxfFiles' && files.some((file) => !file.type.startsWith('image/') && !(slot === 'cadImages' && (file.type.startsWith('video/') || file.type === 'application/pdf')))) return slot === 'cadImages' ? 'CAD 栏仅支持图片、视频或 PDF 文件。' : '此栏仅支持图片文件，请将其他文件粘贴到附件栏。'
  return null
}
