import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL, URL } from 'node:url'
import { appendManagedLog, archiveClosedLog } from './log-archive.mjs'

async function fixture(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-rotation-'))
  try { await run(directory) }
  finally { await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
}

async function archiveContents(directory) {
  const archiveDir = path.join(directory, 'archive')
  const names = await readdir(archiveDir).catch(() => [])
  return Promise.all(names.filter(name => name.endsWith('.gz')).sort().map(async name => gunzipSync(await readFile(path.join(archiveDir, name))).toString('utf8')))
}

test('active stdout and stderr roll by size and total live budget with complete archived content', async () => {
  await fixture(async directory => {
    const policy = { maxFileBytes: 24, maxLiveBytes: 32, maxArchiveBytes: 65536 }
    const records = []
    for (let i = 0; i < 30; i++) {
      const record = `${String(i).padStart(3, '0')}:record\n`
      records.push(record)
      appendManagedLog(directory, i % 2 ? 'api.err.log' : 'api.out.log', Buffer.from(record), policy)
    }
    const live = (await readdir(directory)).filter(name => name.endsWith('.log'))
    const liveBytes = await Promise.all(live.map(name => stat(path.join(directory, name))))
    assert.ok(liveBytes.every(item => item.size <= policy.maxFileBytes))
    assert.ok(liveBytes.reduce((sum, item) => sum + item.size, 0) <= policy.maxLiveBytes)
    const text = (await archiveContents(directory)).join('') + (await Promise.all(live.map(name => readFile(path.join(directory, name), 'utf8')))).join('')
    for (const record of records) assert.equal(text.split(record).length - 1, 1, `exactly once: ${record}`)
  })
})

test('an invalid archive never truncates or removes the original log', async () => {
  await fixture(async directory => {
    const file = path.join(directory, 'api.out.log')
    await writeFile(file, 'protected original')
    assert.throws(() => archiveClosedLog(file, { encode: () => Buffer.from('not a gzip') }), /archive_verification_failed/)
    assert.equal(await readFile(file, 'utf8'), 'protected original')
  })
})

test('one oversized write is split without byte loss, archive disk usage is capped, and arbitrary paths are rejected', async () => {
  await fixture(async directory => {
    const bytes = Buffer.from('中'.repeat(50))
    appendManagedLog(directory, 'api.out.log', bytes, { maxFileBytes: 32, maxLiveBytes: 64, maxArchiveBytes: 4096 })
    const archived = (await archiveContents(directory)).map(text => text)
    // Gzip records are byte chunks; compare raw bytes across segment boundaries.
    const archiveDir = path.join(directory, 'archive')
    const names = (await readdir(archiveDir)).filter(name => name.endsWith('.gz')).sort()
    const raw = await Promise.all(names.map(async name => gunzipSync(await readFile(path.join(archiveDir, name)))))
    raw.push(await readFile(path.join(directory, 'api.out.log')))
    assert.deepEqual(Buffer.concat(raw), bytes)
    assert.ok(archived.length > 0)
    for (let i = 0; i < 50; i++) appendManagedLog(directory, 'api.out.log', Buffer.alloc(32, i), { maxFileBytes: 32, maxLiveBytes: 64, maxArchiveBytes: 256 })
    const sizes = await Promise.all((await readdir(archiveDir)).map(name => stat(path.join(archiveDir, name))))
    assert.ok(sizes.reduce((sum, item) => sum + item.size, 0) <= 256)
    assert.throws(() => appendManagedLog(directory, '../outside.log', Buffer.from('x')), /log_name_invalid/)
  })
})

test('six real processes share the managed directory without lost or duplicated records', async () => {
  await fixture(async directory => {
    const moduleUrl = new URL('./log-archive.mjs', import.meta.url).href
    const run = id => new Promise((resolve, reject) => {
      const code = `import {appendManagedLog} from ${JSON.stringify(moduleUrl)}; for(let i=0;i<50;i++) appendManagedLog(process.argv[1], 'api.out.log', Buffer.from('${id}:'+i+'\\n'), {maxFileBytes:64,maxLiveBytes:128,maxArchiveBytes:65536});`
      const child = spawn(process.execPath, ['--input-type=module', '--eval', code, directory], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const errors = []
      child.stderr.on('data', bytes => errors.push(bytes))
      child.once('error', reject)
      child.once('exit', status => status === 0 ? resolve() : reject(new Error(Buffer.concat(errors).toString())))
    })
    const results = await Promise.allSettled(['A', 'B', 'C', 'D', 'E', 'F'].map(run))
    for (const result of results) assert.equal(result.status, 'fulfilled', result.reason?.message)
    const text = (await archiveContents(directory)).join('') + await readFile(path.join(directory, 'api.out.log'), 'utf8')
    for (const id of ['A', 'B', 'C', 'D', 'E', 'F']) for (let i = 0; i < 50; i++) assert.equal(text.split('\n').filter(line => line === `${id}:${i}`).length, 1)
  })
})

test('the preload captures the real pino default destination, console and stderr and rotates while the process is running', async () => {
  await fixture(async directory => {
    const pino = pathToFileURL(path.resolve('node_modules/pino/pino.js')).href
    const source = `import pino from ${JSON.stringify(pino)};
const logger = pino();
for(let i=0;i<900;i++) logger.info({record:i,payload:'x'.repeat(20000)}, 'real-logger');
console.log('console-captured');
process.stderr.write('stderr-captured\\n');`
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(path.resolve('scripts/log-sink.mjs')).href, '--input-type=module', '--eval', source], {
      windowsHide: true, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, AIBJ_MANAGED_LOG_DIR: directory, AIBJ_MANAGED_LOG_OUT: 'api.out.log', AIBJ_MANAGED_LOG_ERR: 'api.err.log' },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr, '')
    const text = (await archiveContents(directory)).join('') + await readFile(path.join(directory, 'api.out.log'), 'utf8')
    const records = text.trim().split('\n')
    assert.equal(records.pop(), 'console-captured')
    assert.deepEqual(records.map(line => JSON.parse(line).record), Array.from({ length: 900 }, (_, index) => index))
    assert.equal(await readFile(path.join(directory, 'api.err.log'), 'utf8'), 'stderr-captured\n')
    assert.ok((await readdir(path.join(directory, 'archive'))).some(name => name.endsWith('.gz')))
    assert.ok((await stat(path.join(directory, 'api.out.log'))).size <= 16 * 1024 * 1024)
  })
})

test('damaged archives are retained instead of silently discarded', async () => {
  await fixture(async directory => {
    appendManagedLog(directory, 'api.out.log', Buffer.from('original'), { maxFileBytes: 8, maxLiveBytes: 16 })
    const archived = archiveClosedLog(path.join(directory, 'api.out.log'))
    await writeFile(archived.archive, 'damaged')
    assert.throws(() => appendManagedLog(directory, 'api.out.log', Buffer.from('next-one-more'), {
      maxFileBytes: 8, maxLiveBytes: 16, maxArchiveBytes: 1,
    }))
    assert.equal(await readFile(archived.archive, 'utf8'), 'damaged')
    assert.ok((await stat(archived.manifest)).size > 0)
  })
})
/* global Buffer, process */
