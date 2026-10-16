import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AppConfig } from '../../shared/config.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { downloadQuoteImage } from './feishu-base.js'
import { readResponseBufferWithLimit } from './response-body.js'

export const FEISHU_MEDIA_CACHE_CONTROL = 'private, max-age=86400, immutable'
export const FEISHU_MEDIA_CACHE_DIR = 'feishu-media-cache'
export const FEISHU_MEDIA_MAX_DISK_BYTES = 512 * 1024 * 1024
export const FEISHU_MEDIA_MAX_DISK_ENTRIES = 4000

const DEFAULT_MAX_ENTRIES = 64
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024
const MAX_CONTENT_TYPE_LENGTH = 200
const TMP_MAX_AGE_MS = 10 * 60 * 1000
const DISK_ENFORCE_INTERVAL_MS = 60_000

export type CachedFeishuMedia = { buffer: Buffer; contentType: string }
type MediaLoader = () => Promise<CachedFeishuMedia>

const caches = new Map<string, FeishuMediaCache>()

function cacheKey(fileToken: string, extra?: string) {
  return extra ? `${fileToken}\n${extra}` : fileToken
}

function fileId(key: string) {
  return crypto.createHash('sha256').update(key).digest('hex')
}

function isUsableContentType(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_CONTENT_TYPE_LENGTH
}

async function replaceFile(tmpPath: string, destPath: string) {
  await fs.rm(destPath, { force: true })
  await fs.rename(tmpPath, destPath)
}

export class FeishuMediaCache {
  private readonly memory = new Map<string, CachedFeishuMedia>()
  private readonly inflight = new Map<string, Promise<CachedFeishuMedia>>()
  private memoryBytes = 0
  private enforceTask: Promise<void> | null = null
  private lastEnforceAt = 0

  constructor(
    private readonly directory: string,
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
    private readonly maxDiskBytes = FEISHU_MEDIA_MAX_DISK_BYTES,
    private readonly maxDiskEntries = FEISHU_MEDIA_MAX_DISK_ENTRIES,
  ) {}

  async peek(fileToken: string, extra?: string): Promise<CachedFeishuMedia | null> {
    const key = cacheKey(fileToken, extra)
    const hit = this.takeMemory(key)
    if (hit) return hit
    const disk = await this.readDisk(key)
    if (disk) {
      this.rememberMemory(key, disk)
      this.scheduleDiskEnforce()
      return disk
    }
    return null
  }

  async load(fileToken: string, extra: string | undefined, loader: MediaLoader): Promise<CachedFeishuMedia> {
    const key = cacheKey(fileToken, extra)
    const hit = this.takeMemory(key)
    if (hit) return hit
    const pending = this.inflight.get(key)
    if (pending) return pending
    const task = this.loadMiss(key, loader)
    this.inflight.set(key, task)
    try {
      return await task
    } finally {
      this.inflight.delete(key)
    }
  }

  private takeMemory(key: string) {
    const hit = this.memory.get(key)
    if (!hit) return null
    this.memory.delete(key)
    this.memory.set(key, hit)
    return hit
  }

  private async loadMiss(key: string, loader: MediaLoader) {
    const disk = await this.readDisk(key)
    if (disk) {
      this.rememberMemory(key, disk)
      this.scheduleDiskEnforce()
      return disk
    }
    const media = await loader()
    if (!media.buffer.byteLength || !isUsableContentType(media.contentType)) return media
    this.rememberMemory(key, media)
    try {
      await this.writeDisk(key, media)
      await this.enforceDiskBudget()
    } catch {
      // Disk cache is a speed hint; a failed write must not block the response.
    }
    return media
  }

  private rememberMemory(key: string, media: CachedFeishuMedia) {
    if (media.buffer.byteLength > this.maxBytes) return
    const existing = this.memory.get(key)
    if (existing) {
      this.memoryBytes -= existing.buffer.byteLength
      this.memory.delete(key)
    }
    while (this.memory.size >= this.maxEntries || this.memoryBytes + media.buffer.byteLength > this.maxBytes) {
      const oldest = this.memory.keys().next().value
      if (oldest === undefined) break
      const removed = this.memory.get(oldest)
      this.memory.delete(oldest)
      if (removed) this.memoryBytes -= removed.buffer.byteLength
    }
    this.memory.set(key, media)
    this.memoryBytes += media.buffer.byteLength
  }

  private async readDisk(key: string): Promise<CachedFeishuMedia | null> {
    const id = fileId(key)
    try {
      const meta = JSON.parse(await fs.readFile(path.join(this.directory, `${id}.json`), 'utf8')) as { contentType?: unknown }
      if (!isUsableContentType(meta.contentType)) return null
      const buffer = await fs.readFile(path.join(this.directory, `${id}.bin`))
      if (!buffer.byteLength) return null
      await this.touchDisk(id)
      return { buffer, contentType: meta.contentType }
    } catch {
      return null
    }
  }

  private async writeDisk(key: string, media: CachedFeishuMedia) {
    await fs.mkdir(this.directory, { recursive: true })
    const id = fileId(key)
    const tmp = path.join(this.directory, `${id}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
    await fs.writeFile(tmp, media.buffer)
    await fs.writeFile(`${tmp}.json`, JSON.stringify({ contentType: media.contentType }))
    await replaceFile(tmp, path.join(this.directory, `${id}.bin`))
    await replaceFile(`${tmp}.json`, path.join(this.directory, `${id}.json`))
  }

  private async touchDisk(id: string) {
    const now = new Date()
    await Promise.all([
      fs.utimes(path.join(this.directory, `${id}.bin`), now, now).catch(() => undefined),
      fs.utimes(path.join(this.directory, `${id}.json`), now, now).catch(() => undefined),
    ])
  }

  private scheduleDiskEnforce() {
    if (this.maxDiskBytes <= 0 && this.maxDiskEntries <= 0) return
    if (this.enforceTask) return
    if (this.lastEnforceAt && Date.now() - this.lastEnforceAt < DISK_ENFORCE_INTERVAL_MS) return
    this.enforceTask = this.enforceDiskBudget().finally(() => {
      this.enforceTask = null
    })
  }

  async enforceDiskBudget() {
    if (this.maxDiskBytes <= 0 && this.maxDiskEntries <= 0) return
    this.lastEnforceAt = Date.now()
    let names: string[]
    try {
      names = await fs.readdir(this.directory)
    } catch {
      return
    }
    const now = Date.now()
    type Pair = { id: string; bytes: number; mtimeMs: number }
    const bins = new Map<string, { bytes: number; mtimeMs: number; name: string }>()
    const jsons = new Map<string, { bytes: number; mtimeMs: number; name: string }>()
    for (const name of names) {
      const full = path.join(this.directory, name)
      if (name.includes('.tmp')) {
        try {
          const stat = await fs.stat(full)
          if (now - stat.mtimeMs > TMP_MAX_AGE_MS) await fs.rm(full, { force: true })
        } catch {
          // leftover temp files are best-effort
        }
        continue
      }
      const isBin = name.endsWith('.bin')
      const isJson = name.endsWith('.json')
      if (!isBin && !isJson) continue
      const id = name.slice(0, isBin ? -4 : -5)
      try {
        const stat = await fs.stat(full)
        const meta = { bytes: stat.size, mtimeMs: stat.mtimeMs, name }
        if (isBin) bins.set(id, meta)
        else jsons.set(id, meta)
      } catch {
        // skip vanished files
      }
    }
    const pairs: Pair[] = []
    for (const [id, bin] of bins) {
      const json = jsons.get(id)
      if (!json) {
        await fs.rm(path.join(this.directory, bin.name), { force: true }).catch(() => undefined)
        continue
      }
      jsons.delete(id)
      pairs.push({
        id,
        bytes: bin.bytes + json.bytes,
        mtimeMs: Math.max(bin.mtimeMs, json.mtimeMs),
      })
    }
    for (const json of jsons.values()) {
      await fs.rm(path.join(this.directory, json.name), { force: true }).catch(() => undefined)
    }
    pairs.sort((left, right) => left.mtimeMs - right.mtimeMs)
    let totalBytes = pairs.reduce((sum, pair) => sum + pair.bytes, 0)
    while (
      pairs.length > 0
      && ((this.maxDiskEntries > 0 && pairs.length > this.maxDiskEntries)
        || (this.maxDiskBytes > 0 && totalBytes > this.maxDiskBytes))
    ) {
      const oldest = pairs.shift()
      if (!oldest) break
      totalBytes -= oldest.bytes
      await Promise.all([
        fs.rm(path.join(this.directory, `${oldest.id}.bin`), { force: true }),
        fs.rm(path.join(this.directory, `${oldest.id}.json`), { force: true }),
      ]).catch(() => undefined)
    }
  }
}

export function feishuMediaCache(directory: string, options?: {
  maxEntries?: number
  maxBytes?: number
  maxDiskBytes?: number
  maxDiskEntries?: number
}) {
  const existing = caches.get(directory)
  if (existing) return existing
  const created = new FeishuMediaCache(
    directory,
    options?.maxEntries,
    options?.maxBytes,
    options?.maxDiskBytes,
    options?.maxDiskEntries,
  )
  caches.set(directory, created)
  return created
}

export function resetFeishuMediaCachesForTests() {
  caches.clear()
}

export function feishuMediaCacheDirectory(config: AppConfig) {
  return path.join(config.BUSINESS_DATA_DIR, FEISHU_MEDIA_CACHE_DIR)
}

export async function downloadCachedFeishuMedia(config: AppConfig, fileToken: string, extra?: string) {
  const cache = feishuMediaCache(feishuMediaCacheDirectory(config))
  return cache.load(fileToken, extra, async () => {
    const response = await downloadQuoteImage(config, fileToken, extra)
    return {
      buffer: await readResponseBufferWithLimit(response, MAX_FEISHU_MEDIA_DOWNLOAD_BYTES),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    }
  })
}

export async function readCachedFeishuMediaIfPresent(config: AppConfig, fileToken: string, extra?: string) {
  return feishuMediaCache(feishuMediaCacheDirectory(config)).peek(fileToken, extra)
}
