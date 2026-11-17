import crypto from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AppConfig } from '../../shared/config.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { downloadQuoteImage } from './feishu-base.js'
import { readResponseBufferWithLimit } from './response-body.js'
import { entryLease, isLeaseStorageError, readWithoutEntryLease, removeDeadEntryLeases, sameFileVersion } from './feishu-media-cache-lease.js'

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
type DiskFile = { name: string; stat: BigIntStats }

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
  private maintenanceTimer: NodeJS.Timeout | undefined
  private writtenEntries = 0
  private writtenBytes = 0
  private readonly activeIds = new Map<string, number>()
  private maintenanceDeferred = false
  private readonly counts = { memoryHits: 0, diskHits: 0, misses: 0, joined: 0, evicted: 0 }

  constructor(
    private readonly directory: string,
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
    private readonly maxDiskBytes = FEISHU_MEDIA_MAX_DISK_BYTES,
    private readonly maxDiskEntries = FEISHU_MEDIA_MAX_DISK_ENTRIES,
  ) {}

  statsSnapshot() {
    return { ...this.counts, memoryEntries: this.memory.size, memoryBytes: this.memoryBytes }
  }

  async peek(fileToken: string, extra?: string): Promise<CachedFeishuMedia | null> {
    const key = cacheKey(fileToken, extra)
    const hit = this.takeMemory(key)
    if (hit) return hit
    const disk = await this.readDisk(key)
    if (disk) {
      this.counts.diskHits += 1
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
    if (pending) { this.counts.joined += 1; return pending }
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
    this.counts.memoryHits += 1
    this.memory.delete(key)
    this.memory.set(key, hit)
    return hit
  }

  private async loadMiss(key: string, loader: MediaLoader) {
    const disk = await this.readDisk(key)
    if (disk) {
      this.counts.diskHits += 1
      this.rememberMemory(key, disk)
      this.scheduleDiskEnforce()
      return disk
    }
    this.counts.misses += 1
    const media = await loader()
    if (!media.buffer.byteLength || !isUsableContentType(media.contentType)) return media
    this.rememberMemory(key, media)
    try {
      if (await this.writeDisk(key, media)) {
        this.writtenEntries += 1
        this.writtenBytes += media.buffer.length
        this.scheduleDiskEnforce()
      }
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

  private async withDiskActivity<T>(id: string, mode: 'read' | 'write', run: (readOnly?: boolean) => Promise<T>) {
    if (mode === 'write' && this.activeIds.has(id)) return null
    this.activeIds.set(id, (this.activeIds.get(id) ?? 0) + 1)
    let release: (() => Promise<void>) | null = null
    try {
      try { release = await entryLease(this.directory, id, mode) } catch (error) {
        return mode === 'read' && isLeaseStorageError(error)
          ? await readWithoutEntryLease(this.directory, id, () => run(true)) : null
      }
      return release ? await run() : null
    } finally {
      await release?.()
      const count = (this.activeIds.get(id) ?? 1) - 1
      if (count) this.activeIds.set(id, count)
      else this.activeIds.delete(id)
    }
  }

  private async readDisk(key: string): Promise<CachedFeishuMedia | null> {
    const id = fileId(key)
    return this.withDiskActivity(id, 'read', async (readOnly) => {
      try {
        const meta = JSON.parse(await fs.readFile(path.join(this.directory, `${id}.json`), 'utf8')) as { contentType?: unknown }
        if (!isUsableContentType(meta.contentType)) return null
        const buffer = await fs.readFile(path.join(this.directory, `${id}.bin`))
        if (!buffer.byteLength) return null
        if (!readOnly) await this.touchDisk(id)
        return { buffer, contentType: meta.contentType }
      } catch { return null }
    })
  }

  private async writeDisk(key: string, media: CachedFeishuMedia) {
    const id = fileId(key)
    return this.withDiskActivity(id, 'write', async () => {
      const tmp = path.join(this.directory, `${id}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
      await fs.writeFile(tmp, media.buffer)
      await fs.writeFile(`${tmp}.json`, JSON.stringify({ contentType: media.contentType }))
      await replaceFile(tmp, path.join(this.directory, `${id}.bin`))
      await replaceFile(`${tmp}.json`, path.join(this.directory, `${id}.json`))
      return true
    })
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
    const remaining = DISK_ENFORCE_INTERVAL_MS - (Date.now() - this.lastEnforceAt)
    const writeLimit = Math.max(1, Math.min(16 * 1024 * 1024, this.maxDiskBytes > 0 ? this.maxDiskBytes / 4 : Infinity))
    if (this.lastEnforceAt && remaining > 0 && this.writtenEntries < 16 && this.writtenBytes < writeLimit) {
      if (!this.maintenanceTimer && (this.writtenEntries > 0 || this.maintenanceDeferred)) {
        this.maintenanceTimer = setTimeout(() => {
          this.maintenanceTimer = undefined
          this.scheduleDiskEnforce()
        }, remaining)
        this.maintenanceTimer.unref()
      }
      return
    }
    if (this.maintenanceTimer) clearTimeout(this.maintenanceTimer)
    this.maintenanceTimer = undefined
    this.enforceTask = new Promise<void>(resolve => setImmediate(resolve))
      .then(() => {
        this.lastEnforceAt = Date.now()
        this.writtenEntries = 0
        this.writtenBytes = 0
        return this.enforceDiskBudget()
      })
      .catch(() => undefined)
      .finally(() => {
        this.enforceTask = null
        if (this.writtenEntries > 0 || this.maintenanceDeferred) this.scheduleDiskEnforce()
      })
  }

  private async removeUnchanged(id: string, files: DiskFile[]) {
    const release = this.activeIds.has(id) ? null : await entryLease(this.directory, id, 'write')
    let removed = false
    try {
      if (!release) return false
      for (const file of files) {
        const current = await fs.stat(path.join(this.directory, file.name), { bigint: true })
        if (!sameFileVersion(current, file.stat)) return false
      }
      const deletions = await Promise.allSettled(files.map(file => fs.rm(path.join(this.directory, file.name), { force: true })))
      if (deletions.some(result => result.status === 'rejected')) return false
      removed = true
      return true
    } catch { return false } finally {
      await release?.()
      if (!removed) this.maintenanceDeferred = true
    }
  }

  async enforceDiskBudget() {
    if (this.maxDiskBytes <= 0 && this.maxDiskEntries <= 0) return
    this.lastEnforceAt = Date.now()
    this.writtenEntries = 0
    this.writtenBytes = 0
    this.maintenanceDeferred = false
    let names: string[]
    try {
      names = await fs.readdir(this.directory)
    } catch {
      return
    }
    const now = Date.now()
    type Pair = { id: string; bytes: number; mtimeMs: number; files: DiskFile[] }
    const bins = new Map<string, DiskFile>()
    const jsons = new Map<string, DiskFile>()
    for (const name of names) {
      const full = path.join(this.directory, name)
      if (name.endsWith('.leases')) {
        await removeDeadEntryLeases(full)
        continue
      }
      if (name.includes('.tmp')) {
        try {
          const stat = await fs.stat(full, { bigint: true })
          if (now - Number(stat.mtimeMs) > TMP_MAX_AGE_MS) await this.removeUnchanged(name.split('.')[0], [{ name, stat }])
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
        const stat = await fs.stat(full, { bigint: true })
        const meta = { stat, name }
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
        if (now - Number(bin.stat.mtimeMs) > TMP_MAX_AGE_MS) await this.removeUnchanged(id, [bin])
        continue
      }
      jsons.delete(id)
      pairs.push({
        id,
        bytes: Number(bin.stat.size + json.stat.size),
        mtimeMs: Math.max(Number(bin.stat.mtimeMs), Number(json.stat.mtimeMs)),
        files: [bin, json],
      })
    }
    for (const [id, json] of jsons) {
      if (now - Number(json.stat.mtimeMs) > TMP_MAX_AGE_MS) await this.removeUnchanged(id, [json])
    }
    pairs.sort((left, right) => left.mtimeMs - right.mtimeMs)
    let totalBytes = pairs.reduce((sum, pair) => sum + pair.bytes, 0)
    let remainingEntries = pairs.length
    while (
      pairs.length > 0
      && ((this.maxDiskEntries > 0 && remainingEntries > this.maxDiskEntries)
        || (this.maxDiskBytes > 0 && totalBytes > this.maxDiskBytes))
    ) {
      const oldest = pairs.shift()
      if (!oldest) break
      if (await this.removeUnchanged(oldest.id, oldest.files)) {
        this.counts.evicted += 1
        totalBytes -= oldest.bytes
        remainingEntries -= 1
      }
    }
    if (this.maintenanceDeferred) this.scheduleDiskEnforce()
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
