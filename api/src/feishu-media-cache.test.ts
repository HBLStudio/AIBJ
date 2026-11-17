import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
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

test('a cache miss can respond without waiting for disk budget scanning', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-media-maintenance-'))
  let release!: () => void
  let started!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const scanning = new Promise<void>((resolve) => { started = resolve })
  class SlowMaintenanceCache extends FeishuMediaCache {
    override async enforceDiskBudget() { started(); await gate }
  }
  const cache = new SlowMaintenanceCache(directory)
  let responded = false
  const pending = cache.load('new-image', undefined, async () => ({ buffer: Buffer.from('image'), contentType: 'image/png' }))
    .then(() => { responded = true })
  try {
    await scanning
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(responded, true, 'image delivery must not wait behind cache directory scanning')
  } finally {
    release()
    await pending
    await fs.rm(directory, { recursive: true, force: true })
  }
})

test('maintenance retains new partial writes and removes only stale orphan files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-media-orphans-'))
  try {
    const recent = path.join(directory, 'writing.bin')
    const stale = path.join(directory, 'orphan.json')
    await fs.writeFile(recent, 'in progress')
    await fs.writeFile(stale, '{}')
    const at = new Date(Date.now() - 11 * 60_000)
    await fs.utimes(stale, at, at)
    const cache = new FeishuMediaCache(directory)
    await cache.enforceDiskBudget()
    assert.equal(await fs.readFile(recent, 'utf8'), 'in progress')
    assert.equal(await fs.access(stale).then(() => true, () => false), false)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

async function seed(directory: string, token: string, contentType: string | null = 'image/png') {
  const id = crypto.createHash('sha256').update(token).digest('hex')
  await fs.writeFile(path.join(directory, `${id}.bin`), 'old')
  await fs.writeFile(path.join(directory, `${id}.json`), JSON.stringify({ contentType }))
  return id
}

for (const separateInstance of [false, true]) {
  test(`maintenance skips an active disk read (${separateInstance ? 'independent' : 'same'} instance)`, { timeout: 10_000 }, async (t) => {
    await withTempCache(async (directory) => {
      const id = await seed(directory, 'reading')
      const cleaner = new FeishuMediaCache(directory, 2, 16, 1, 8)
      const reader = separateInstance ? new FeishuMediaCache(directory, 2, 16, 0, 0) : cleaner
      const started = gate()
      const resume = gate()
      const readFile = fs.readFile
      const mock = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
        if (String(args[0]) === path.join(directory, `${id}.bin`)) {
          started.resolve()
          await resume.promise
        }
        return readFile(...args)
      })
      const reading = reader.peek('reading')
      try {
        await started.promise
        await cleaner.enforceDiskBudget()
        assert.equal(await fs.readFile(path.join(directory, `${id}.json`), 'utf8').catch(() => null), '{"contentType":"image/png"}')
        assert.equal(cleaner.statsSnapshot().evicted, 0)
      } finally {
        resume.resolve()
        await reading
        mock.mock.restore()
      }
      assert.equal((await reading)?.buffer.toString(), 'old')
      await cleaner.enforceDiskBudget()
      assert.equal(await fs.access(path.join(directory, `${id}.bin`)).then(() => true, () => false), false)
      assert.equal(cleaner.statsSnapshot().evicted, 1)
    })
  })
}

test('maintenance skips a writer between installing the body and metadata', { timeout: 10_000 }, async (t) => {
  await withTempCache(async (directory) => {
    const id = await seed(directory, 'writing', null)
    const installed = gate()
    const resume = gate()
    const rename = fs.rename
    const mock = t.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
      await rename(...args)
      if (String(args[1]) === path.join(directory, `${id}.bin`)) {
        installed.resolve()
        await resume.promise
      }
    })
    const writer = new FeishuMediaCache(directory, 2, 16, 0, 0)
    const writing = writer.load('writing', undefined, async () => ({ buffer: Buffer.from('new'), contentType: 'image/jpeg' }))
    try {
      await installed.promise
      await new FeishuMediaCache(directory, 2, 16, 1, 8).enforceDiskBudget()
      assert.equal(await fs.readFile(path.join(directory, `${id}.bin`), 'utf8').catch(() => null), 'new')
      assert.equal(await fs.readFile(path.join(directory, `${id}.json`), 'utf8'), '{"contentType":null}')
    } finally {
      resume.resolve()
      await writing
      mock.mock.restore()
    }
    const read = await new FeishuMediaCache(directory, 2, 16, 0, 0).peek('writing')
    assert.equal(read?.contentType, 'image/jpeg')
    assert.equal(read?.buffer.toString(), 'new')
  })
})

test('maintenance retains an active writer temporary file even beyond the orphan age', { timeout: 10_000 }, async (t) => {
  await withTempCache(async (directory) => {
    const started = gate()
    const resume = gate()
    const writeFile = fs.writeFile
    let temporary = ''
    const mock = t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof fs.writeFile>) => {
      await writeFile(...args)
      if (String(args[0]).endsWith('.tmp')) {
        temporary = String(args[0])
        const old = new Date(Date.now() - 11 * 60_000)
        await fs.utimes(temporary, old, old)
        started.resolve()
        await resume.promise
      }
    })
    const writing = new FeishuMediaCache(directory, 2, 16, 0, 0).load('slow-write', undefined,
      async () => ({ buffer: Buffer.from('new'), contentType: 'image/png' }))
    try {
      await started.promise
      await new FeishuMediaCache(directory).enforceDiskBudget()
      assert.equal(await fs.readFile(temporary, 'utf8').catch(() => null), 'new')
    } finally {
      resume.resolve()
      await writing
      mock.mock.restore()
    }
    assert.equal((await new FeishuMediaCache(directory, 2, 16, 0, 0).peek('slow-write'))?.buffer.toString(), 'new')
  })
})

for (const kind of ['pair', 'temporary', 'orphan'] as const) {
  test(`maintenance rechecks a ${kind} replaced after its scan`, { timeout: 10_000 }, async (t) => {
    await withTempCache(async (directory) => {
      const id = kind === 'pair' ? await seed(directory, 'replaced', null) : 'replaced'
      const target = path.join(directory, `${id}.${kind === 'pair' ? 'json' : kind === 'temporary' ? '123.abcd.tmp' : 'bin'}`)
      if (kind !== 'pair') await fs.writeFile(target, 'old')
      const old = new Date(Date.now() - 11 * 60_000)
      await fs.utimes(target, old, old)
      const scanned = gate()
      const resume = gate()
      const stat = fs.stat
      let paused = false
      const mock = t.mock.method(fs, 'stat', async (...args: Parameters<typeof fs.stat>) => {
        const snapshot = await stat(...args)
        if (!paused && String(args[0]) === target) {
          paused = true
          scanned.resolve()
          await resume.promise
        }
        return snapshot
      })
      const cleaning = new FeishuMediaCache(directory, 2, 16, 1, 8).enforceDiskBudget()
      try {
        await scanned.promise
        if (kind === 'pair') {
          await new FeishuMediaCache(directory, 2, 16, 0, 0).load('replaced', undefined,
            async () => ({ buffer: Buffer.from('replacement'), contentType: 'image/jpeg' }))
        } else {
          await fs.rm(target)
          await fs.writeFile(target, 'replacement')
        }
      } finally {
        resume.resolve()
        await cleaning
        mock.mock.restore()
      }
      assert.equal(await fs.readFile(kind === 'pair' ? path.join(directory, `${id}.bin`) : target, 'utf8').catch(() => null), 'replacement')
      if (kind === 'pair') assert.equal(await fs.readFile(target, 'utf8'), '{"contentType":"image/jpeg"}')
    })
  })
}

for (const crashed of [false, true]) {
  test(`another process protects active reads and releases ${crashed ? 'crashed' : 'completed'} activity`, { timeout: 15_000 }, async () => {
    await withTempCache(async (directory) => {
      const id = await seed(directory, 'process-read')
      const ready = gate()
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
        import fs from 'node:fs/promises'
        import { FeishuMediaCache } from ${JSON.stringify(new URL('./feishu-media-cache.ts', import.meta.url).href)}
        const readFile = fs.readFile
        fs.readFile = async (...args) => {
          if (String(args[0]).endsWith('.bin')) {
            process.send('reading')
            await new Promise(resolve => process.once('message', resolve))
          }
          return readFile(...args)
        }
        const hit = await new FeishuMediaCache(process.argv[1], 2, 16, 0, 0).peek('process-read')
        process.send({ body: hit?.buffer.toString() })
        process.disconnect()
      `, directory], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true })
      let body: string | undefined
      let errors = ''
      child.stderr?.on('data', (chunk) => { errors += String(chunk) })
      child.on('message', (message) => {
        if (message === 'reading') ready.resolve()
        else if (message && typeof message === 'object' && 'body' in message) body = String(message.body)
      })
      const exited = new Promise<void>((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', () => { ready.resolve(); resolve() })
      })
      const cleaner = new FeishuMediaCache(directory, 2, 16, 1, 8)
      try {
        await ready.promise
        assert.equal(child.exitCode, null, errors)
        await cleaner.enforceDiskBudget()
        assert.equal(await fs.access(path.join(directory, `${id}.bin`)).then(() => true, () => false), true)
        if (crashed) child.kill()
        else child.send('resume')
        await exited
        if (!crashed) assert.equal(body, 'old', errors)
        await cleaner.enforceDiskBudget()
        assert.equal(await fs.access(path.join(directory, `${id}.bin`)).then(() => true, () => false), false)
        assert.deepEqual(await fs.readdir(directory), [], 'completed and dead owners must not leave lease files')
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill()
        await exited
      }
    })
  })
}

test('failed paired deletion keeps protection until every pending removal has settled', { timeout: 10_000 }, async (t) => {
  await withTempCache(async (directory) => {
    const id = await seed(directory, 'partial-delete', null)
    const removing = gate()
    const resume = gate()
    const rm = fs.rm
    const mock = t.mock.method(fs, 'rm', async (...args: Parameters<typeof fs.rm>) => {
      if (String(args[0]) === path.join(directory, `${id}.bin`)) throw new Error('injected disk error')
      if (String(args[0]) === path.join(directory, `${id}.json`)) {
        removing.resolve()
        await resume.promise
      }
      return rm(...args)
    })
    const cleaner = new FeishuMediaCache(directory, 2, 16, 1, 8)
    const cleaning = cleaner.enforceDiskBudget()
    try {
      await removing.promise
      assert.equal(await Promise.race([
        cleaning.then(() => 'finished'),
        new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 100)),
      ]), 'pending', 'maintenance must await both removals, including after a sibling fails')
      const delivered = await new FeishuMediaCache(directory, 2, 16, 0, 0).load('partial-delete', undefined,
        async () => ({ buffer: Buffer.from('replacement'), contentType: 'image/jpeg' }))
      assert.equal(delivered.buffer.toString(), 'replacement', 'contention must still allow source delivery')
      assert.equal(await fs.readFile(path.join(directory, `${id}.bin`), 'utf8'), 'old',
        'a pending delete must still exclude a replacement writer')
    } finally {
      resume.resolve()
      await cleaning
      mock.mock.restore()
    }
    assert.equal(cleaner.statsSnapshot().evicted, 0, 'partial deletion is not a complete eviction')
  })
})

test('shared readers retain protection until the last read and busy entries still count toward the cap', { timeout: 10_000 }, async (t) => {
  await withTempCache(async (directory) => {
    const id = await seed(directory, 'shared-read')
    for (const [token, age] of [['shared-read', 30_000], ['idle-a', 20_000], ['idle-b', 10_000]] as const) {
      const entry = token === 'shared-read' ? id : await seed(directory, token)
      const at = new Date(Date.now() - age)
      await Promise.all(['bin', 'json'].map(ext => fs.utimes(path.join(directory, `${entry}.${ext}`), at, at)))
    }
    const started = gate()
    const resumes = [gate(), gate()]
    const readFile = fs.readFile
    let paused = 0
    const mock = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
      if (String(args[0]) === path.join(directory, `${id}.bin`) && paused < 2) {
        const index = paused++
        if (paused === 2) started.resolve()
        await resumes[index].promise
      }
      return readFile(...args)
    })
    const cache = new FeishuMediaCache(directory, 2, 16, 0, 0)
    const cleaner = new FeishuMediaCache(directory, 2, 16, 0, 1)
    const reads = [cache.peek('shared-read'), cache.peek('shared-read')]
    try {
      await started.promise
      resumes[0].resolve()
      // Either call may have acquired its filesystem marker first.
      assert.equal((await Promise.race(reads))?.buffer.toString(), 'old')
      const oldest = new Date(Date.now() - 60_000)
      await Promise.all(['bin', 'json'].map(ext => fs.utimes(path.join(directory, `${id}.${ext}`), oldest, oldest)))
      await cleaner.enforceDiskBudget()
      assert.deepEqual((await fs.readdir(directory)).filter(name => name.endsWith('.bin')), [`${id}.bin`])
      assert.equal(cleaner.statsSnapshot().evicted, 2, 'skipped active entries must not be counted as removed')
      const shared = await new FeishuMediaCache(directory, 2, 16, 0, 0).peek('shared-read')
      assert.equal(shared?.buffer.toString(), 'old', 'another reader must be allowed alongside an active read')
    } finally {
      resumes.forEach(resume => resume.resolve())
      await Promise.all(reads)
      mock.mock.restore()
    }
    await new FeishuMediaCache(directory, 2, 16, 1, 8).enforceDiskBudget()
    assert.deepEqual(await fs.readdir(directory), [])
  })
})

for (const failure of ['read', 'write'] as const) {
  test(`a failed disk ${failure} releases activity for later eviction`, async (t) => {
    await withTempCache(async (directory) => {
      const id = await seed(directory, 'disk-failure', failure === 'write' ? null : 'image/png')
      const cache = new FeishuMediaCache(directory, 2, 16, 0, 0)
      if (failure === 'read') {
        const readFile = fs.readFile
        const mock = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
          if (String(args[0]) === path.join(directory, `${id}.bin`)) throw new Error('injected read failure')
          return readFile(...args)
        })
        try { assert.equal(await cache.peek('disk-failure'), null) } finally { mock.mock.restore() }
      } else {
        const rename = fs.rename
        const mock = t.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
          if (String(args[1]) === path.join(directory, `${id}.json`)) throw new Error('injected metadata failure')
          return rename(...args)
        })
        try {
          assert.equal((await cache.load('disk-failure', undefined,
            async () => ({ buffer: Buffer.from('new'), contentType: 'image/jpeg' }))).buffer.toString(), 'new')
        } finally { mock.mock.restore() }
        // The failed replacement leaves a fresh orphan, whose existing grace period still applies.
        const old = new Date(Date.now() - 11 * 60_000)
        await fs.utimes(path.join(directory, `${id}.bin`), old, old)
      }
      const cleaner = new FeishuMediaCache(directory, 2, 16, 1, 8)
      await cleaner.enforceDiskBudget()
      assert.equal(cleaner.statsSnapshot().evicted, failure === 'read' ? 1 : 0)
      assert.equal(await fs.access(path.join(directory, `${id}.bin`)).then(() => true, () => false), false)
      assert.equal((await fs.readdir(directory)).some(name => name.endsWith('.leases')), false)
    })
  })
}
