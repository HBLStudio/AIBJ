import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES, MAX_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits.js'
import { FeishuMediaCache, feishuMediaCache, resetFeishuMediaCachesForTests } from './feishu-media-cache.js'

async function withTempCache<T>(run: (directory: string, cache: FeishuMediaCache) => Promise<T>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-feishu-media-'))
  try {
    return await run(directory, new FeishuMediaCache(directory, 2, 16))
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
    resetFeishuMediaCachesForTests()
  }
}

test('downloads existing Feishu media above the 16MB upload cap', () => {
  const source = readFileSync(new URL('./feishu-media-cache.ts', import.meta.url), 'utf8')
  assert.equal(MAX_FEISHU_MEDIA_DOWNLOAD_BYTES, 32 * 1024 * 1024)
  assert.ok(MAX_FEISHU_MEDIA_DOWNLOAD_BYTES > MAX_IMAGE_UPLOAD_BYTES)
  assert.match(source, /readResponseBufferWithLimit\(response, MAX_FEISHU_MEDIA_DOWNLOAD_BYTES\)/)
  assert.doesNotMatch(source, /readResponseBufferWithLimit\(response, MAX_IMAGE_UPLOAD_BYTES\)/)
})

test('coalesces concurrent loads and reuses memory for the same token', async () => {
  await withTempCache(async (_directory, cache) => {
    let loads = 0
    const loader = async () => {
      loads += 1
      await new Promise((resolve) => setTimeout(resolve, 30))
      return { buffer: Buffer.from('png'), contentType: 'image/png' }
    }
    const [first, second] = await Promise.all([
      cache.load('tok-1', undefined, loader),
      cache.load('tok-1', undefined, loader),
    ])
    assert.equal(loads, 1)
    assert.equal(first.buffer.toString(), 'png')
    assert.equal(second.buffer.toString(), 'png')
    await cache.load('tok-1', undefined, loader)
    assert.equal(loads, 1)
  })
})

test('reuses disk cache across cache instances and keeps extra in the key', async () => {
  await withTempCache(async (directory) => {
    let loads = 0
    const loader = async () => {
      loads += 1
      return { buffer: Buffer.from(`body-${loads}`), contentType: 'image/jpeg' }
    }
    const first = feishuMediaCache(directory)
    await first.load('tok-disk', 'extra-a', loader)
    resetFeishuMediaCachesForTests()
    const second = new FeishuMediaCache(directory)
    const hit = await second.load('tok-disk', 'extra-a', loader)
    assert.equal(loads, 1)
    assert.equal(hit.buffer.toString(), 'body-1')
    const missed = await second.load('tok-disk', 'extra-b', loader)
    assert.equal(loads, 2)
    assert.equal(missed.buffer.toString(), 'body-2')
  })
})

test('does not cache failed loads or empty bodies', async () => {
  await withTempCache(async (_directory, cache) => {
    let loads = 0
    await assert.rejects(() => cache.load('tok-fail', undefined, async () => {
      loads += 1
      throw new Error('feishu_attachment_download_failed')
    }), /feishu_attachment_download_failed/)
    const empty = await cache.load('tok-empty', undefined, async () => {
      loads += 1
      return { buffer: Buffer.alloc(0), contentType: 'image/png' }
    })
    assert.equal(empty.buffer.byteLength, 0)
    await cache.load('tok-empty', undefined, async () => {
      loads += 1
      return { buffer: Buffer.from('ok'), contentType: 'image/png' }
    })
    assert.equal(loads, 3)
  })
})

test('peek returns disk hits and does not invoke a loader', async () => {
  await withTempCache(async (directory, cache) => {
    await cache.load('tok-peek', 'extra-a', async () => ({ buffer: Buffer.from('cached'), contentType: 'image/png' }))
    const hit = await cache.peek('tok-peek', 'extra-a')
    assert.equal(hit?.buffer.toString(), 'cached')
    const miss = await cache.peek('tok-peek', 'extra-b')
    assert.equal(miss, null)
    resetFeishuMediaCachesForTests()
    const other = new FeishuMediaCache(directory)
    const diskHit = await other.peek('tok-peek', 'extra-a')
    assert.equal(diskHit?.buffer.toString(), 'cached')
  })
})

test('evicts the oldest disk cache entries when over the disk cap', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-feishu-media-disk-'))
  try {
    const writer = new FeishuMediaCache(directory, 8, 1024, 1_000_000_000, 100)
    await writer.load('tok-a', undefined, async () => ({ buffer: Buffer.from('aaaa'), contentType: 'text/plain' }))
    await writer.load('tok-b', undefined, async () => ({ buffer: Buffer.from('bbbb'), contentType: 'text/plain' }))
    await writer.load('tok-c', undefined, async () => ({ buffer: Buffer.from('cccc'), contentType: 'text/plain' }))
    const id = (token: string) => crypto.createHash('sha256').update(token).digest('hex')
    const now = Date.now()
    const stamp = async (token: string, ageMs: number) => {
      const at = new Date(now - ageMs)
      await Promise.all(['bin', 'json'].map((ext) => fs.utimes(path.join(directory, `${id(token)}.${ext}`), at, at)))
    }
    await stamp('tok-a', 30_000)
    await stamp('tok-b', 20_000)
    await stamp('tok-c', 10_000)
    const enforcer = new FeishuMediaCache(directory, 8, 1024, 10_000, 2)
    await enforcer.enforceDiskBudget()
    const names = await fs.readdir(directory)
    assert.equal(names.filter((name) => name.endsWith('.bin')).length, 2)
    resetFeishuMediaCachesForTests()
    const later = new FeishuMediaCache(directory, 8, 1024, 10_000, 2)
    assert.equal(await later.peek('tok-a'), null)
    assert.equal((await later.peek('tok-b'))?.buffer.toString(), 'bbbb')
    assert.equal((await later.peek('tok-c'))?.buffer.toString(), 'cccc')
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
    resetFeishuMediaCachesForTests()
  }
})

test('removes stale temp files while enforcing the disk budget', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-feishu-media-tmp-'))
  try {
    const stale = path.join(directory, 'dead.pid.abcd1234.tmp')
    await fs.writeFile(stale, 'leftover')
    const staleAge = new Date(Date.now() - 11 * 60 * 1000)
    await fs.utimes(stale, staleAge, staleAge)
    const cache = new FeishuMediaCache(directory, 8, 1024, 10_000, 8)
    await cache.enforceDiskBudget()
    assert.equal(await fs.access(stale).then(() => true, () => false), false)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
    resetFeishuMediaCachesForTests()
  }
})
