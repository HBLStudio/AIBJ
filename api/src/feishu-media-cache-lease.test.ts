import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { entryLease, removeDeadEntryLeases } from './feishu-media-cache-lease.js'
import { FeishuMediaCache } from './feishu-media-cache.js'

async function withDirectory(run: (directory: string) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-media-lease-'))
  try { await run(directory) } finally { await fs.rm(directory, { recursive: true, force: true }) }
}

test('shared readers exclude a writer until the last release and exclusive leases affect only their own entry', async () => {
  await withDirectory(async (directory) => {
    const releases: (() => Promise<void>)[] = []
    const acquire = async (id: string, mode: 'read' | 'write') => {
      const release = await entryLease(directory, id, mode)
      if (release) releases.push(release)
      return release
    }
    try {
      const [first, second] = await Promise.all([acquire('shared', 'read'), acquire('shared', 'read')])
      assert.ok(first)
      assert.ok(second)
      assert.equal(await acquire('shared', 'write'), null)
      await first()
      assert.equal(await acquire('shared', 'write'), null)
      await second()
      assert.ok(await acquire('shared', 'write'))
      assert.equal(await acquire('shared', 'read'), null)
      assert.equal(await acquire('shared', 'write'), null)
      assert.ok(await acquire('another', 'write'))
    } finally {
      await Promise.all(releases.map(release => release()))
    }
    assert.deepEqual(await fs.readdir(directory), [])
  })
})

test('a cold peek returns a transient miss during an exclusive lease and reads again after release', { timeout: 10_000 }, async () => {
  await withDirectory(async (directory) => {
    const token = 'reference-image'
    const id = crypto.createHash('sha256').update(token).digest('hex')
    await fs.writeFile(path.join(directory, `${id}.bin`), 'image')
    await fs.writeFile(path.join(directory, `${id}.json`), '{"contentType":"image/png"}')
    const cold = new FeishuMediaCache(directory, 2, 16, 0, 0)
    const warm = new FeishuMediaCache(directory, 2, 16, 0, 0)
    assert.equal((await warm.peek(token))?.buffer.toString(), 'image')
    const release = await entryLease(directory, id, 'write')
    assert.ok(release)
    try {
      assert.equal(await cold.peek(token), null, 'a cache-only read does not wait or download on contention')
      assert.equal((await warm.peek(token))?.buffer.toString(), 'image', 'memory hits do not need a disk lease')
      assert.equal(await fs.readFile(path.join(directory, `${id}.bin`), 'utf8'), 'image')
    } finally { await release() }
    assert.equal((await cold.peek(token))?.buffer.toString(), 'image', 'the miss is not cached')
  })
})

for (const ownerState of ['dead', 'permission-denied', 'reused-pid', 'unknown-owner'] as const) {
  test(`lease cleanup handles ${ownerState} without stealing uncertain ownership`, async (t) => {
    await withDirectory(async (directory) => {
      const leases = path.join(directory, 'entry.leases')
      await fs.mkdir(leases)
      const pid = 2_147_483_647
      const marker = path.join(leases, ownerState === 'unknown-owner'
        ? 'unidentified.write' : `${pid}.00000000-0000-0000-0000-000000000000.write`)
      await fs.writeFile(marker, '')
      const old = new Date(Date.now() - 24 * 60 * 60_000)
      await fs.utimes(marker, old, old)
      const kill = process.kill
      t.mock.method(process, 'kill', (owner: number, signal?: NodeJS.Signals | number) => {
        if (owner !== pid) return kill(owner, signal ?? 0)
        if (ownerState === 'reused-pid') return true
        throw Object.assign(new Error('simulated owner probe'), { code: ownerState === 'dead' ? 'ESRCH' : 'EPERM' })
      })
      await removeDeadEntryLeases(leases)
      const release = await entryLease(directory, 'entry', 'read')
      try {
        if (ownerState === 'dead') {
          assert.ok(release, 'only a confirmed absent local PID permits recovery')
          assert.equal(await fs.access(marker).then(() => true, () => false), false)
          await removeDeadEntryLeases(leases)
          assert.equal((await fs.readdir(leases)).length, 1, 'cleanup must retain the active new reader')
        } else {
          assert.equal(release, null)
          assert.equal(await fs.access(marker).then(() => true, () => false), true,
            'age and inability to identify an owner must not justify removal')
        }
      } finally { await release?.() }
      if (ownerState === 'dead') assert.deepEqual(await fs.readdir(directory), [])
    })
  })
}

for (const [operation, code] of [['mkdir', 'EACCES'], ['writeFile', 'ENOSPC'], ['mkdir', 'EROFS'], ['writeFile', 'EPERM']] as const) {
  test(`a cache-only peek still reads stable originals when lease ${operation} fails with ${code}`, async (t) => {
    await withDirectory(async (directory) => {
      const token = 'readable-original'
      const id = crypto.createHash('sha256').update(token).digest('hex')
      const body = path.join(directory, `${id}.bin`)
      await fs.writeFile(body, 'original')
      await fs.writeFile(path.join(directory, `${id}.json`), '{"contentType":"image/png"}')
      if (operation === 'mkdir') {
        const mkdir = fs.mkdir
        t.mock.method(fs, 'mkdir', async (...args: Parameters<typeof fs.mkdir>) => {
          if (String(args[0]) === path.join(directory, `${id}.leases`)) throw Object.assign(new Error('read-only directory'), { code })
          return mkdir(...args)
        })
      } else {
        const writeFile = fs.writeFile
        t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof fs.writeFile>) => {
          if (path.dirname(String(args[0])) === path.join(directory, `${id}.leases`)) throw Object.assign(new Error('full disk'), { code })
          return writeFile(...args)
        })
      }
      const hit = await new FeishuMediaCache(directory, 2, 16, 0, 0).peek(token)
      assert.equal(hit?.buffer.toString(), 'original', 'a readable original must not require writable lease storage')
      assert.equal(hit?.contentType, 'image/png')
      assert.equal(await fs.readFile(body, 'utf8'), 'original')
    })
  })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

for (const change of ['bin', 'json', 'exclusive-lease'] as const) {
  test(`storage fallback rejects ${change} changes during a read`, { timeout: 10_000 }, async (t) => {
    await withDirectory(async (directory) => {
      const token = 'changing-original'
      const id = crypto.createHash('sha256').update(token).digest('hex')
      const body = path.join(directory, `${id}.bin`)
      const meta = path.join(directory, `${id}.json`)
      await fs.writeFile(body, 'original')
      await fs.writeFile(meta, '{"contentType":"image/png"}')
      const mkdir = fs.mkdir
      let fail = true
      t.mock.method(fs, 'mkdir', async (...args: Parameters<typeof fs.mkdir>) => {
        if (fail && String(args[0]) === path.join(directory, `${id}.leases`)) throw Object.assign(new Error('read-only'), { code: 'EACCES' })
        return mkdir(...args)
      })
      const started = deferred()
      const resume = deferred()
      const readFile = fs.readFile
      const mock = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
        if (String(args[0]) === body) { started.resolve(); await resume.promise }
        return readFile(...args)
      })
      const reader = new FeishuMediaCache(directory, 2, 16, 0, 0)
      const reading = reader.peek(token)
      let release: (() => Promise<void>) | null = null
      try {
        await started.promise
        fail = false
        if (change === 'exclusive-lease') {
          release = await entryLease(directory, id, 'write')
          assert.ok(release)
        } else {
          await fs.rm(change === 'bin' ? body : meta)
          await fs.writeFile(change === 'bin' ? body : meta, change === 'bin' ? 'changed!' : '{"contentType":"image/jpeg"}')
        }
      } finally {
        resume.resolve()
        await reading
        await release?.()
        mock.mock.restore()
      }
      assert.equal(await reading, null, 'a fallback must not return a pair observed changing or under an exclusive owner')
      assert.ok(await reader.peek(token), 'a rejected read must not poison the next request')
    })
  })
}

for (const owner of ['exclusive', 'unknown', 'unreadable'] as const) {
  test(`storage fallback does not bypass ${owner} lease state`, async (t) => {
    await withDirectory(async (directory) => {
      const token = 'guarded-original'
      const id = crypto.createHash('sha256').update(token).digest('hex')
      const leases = path.join(directory, `${id}.leases`)
      await fs.writeFile(path.join(directory, `${id}.bin`), 'original')
      await fs.writeFile(path.join(directory, `${id}.json`), '{"contentType":"image/png"}')
      const release = owner === 'exclusive' ? await entryLease(directory, id, 'write') : null
      if (owner === 'unknown') {
        await fs.mkdir(leases)
        await fs.writeFile(path.join(leases, 'unknown-owner.write'), '')
      }
      const mkdir = fs.mkdir
      t.mock.method(fs, 'mkdir', async (...args: Parameters<typeof fs.mkdir>) => {
        if (String(args[0]) === leases) throw Object.assign(new Error('read-only'), { code: 'EACCES' })
        return mkdir(...args)
      })
      if (owner === 'unreadable') {
        const readdir = fs.readdir
        t.mock.method(fs, 'readdir', async (...args: Parameters<typeof fs.readdir>) => {
          if (String(args[0]) === leases) throw Object.assign(new Error('cannot inspect owners'), { code: 'EACCES' })
          return readdir(...args)
        })
      }
      try { assert.equal(await new FeishuMediaCache(directory, 2, 16, 0, 0).peek(token), null) } finally { await release?.() }
    })
  })
}

test('storage fallback keeps same-instance read activity protected from maintenance', { timeout: 10_000 }, async (t) => {
  await withDirectory(async (directory) => {
    const token = 'active-original'
    const id = crypto.createHash('sha256').update(token).digest('hex')
    const body = path.join(directory, `${id}.bin`)
    const meta = path.join(directory, `${id}.json`)
    await fs.writeFile(body, 'original')
    await fs.writeFile(meta, '{"contentType":"image/png"}')
    const mkdir = fs.mkdir
    let fail = true
    t.mock.method(fs, 'mkdir', async (...args: Parameters<typeof fs.mkdir>) => {
      if (fail && String(args[0]) === path.join(directory, `${id}.leases`)) throw Object.assign(new Error('full disk'), { code: 'ENOSPC' })
      return mkdir(...args)
    })
    const started = deferred()
    const resume = deferred()
    const readFile = fs.readFile
    const mock = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
      if (String(args[0]) === body) { started.resolve(); await resume.promise }
      return readFile(...args)
    })
    const cache = new FeishuMediaCache(directory, 2, 16, 1, 8)
    const reading = cache.peek(token)
    try {
      await started.promise
      fail = false // Maintenance can acquire a lease, but must still respect local activity.
      await cache.enforceDiskBudget()
      assert.equal(cache.statsSnapshot().evicted, 0)
      assert.equal(await fs.readFile(meta, 'utf8'), '{"contentType":"image/png"}')
    } finally {
      resume.resolve()
      await reading
      mock.mock.restore()
    }
    assert.equal((await reading)?.buffer.toString(), 'original')
    await cache.enforceDiskBudget()
    assert.equal(cache.statsSnapshot().evicted, 1)
  })
})
