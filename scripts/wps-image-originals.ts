import { open, realpath, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateWpsPng } from './wps-png'
import { PRODUCTION_IMAGE_MAX_BYTES } from '../shared/production-image-limits'

export type WpsFingerprint = { width: number; height: number; sha256: string }
export type WpsSnapshot = WpsFingerprint & { html: string; sequence: number }
export type WpsOriginalRequest = { references: string[]; fingerprint: WpsFingerprint; stream?: boolean }
export type WpsOriginalImage = { reference: string; name: string; bytes: Buffer; width: number; height: number }
const MAX_BYTES = PRODUCTION_IMAGE_MAX_BYTES
function fail(message: string): never { throw new Error(message) }

function imagePath(reference: string, cache: string) {
  try {
    const url = new URL(reference)
    if (url.protocol !== 'file:' || url.host || url.search || url.hash) throw new Error()
    const file = fileURLToPath(url)
    if (!/^clip_cell_image\d+\.png$/i.test(path.basename(file)) || path.dirname(file).toLowerCase() !== cache.toLowerCase()) throw new Error()
    return file
  } catch { return fail('只允许读取本次WPS复制所引用的原图') }
}

function sameStat(a: NonNullable<Awaited<ReturnType<typeof stat>>>, b: NonNullable<Awaited<ReturnType<typeof stat>>>) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs
}

export async function readWpsOriginals(request: WpsOriginalRequest, snapshot: WpsSnapshot, options: { cacheDirectory?: string; sequence: () => Promise<number>; onImage?: (image: WpsOriginalImage) => Promise<void> }) {
  const fp = request?.fingerprint
  if (!fp || !Number.isSafeInteger(fp.width) || !Number.isSafeInteger(fp.height) || fp.width < 1 || fp.height < 1 || fp.width * fp.height > 16_000_000 || !/^[a-f0-9]{64}$/.test(fp.sha256) ||
    fp.width !== snapshot.width || fp.height !== snapshot.height || fp.sha256 !== snapshot.sha256) fail('剪贴板内容已变化或无法核对，请返回WPS重新复制后粘贴')
  if (!Array.isArray(request.references) || !request.references.length || request.references.length > 1000 || request.references.some(ref => typeof ref !== 'string' || ref.length > 2048)) fail('WPS图片数量或引用不符合要求，请分批复制')
  const cache = path.resolve(options.cacheDirectory ?? path.join(os.tmpdir(), 'ksohtml'))
  // The allowed cache itself must not redirect into another directory.
  const canonicalParent = await realpath(path.dirname(cache))
  const canonicalCache = await realpath(cache).catch(() => fail('WPS原图缓存已失效，请重新复制'))
  if (canonicalCache.toLowerCase() !== path.join(canonicalParent, path.basename(cache)).toLowerCase()) fail('WPS原图缓存位置不符合要求')
  const allowed = new Set<string>()
  // Native HTML is read as data only: no DOM, fetch, scripts or external references.
  for (const match of snapshot.html.matchAll(/<(?:img|v:imagedata)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    try { allowed.add(imagePath(match[1]!.replace(/&amp;/g, '&'), cache).toLowerCase()) } catch { /* unrelated shapes are never authorized */ }
  }
  const requested = [...new Set(request.references)]
  const files = requested.map(reference => {
    const file = imagePath(reference, cache)
    if (!allowed.has(file.toLowerCase())) fail('剪贴板图片引用已变化，请重新复制后粘贴')
    return { reference, file }
  })
  const result: Array<{ reference: string; name: string; base64: string; width: number; height: number }> = []
  let total = 0
  for (const { reference, file } of files) {
    const canonical = await realpath(file).catch(() => fail('WPS原图已失效，请重新复制'))
    if (canonical.toLowerCase() !== path.join(canonicalCache, path.basename(file)).toLowerCase()) fail('WPS原图位置不符合要求')
    const handle = await open(canonical, 'r')
    try {
      const before = await handle.stat()
      if (!before.isFile() || before.nlink !== 1 || before.size < 33 || before.size > MAX_BYTES - total) fail('图片为空、已变化或原图总大小超过1024MB，请分批重新复制')
      const bytes = await handle.readFile()
      if (!sameStat(before, await handle.stat()) || !sameStat(before, await stat(file)) || (await realpath(file)).toLowerCase() !== canonical.toLowerCase()) fail('WPS原图读取期间已变化，请重新复制')
      const { width, height } = validateWpsPng(bytes)
      total += bytes.length
      if (options.onImage) await options.onImage({ reference, name: path.basename(file), bytes, width, height })
      else result.push({ reference, name: path.basename(file), base64: bytes.toString('base64'), width, height })
    } finally { await handle.close() }
  }
  if (await options.sequence() !== snapshot.sequence) fail('剪贴板在读取期间已变化，请重新复制后粘贴')
  return result
}
