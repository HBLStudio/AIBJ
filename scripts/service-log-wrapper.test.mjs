/* global Buffer, process */
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFile, readdir, stat } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const wrapper = path.join(root, 'scripts', 'service-log-wrapper.mjs')

async function withDirectory(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-service-log-wrapper-'))
  try {
    await run(directory)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function runWrapper(directory, source) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      wrapper,
      '--log-dir', directory,
      '--out', 'service.out.log',
      '--err', 'service.err.log',
      '--max-file-bytes', '128',
      '--max-live-bytes', '256',
      '--max-archive-bytes', '65536',
      '--command', process.execPath,
      '--',
      '--input-type=module',
      '--eval',
      source,
    ], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout = []
    const stderr = []
    child.stdout.on('data', bytes => stdout.push(bytes))
    child.stderr.on('data', bytes => stderr.push(bytes))
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve({
      code,
      signal,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }))
  })
}

async function managedBytes(directory, sourceName) {
  const archiveDirectory = path.join(directory, 'archive')
  const names = (await readdir(archiveDirectory).catch(() => []))
    .filter(name => name.endsWith('.gz'))
    .sort()
  const archived = []
  for (const name of names) {
    const manifest = JSON.parse(await readFile(path.join(archiveDirectory, `${name}.json`), 'utf8'))
    if (manifest.source === sourceName) archived.push(gunzipSync(await readFile(path.join(archiveDirectory, name))))
  }
  const livePath = path.join(directory, sourceName)
  if (await stat(livePath).then(() => true).catch(() => false)) archived.push(await readFile(livePath))
  return Buffer.concat(archived)
}

test('service wrapper captures both child streams and archives complete output by size', async () => {
  await withDirectory(async directory => {
    const source = `
      for (let i = 0; i < 300; i++) {
        process.stdout.write(\`out-\${String(i).padStart(4, '0')}:中\\n\`)
        process.stderr.write(\`err-\${String(i).padStart(4, '0')}:错\\n\`)
      }
    `
    const result = await runWrapper(directory, source)

    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.signal, null)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr, '')

    const output = (await managedBytes(directory, 'service.out.log')).toString('utf8')
    const errors = (await managedBytes(directory, 'service.err.log')).toString('utf8')
    assert.deepEqual(output.trim().split('\n'), Array.from({ length: 300 }, (_, i) => `out-${String(i).padStart(4, '0')}:中`))
    assert.deepEqual(errors.trim().split('\n'), Array.from({ length: 300 }, (_, i) => `err-${String(i).padStart(4, '0')}:错`))

    const live = (await readdir(directory)).filter(name => name.endsWith('.log'))
    const liveBytes = await Promise.all(live.map(name => stat(path.join(directory, name))))
    assert.ok(liveBytes.every(item => item.size <= 128))
    assert.ok(liveBytes.reduce((sum, item) => sum + item.size, 0) <= 256)
  })
})

test('service preparation routes child output through the managed wrapper', async () => {
  const source = await readFile(path.join(root, 'scripts', 'windows', 'Prepare-AIBJWinSWServices.ps1'), 'utf8')
  assert.match(source, /service-log-wrapper\.mjs/)
  assert.match(source, /--fallback-dir/)
  assert.match(source, /--command/)
  assert.match(source, /<log mode="roll-by-size">/)
  assert.doesNotMatch(source, /<log mode="roll" \/>/)
})

test('service wrapper switches to a bounded fallback store when the primary lock is retained', async () => {
  await withDirectory(async directory => {
    const fallback = `${directory}-fallback`
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, '.rotation-lock'), '2147483647')
    const source = `
      for (let i = 0; i < 80; i++) {
        process.stdout.write(\`out-\${String(i).padStart(3, '0')}\\n\`)
        process.stderr.write(\`err-\${String(i).padStart(3, '0')}\\n\`)
      }
    `
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        wrapper,
        '--log-dir', directory,
        '--fallback-dir', fallback,
        '--out', 'service.out.log',
        '--err', 'service.err.log',
        '--max-file-bytes', '128',
        '--max-live-bytes', '256',
        '--max-archive-bytes', '65536',
        '--command', process.execPath,
        '--',
        '--input-type=module',
        '--eval',
        source,
      ], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const stdout = []
      const stderr = []
      child.stdout.on('data', bytes => stdout.push(bytes))
      child.stderr.on('data', bytes => stderr.push(bytes))
      child.once('error', reject)
      child.once('exit', (code, signal) => resolve({
        code,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      }))
    })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.signal, null)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /managed_service_logging_degraded/)
    assert.equal((await readFile(path.join(directory, '.rotation-lock'), 'utf8')), '2147483647')
    assert.match((await managedBytes(fallback, 'service.out.log')).toString('utf8'), /out-079/)
    assert.match((await managedBytes(fallback, 'service.err.log')).toString('utf8'), /err-079/)
  })
})

test('service wrapper reports an unavailable fallback store only once', async () => {
  await withDirectory(async directory => {
    const fallback = `${directory}-fallback`
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, '.rotation-lock'), '2147483647')
    await writeFile(fallback, 'not a directory')
    const source = `
      for (let i = 0; i < 80; i++) {
        process.stdout.write(\`out-\${String(i).padStart(3, '0')}\\n\`)
        process.stderr.write(\`err-\${String(i).padStart(3, '0')}\\n\`)
      }
    `
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        wrapper,
        '--log-dir', directory,
        '--fallback-dir', fallback,
        '--out', 'service.out.log',
        '--err', 'service.err.log',
        '--max-file-bytes', '128',
        '--max-live-bytes', '256',
        '--max-archive-bytes', '65536',
        '--command', process.execPath,
        '--',
        '--input-type=module',
        '--eval',
        source,
      ], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const stdout = []
      const stderr = []
      child.stdout.on('data', bytes => stdout.push(bytes))
      child.stderr.on('data', bytes => stderr.push(bytes))
      child.once('error', reject)
      child.once('exit', (code, signal) => resolve({
        code,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      }))
    })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.signal, null)
    assert.equal(result.stderr.split('managed_service_logging_degraded').length - 1, 1)
    assert.equal(result.stderr.split('managed_service_logging_unbounded').length - 1, 1)
    assert.match(result.stdout, /out-079/)
    assert.match(result.stderr, /err-079/)
  })
})
