import type { AppConfig } from '../../shared/config.js'
import { fetchWithTimeout } from '../../shared/http.js'
import { fetchFeishuResponse } from '../../shared/feishu-request.js'
import { getTenantAccessToken } from './feishu-auth.js'
import { parseFeishuJson } from './feishu-json.js'


export const FEISHU_API = 'https://open.feishu.cn/open-apis'


export type BaseImage = { filename: string; mimetype: string; buffer: Buffer }


export function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}


export function isBitableRecordPath(path: string) {
  return path.includes('/bitable/') && path.includes('/records')
}


export async function requestBase<T>(config: AppConfig, path: string, init: RequestInit = {}) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}${path}`)
  // Feishu person fields default to open_id unless this is set on every record call.
  if (isBitableRecordPath(path)) url.searchParams.set('user_id_type', 'union_id')
  return fetchFeishuResponse(url, {
    ...init,
    headers: { authorization: `Bearer ${tenant_access_token}`, ...(init.headers ?? {}) },
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS, response => parseFeishuJson<T>(response, {
    dataObject: true,
    missingDataCode: 'feishu_base_response_missing_data',
    invalidResponseCode: `feishu_base_response_invalid_${response.status}`,
    requestFailedCode: `feishu_base_request_failed_${response.status}`,
  }))
}


export async function uploadBitableImage(config: AppConfig, image: BaseImage, baseToken: string) {
  return uploadBitableFile(config, image, baseToken, 'bitable_image')
}


export async function uploadBitableFile(config: AppConfig, image: BaseImage, baseToken: string, parentType = 'bitable_file') {
  const form = new FormData()
  form.append('file_name', image.filename)
  form.append('parent_type', parentType)
  form.append('parent_node', baseToken)
  form.append('size', String(image.buffer.byteLength))
  form.append('file', new Blob([new Uint8Array(image.buffer)], { type: image.mimetype }), image.filename)
  const data = await requestBase<{ file_token: string }>(config, '/drive/v1/medias/upload_all', { method: 'POST', body: form })
  if (!data.file_token) throw new Error('feishu_attachment_upload_missing_token')
  return data.file_token
}


export function feishuMediaDownloadPaths(fileToken: string, extra?: string) {
  const encoded = encodeURIComponent(fileToken)
  const suffix = extra ? `?extra=${encodeURIComponent(extra)}` : ''
  if (extra) return [`/drive/v1/medias/${encoded}/download${suffix}`]
  return [`/drive/v1/medias/${encoded}/download`, `/drive/v1/files/${encoded}/download`]
}


export const FEISHU_MEDIA_FREQUENCY_LIMIT_CODE = 99991400

export const FEISHU_MEDIA_FREQUENCY_LIMIT_ATTEMPTS = 3

// A workspace page can request many thumbnails at once. Keep media downloads
// below Feishu's frequency limit so one burst does not turn into broken images.
const MAX_CONCURRENT_MEDIA_DOWNLOADS = 4
let activeMediaDownloads = 0
const queuedMediaDownloads: Array<() => void> = []

async function withMediaDownloadSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeMediaDownloads >= MAX_CONCURRENT_MEDIA_DOWNLOADS) {
    await new Promise<void>((resolve) => queuedMediaDownloads.push(resolve))
  }
  activeMediaDownloads += 1
  try {
    return await task()
  } finally {
    activeMediaDownloads -= 1
    queuedMediaDownloads.shift()?.()
  }
}


export function isFeishuMediaFrequencyLimit(status: number, body: unknown) {
  return status === 400 && isObject(body) && body.code === FEISHU_MEDIA_FREQUENCY_LIMIT_CODE
}


export async function readFeishuErrorBody(response: Response) {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('json')) return null
  try {
    return await response.json() as unknown
  } catch {
    return null
  }
}


export function frequencyLimitRetryDelayMs(attempt: number, config: AppConfig) {
  return config.NODE_ENV === 'test' ? 0 : 200 * (attempt + 1)
}


export async function downloadQuoteImage(config: AppConfig, fileToken: string, extra?: string) {
  return withMediaDownloadSlot(async () => {
    const { tenant_access_token } = await getTenantAccessToken(config)
    const paths = feishuMediaDownloadPaths(fileToken, extra)
    for (let attempt = 0; attempt < FEISHU_MEDIA_FREQUENCY_LIMIT_ATTEMPTS; attempt += 1) {
      let frequencyLimited = false
      for (const path of paths) {
        const response = await fetchWithTimeout(`${FEISHU_API}${path}`, { headers: { authorization: `Bearer ${tenant_access_token}` } }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
        if (response.ok) return response
        if (isFeishuMediaFrequencyLimit(response.status, await readFeishuErrorBody(response))) {
          frequencyLimited = true
          break
        }
      }
      if (!frequencyLimited || attempt === FEISHU_MEDIA_FREQUENCY_LIMIT_ATTEMPTS - 1) break
      const delayMs = frequencyLimitRetryDelayMs(attempt, config)
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
    throw new Error('feishu_attachment_download_failed')
  })
}
