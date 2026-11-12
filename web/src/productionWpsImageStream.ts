import { PRODUCTION_IMAGE_MAX_BYTES, WPS_IMAGE_CHUNK_BYTES } from '../../shared/production-image-limits'

const invalid = (): never => { throw new Error('WPS原图传输不完整或对应关系不明确，请重新复制后重试') }

/** Only return originals after the entire authenticated stream has completed. */
export async function readWpsImageStream(response: Response, references: string[]): Promise<File[]> {
  if (!response.body || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) return invalid()
  const expected = new Set(references), seen = new Set<string>(), names = new Set<string>()
  const reader = response.body.getReader(), decoder = new TextDecoder()
  const files: File[] = []
  let pending = '', total = 0, complete = false
  let current: { name: string; size: number; received: number; chunks: Uint8Array<ArrayBuffer>[] } | undefined
  const finish = () => {
    if (!current) return
    if (current.received !== current.size) invalid()
    files.push(new File(current.chunks, current.name, { type: 'image/png' }))
    current = undefined
  }
  const accept = (line: string) => {
    if (complete) invalid()
    let value
    try { value = JSON.parse(line) } catch { return invalid() }
    if (value?.type === 'error') throw new Error(typeof value.error === 'string' ? value.error : 'WPS原图读取失败，请重试')
    if (value?.type === 'image') {
      finish()
      if (!expected.has(value.reference) || seen.has(value.reference) || typeof value.name !== 'string' || !/^clip_cell_image\d+\.png$/i.test(value.name) || names.has(value.name.toLowerCase()) || !Number.isSafeInteger(value.size) || value.size < 33) invalid()
      total += value.size
      if (total > PRODUCTION_IMAGE_MAX_BYTES) throw new Error('WPS原图总大小超过1024MB，请分批复制')
      seen.add(value.reference); names.add(value.name.toLowerCase())
      current = { name: value.name, size: value.size, received: 0, chunks: [] }
    } else if (value?.type === 'chunk') {
      if (!current || value.offset !== current.received || typeof value.base64 !== 'string' || !value.base64.length || value.base64.length > Math.ceil(WPS_IMAGE_CHUNK_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.base64)) return invalid()
      const binary = atob(value.base64)
      if (!binary.length || binary.length > WPS_IMAGE_CHUNK_BYTES || current.received + binary.length > current.size) invalid()
      current.chunks.push(Uint8Array.from(binary, c => c.charCodeAt(0)))
      current.received += binary.length
    } else if (value?.type === 'done') {
      finish()
      if (value.count !== expected.size || files.length !== expected.size || value.total !== total) invalid()
      complete = true
    } else invalid()
  }
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      pending += decoder.decode(part.value, { stream: true })
      let end: number
      while ((end = pending.indexOf('\n')) >= 0) {
        if (end > 2 * 1024 * 1024) invalid()
        accept(pending.slice(0, end)); pending = pending.slice(end + 1)
      }
      if (pending.length > 2 * 1024 * 1024) invalid()
    }
    pending += decoder.decode()
    if (!complete || pending.length) invalid()
    return files
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}
