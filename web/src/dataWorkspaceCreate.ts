import { ApiError, requestJson } from './apiClient'
import { compressImageForUpload } from './compressImageForUpload'
import { buildDataWorkspaceImageForm } from './dataWorkspaceImages'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import { readableApiError } from './errorMessages'

export type DataWorkspaceCreatePayload = {
  values: Record<string, string>
  images: Record<string, File[]>
  createdRecord?: DataWorkspaceRow
}

export type DataWorkspaceUploadFailure = { column: string; files: File[]; error: string }
export type DataWorkspaceCreateResult =
  | { status: 'complete'; record: DataWorkspaceRow; failedUploads: [] }
  | { status: 'partial'; record: DataWorkspaceRow; failedUploads: DataWorkspaceUploadFailure[] }

export async function persistDataWorkspaceCreate(
  category: string,
  { values, images, createdRecord }: DataWorkspaceCreatePayload,
  onCreated: (record: DataWorkspaceRow) => void,
  onUploaded: (record: DataWorkspaceRow) => void,
): Promise<DataWorkspaceCreateResult> {
  const recordsUrl = `/api/data/tables/${encodeURIComponent(category)}/records`
  let record: DataWorkspaceRow
  if (createdRecord) {
    record = createdRecord
  } else {
    const fields = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()))
    const payload = await requestJson<{ record: DataWorkspaceRow }>(recordsUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }),
    })
    record = payload.record
    onCreated(record)
  }
  const failedUploads: DataWorkspaceUploadFailure[] = []
  for (const [column, files] of Object.entries(images)) {
    if (!files.length) continue
    try {
      const compressed = await Promise.all(files.map((file) => compressImageForUpload(file)))
      const payload: { record: DataWorkspaceRow } = await requestJson(`${recordsUrl}/${record.id}/images`, {
        method: 'PUT',
        body: buildDataWorkspaceImageForm(column, record.sourceVersion, [], compressed, compressed.map((_, index) => index)),
      })
      record = payload.record
      onUploaded(record)
    } catch (reason) {
      const error = reason instanceof ApiError && reason.code === 'reference_version_conflict'
        ? `记录版本已变化，图片保存结果尚未确认。文件仍保留，请核对最新记录后处理。${reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`
        : readableApiError(reason, '图片未上传成功，请重试。')
      failedUploads.push({ column, files, error })
    }
  }
  return failedUploads.length
    ? { status: 'partial', record, failedUploads }
    : { status: 'complete', record, failedUploads: [] }
}
