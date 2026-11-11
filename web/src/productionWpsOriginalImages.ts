export const WPS_HELPER_URL = 'http://127.0.0.1:8794'
export const WPS_HELPER_TOKEN_KEY = 'aibj-wps-original-images'
export const WPS_HELPER_DOWNLOAD = '/downloads/AIBJ-WPS-Image-Helper.zip'
export const isWpsOriginalReference = (source: string) => /^file:\/\/\/.*[\\/]ksohtml[\\/]clip_cell_image\d+\.png$/i.test(source)

export async function wpsClipboardFingerprint(files: File[]) {
  if (files.length !== 1 || files[0]!.type !== 'image/png' || files[0]!.size > 16 * 1024 * 1024) throw new Error('WPS未提供可核对的复制区域图片，请重新复制单元格区域，或上传原图')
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
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(22_000),
  }).catch(() => { throw new Error('无法连接本机图片助手。请确认助手已启动，并在浏览器提示时允许此网站访问本机网络，然后重试') })
  // Successful originals are bounded to 16MB before base64 encoding by the helper.
  if (Number(response.headers.get('content-length')) > 24 * 1024 * 1024) throw new Error('WPS原图总大小超过限制，请分批复制')
  const data = await response.json()
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'WPS原图读取失败，请重新授权后重试')
  return data
}

export async function readWpsOriginalImages(references: string[], files: File[], token: string) {
  if (!token) throw new Error('请先点击「启用WPS原图」，完成授权后重新复制并粘贴')
  const data = await helperRequest('/images', token, { references, fingerprint: await wpsClipboardFingerprint(files) })
  const expected = [...new Set(references)]
  if (!Array.isArray(data.images) || data.images.length !== expected.length) throw new Error('WPS原图与复制区域不一致，请重新复制')
  const names = new Set<string>(), seen = new Set<string>()
  let total = 0
  const originals = data.images.map((item: { reference: string; name: string; base64: string }) => {
    if (!expected.includes(item.reference) || seen.has(item.reference) || !/^clip_cell_image\d+\.png$/i.test(item.name) || names.has(item.name.toLowerCase()) || typeof item.base64 !== 'string' || item.base64.length > 23 * 1024 * 1024) throw new Error('WPS原图对应关系不明确，请重新复制')
    seen.add(item.reference); names.add(item.name.toLowerCase())
    const bytes = Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))
    total += bytes.length
    if (total > 16 * 1024 * 1024) throw new Error('WPS原图总大小超过16MB，请分批复制')
    if (bytes.length < 33 || ![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) throw new Error('WPS原图内容无效，请重新复制')
    return new File([bytes], item.name, { type: 'image/png' })
  }) as File[]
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
  const popup = window.open(WPS_HELPER_URL + '/authorize?origin=' + encodeURIComponent(location.origin), 'aibj-wps-authorization', 'popup,width=720,height=650')
  if (!popup) return Promise.reject(new Error('授权窗口被浏览器拦截，请允许弹窗后重试'))
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (token?: string, error?: string) => {
      if (settled) return
      settled = true; clearInterval(poll); clearTimeout(timeout)
      window.removeEventListener('message', message); signal.removeEventListener('abort', aborted)
      if (token) { popup.close(); resolve(token) }
      else reject(new Error(error ?? '授权已取消，请重试'))
    }
    const message = (event: MessageEvent) => {
      if (event.origin === WPS_HELPER_URL && event.source === popup && event.data?.type === 'aibj-wps-authorized' && /^[a-f0-9]{64}$/.test(event.data.token)) finish(event.data.token)
    }
    const aborted = () => { popup.close(); finish() }
    const poll = setInterval(() => { if (popup.closed) finish() }, 500)
    const timeout = setTimeout(() => { popup.close(); finish(undefined, '授权等待超时，请确认图片助手已启动后重试') }, 120_000)
    window.addEventListener('message', message); signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) aborted()
    void fetch(WPS_HELPER_URL + '/health', { mode: 'cors', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000) })
      .then(async response => {
        const data = await response.json()
        if (!response.ok || data.app !== 'aibj-wps-images' || data.version !== '1.0.0') throw new Error()
      }).catch(() => {
        if (!settled) { popup.close(); finish(undefined, '未能连接所需版本的图片助手。请先安装并启动，允许浏览器的本机网络访问，再点击启用') }
      })
  })
}

export const revokeWpsOriginalImages = (token: string) => helperRequest('/revoke', token, {}, AbortSignal.timeout(4000))
