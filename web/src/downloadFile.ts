import { fetchWithTimeout, readResponseBytesWithLimit, RequestTimeoutError } from './apiClient'

export const STATIC_FILE_DOWNLOAD_TIMEOUT_MS = 15_000
const MAX_STATIC_FILE_BYTES = 16 * 1024 * 1024

function savedDownloadBlob(blob: Blob, fileName: string) {
  const excel = /\.xlsx?$/i.test(fileName) || /spreadsheetml|ms-excel/i.test(blob.type)
  if (!excel || blob.type === 'application/octet-stream') return blob
  // Edge opens Office MIME types in Office Online instead of saving the file.
  return new Blob([blob], { type: 'application/octet-stream' })
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(savedDownloadBlob(blob, fileName))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function fileNameFromUrl(url: string) {
  const path = url.split('?')[0] ?? url
  const name = path.split('/').filter(Boolean).pop() ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export async function downloadStaticFile(url: string, fileName: string) {
  const downloadName = fileName.trim() || fileNameFromUrl(url)
  if (!downloadName) throw new Error('模板下载失败，请稍后重试。')
  let response: Response
  try {
    response = await fetchWithTimeout(url, { credentials: 'same-origin' }, STATIC_FILE_DOWNLOAD_TIMEOUT_MS)
  } catch (error) {
    if (error instanceof RequestTimeoutError) throw new Error('模板下载超时，请检查网络后重试。')
    throw new Error('模板下载失败，请稍后重试。')
  }
  if (!response.ok) throw new Error('模板下载失败，请稍后重试。')
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('text/html')) throw new Error('模板下载失败，请稍后重试。')
  let bytes: Uint8Array
  try {
    bytes = await readResponseBytesWithLimit(response, MAX_STATIC_FILE_BYTES, STATIC_FILE_DOWNLOAD_TIMEOUT_MS)
  } catch (error) {
    if (error instanceof RequestTimeoutError) throw new Error('模板下载超时，请检查网络后重试。')
    throw new Error('模板下载失败，请稍后重试。')
  }
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('模板下载失败，请稍后重试。')
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  downloadBlob(new Blob([copy], { type: 'application/octet-stream' }), downloadName)
}
