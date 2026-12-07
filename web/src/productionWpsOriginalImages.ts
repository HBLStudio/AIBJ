import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits'
import { isWpsHelperVersionSupported, WPS_HELPER_MINIMUM_VERSION, WPS_HELPER_SETUP_NAME, WPS_HELPER_VERSION } from '../../shared/wps-image-helper-version'
import { readWpsImageStream } from './productionWpsImageStream'
export { WPS_HELPER_MINIMUM_VERSION, WPS_HELPER_VERSION }
export const WPS_HELPER_URL = 'http://127.0.0.1:8794'
export const WPS_HELPER_TOKEN_KEY = 'aibj-wps-original-images'
export const WPS_HELPER_DOWNLOAD = '/downloads/' + WPS_HELPER_SETUP_NAME
export const isWpsOriginalReference = (source: string) => /^file:\/\/\/.*[\\/]ksohtml[\\/]clip_cell_image\d+\.png$/i.test(source)

export class WpsHelperError extends Error {
  constructor(message: string, readonly status = 0) { super(message) }
}

export class WpsHelperUpdateRequiredError extends WpsHelperError {
  constructor(readonly installedVersion: string) {
    super(`当前版本${installedVersion}，请更新至${WPS_HELPER_VERSION}，完成后检查连接。`)
  }
}

export async function wpsClipboardFingerprint(files: File[]) {
  if (files.length !== 1 || files[0]!.type !== 'image/png') throw new Error('WPS未提供可核对的复制区域图片，请重新复制单元格区域，或上传原图')
  if (files[0]!.size > PRODUCTION_IMAGE_MAX_BYTES) throw new Error('WPS复制区域图片超过1024MB，请分批复制')
  const image = await createImageBitmap(files[0]!)
  try {
    if (!image.width || !image.height || image.width * image.height > 16_000_000) throw new Error('WPS复制区域过大，请分批复制')
    const canvas = document.createElement('canvas')
    canvas.width = image.width; canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, image.width, image.height).data
    const rgb = new Uint8Array(image.width * image.height * 3)
    for (let source = 0, target = 0; source < pixels.length; source += 4) {
      rgb[target++] = pixels[source]!; rgb[target++] = pixels[source + 1]!; rgb[target++] = pixels[source + 2]!
    }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', rgb))
    return { width: image.width, height: image.height, sha256: Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') }
  } finally { image.close() }
}

async function helperRequest(route: string, token: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(WPS_HELPER_URL + route, {
    method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(22_000),
  }).catch(error => {
    if (signal?.aborted) throw error
    throw new WpsHelperError('图片助手未连接。请打开助手，并允许浏览器访问本机网络后重试。')
  })
  // This endpoint carries connection/settings metadata. Image bytes use the stream reader.
  if (Number(response.headers.get('content-length')) > 1024 * 1024) throw new Error('图片助手连接响应异常，请重新检查连接')
  const data = await response.json().catch(() => { throw new WpsHelperError('图片助手响应异常，请检查连接后重试。') })
  if (!response.ok) throw new WpsHelperError(typeof data?.error === 'string' ? data.error : 'WPS原图读取失败，请检查助手后重试', response.status)
  if (!data || typeof data !== 'object') throw new WpsHelperError('图片助手响应异常，请检查连接后重试。')
  return data
}

export async function checkWpsImageHelper(signal?: AbortSignal) {
  const response = await fetch(WPS_HELPER_URL + '/health', {
    mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(5000),
  }).catch(error => {
    if (signal?.aborted) throw error
    throw new WpsHelperError('图片助手未连接。请打开助手，并允许浏览器访问本机网络后重试。')
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.app !== 'aibj-wps-images') throw new WpsHelperError('未连接到图片助手，请检查后重试。')
  if (!isWpsHelperVersionSupported(data.version)) {
    const version = typeof data.version === 'string' && /^\d+\.\d+\.\d+$/.test(data.version) ? data.version : '未知'
    throw new WpsHelperUpdateRequiredError(version)
  }
}

export async function resumeWpsOriginalImages(signal?: AbortSignal) {
  await checkWpsImageHelper(signal)
  const data = await helperRequest('/session', '', {}, signal)
  if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) throw new WpsHelperError('图片助手连接确认失败，请重试。')
  return data.token as string
}

export async function readWpsOriginalImages(references: string[], files: File[], token: string, signal?: AbortSignal) {
  if (!token) throw new WpsHelperError('请先连接图片助手并确认网站信任。', 401)
  const response = await fetch(WPS_HELPER_URL + '/images', {
    method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ references, fingerprint: await wpsClipboardFingerprint(files), stream: true }),
    signal: signal ?? AbortSignal.timeout(10 * 60_000),
  }).catch(error => {
    if (signal?.aborted) throw error
    throw new WpsHelperError('图片助手未连接，请打开助手后重试。')
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new WpsHelperError(typeof data?.error === 'string' ? data.error : 'WPS原图读取失败，请重试', response.status)
  }
  const originals = await readWpsImageStream(response, references)
  if (originals.reduce((sum, file) => sum + file.size, 0) > PRODUCTION_IMAGE_MAX_BYTES) throw new Error('WPS原图总大小超过1024MB，请分批复制')
  // A valid-looking header is not enough: reject the whole batch before any cell can be replaced.
  try {
    for (const file of originals) {
      const image = await createImageBitmap(file)
      try { if (!image.width || !image.height || image.width * image.height > 100_000_000) throw new Error() }
      finally { image.close() }
    }
  } catch { throw new Error('WPS原图损坏或无法解码，请重新复制或上传原图') }
  return originals
}

export function authorizeWpsOriginalImages(signal: AbortSignal): Promise<string> {
  // Must open synchronously within the user's click, before any asynchronous health request.
  const popup = window.open(WPS_HELPER_URL + '/authorize?origin=' + encodeURIComponent(location.origin), 'aibj-wps-authorization', 'popup,width=440,height=540')
  if (!popup) return Promise.reject(new Error('授权窗口被浏览器拦截，请允许弹窗后重试'))
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (token?: string, error?: string | Error) => {
      if (settled) return
      settled = true; clearInterval(poll); clearTimeout(timeout)
      window.removeEventListener('message', message); signal.removeEventListener('abort', aborted)
      if (token) { popup.close(); resolve(token) }
      else reject(error instanceof Error ? error : new Error(error ?? '授权已取消，请重试'))
    }
    const message = (event: MessageEvent) => {
      if (event.origin === WPS_HELPER_URL && event.source === popup && event.data?.type === 'aibj-wps-authorized' && /^[a-f0-9]{64}$/.test(event.data.token)) finish(event.data.token)
    }
    const aborted = () => { popup.close(); finish() }
    const poll = setInterval(() => { if (popup.closed) finish() }, 500)
    const timeout = setTimeout(() => { popup.close(); finish(undefined, '授权等待超时，请确认图片助手已启动后重试') }, 120_000)
    window.addEventListener('message', message); signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) aborted()
    void checkWpsImageHelper(AbortSignal.any([signal, AbortSignal.timeout(5000)]))
      .catch(error => {
        if (!settled) { popup.close(); finish(undefined, error instanceof Error ? error : '请先安装并打开图片助手，然后重试。') }
      })
  })
}

export const revokeWpsOriginalImages = (token: string) => helperRequest('/revoke', token, {}, AbortSignal.timeout(4000))
