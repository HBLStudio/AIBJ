import type { AppConfig } from '../../shared/config.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { setTimeout as delay } from 'node:timers/promises'
import { getTenantAccessToken } from './feishu-auth.js'
import {
  FEISHU_API,
  FEISHU_MEDIA_FREQUENCY_LIMIT_ATTEMPTS,
  feishuMediaDownloadPaths,
  frequencyLimitRetryDelayMs,
  isFeishuMediaFrequencyLimit,
} from './feishu-base-media.js'
import { readCachedFeishuMediaIfPresent, type CachedFeishuMedia } from './feishu-media-cache.js'

export const MAX_LABOR_LIST_EXPORT_IMAGE_BYTES = MAX_FEISHU_MEDIA_DOWNLOAD_BYTES

// Token acquisition is shared by other callers. Detach this export on abort
// without cancelling another caller's token refresh, and never start its media fetch.
function waitForSharedResult<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void pending.then(
      value => { signal.removeEventListener('abort', abort); if (!signal.aborted) resolve(value) },
      error => { signal.removeEventListener('abort', abort); reject(signal.aborted ? signal.reason : error) },
    )
  })
}

function discardBody(response: Response, reason?: unknown) {
  void response.body?.cancel(reason).catch(() => undefined)
}

async function readImageBytes(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader()
  if (!reader) {
    signal.throwIfAborted()
    return Buffer.alloc(0)
  }
  const cancel = (reason: unknown) => {
    // Do not await an underlying source's possibly stalled cancellation promise.
    // Cancelling the reader resolves its pending read; the signal check below rejects.
    void reader.cancel(reason).catch(() => undefined)
  }
  const onAbort = () => cancel(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    if (signal.aborted) onAbort()
    signal.throwIfAborted()
    const declared = response.headers.get('content-length')?.trim()
    if (declared && /^\d+$/.test(declared) && Number(declared) > MAX_LABOR_LIST_EXPORT_IMAGE_BYTES) {
      const error = new Error('labor_list_export_too_large')
      cancel(error)
      throw error
    }
    const chunks: Uint8Array[] = []
    let bytes = 0
    while (true) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_LABOR_LIST_EXPORT_IMAGE_BYTES) {
        const error = new Error('labor_list_export_too_large')
        cancel(error)
        throw error
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks, bytes)
  } catch (error) {
    signal.throwIfAborted()
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
    reader.releaseLock()
  }
}

function validateImage(media: CachedFeishuMedia) {
  if (media.buffer.byteLength > MAX_LABOR_LIST_EXPORT_IMAGE_BYTES) throw new Error('labor_list_export_too_large')
  if (!media.buffer.byteLength) throw new Error('labor_list_export_image_unavailable')
  return media
}

export async function loadRemoteLaborListExportImage(
  config: AppConfig,
  ref: { fileToken: string; extra?: string },
  caller: AbortSignal,
): Promise<CachedFeishuMedia> {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(config.EXTERNAL_REQUEST_TIMEOUT_MS)])
  signal.throwIfAborted()
  const cached = await waitForSharedResult(readCachedFeishuMediaIfPresent(config, ref.fileToken, ref.extra), signal)
  signal.throwIfAborted()
  if (cached) return validateImage(cached)

  const { tenant_access_token } = await waitForSharedResult(getTenantAccessToken(config), signal)
  signal.throwIfAborted()
  const paths = feishuMediaDownloadPaths(ref.fileToken, ref.extra)
  for (let attempt = 0; attempt < FEISHU_MEDIA_FREQUENCY_LIMIT_ATTEMPTS; attempt += 1) {
    let frequencyLimited = false
    for (const [index, path] of paths.entries()) {
      signal.throwIfAborted()
      let response: Response
      try {
        response = await fetch(`${FEISHU_API}${path}`, {
          headers: { authorization: `Bearer ${tenant_access_token}` }, signal,
        })
      } catch (error) {
        signal.throwIfAborted()
        throw error
      }
      if (response.ok) {
        return validateImage({
          buffer: await readImageBytes(response, signal),
          contentType: response.headers.get('content-type') ?? 'application/octet-stream',
        })
      }
      if (response.status === 404 && index + 1 < paths.length) {
        discardBody(response)
        continue
      }
      if (response.status === 400 && response.headers.get('content-type')?.includes('json')) {
        const bytes = await readImageBytes(response, signal)
        let body: unknown
        try { body = JSON.parse(bytes.toString('utf8')) } catch { body = null }
        if (isFeishuMediaFrequencyLimit(response.status, body)) {
          frequencyLimited = true
          break
        }
      } else {
        discardBody(response)
      }
      signal.throwIfAborted()
      throw new Error('labor_list_export_image_unavailable')
    }
    if (!frequencyLimited || attempt + 1 === FEISHU_MEDIA_FREQUENCY_LIMIT_ATTEMPTS) break
    const delayMs = frequencyLimitRetryDelayMs(attempt, config)
    if (delayMs) {
      try { await delay(delayMs, undefined, { signal }) } catch (error) {
        signal.throwIfAborted()
        throw error
      }
    }
  }
  signal.throwIfAborted()
  throw new Error('labor_list_export_image_unavailable')
}
