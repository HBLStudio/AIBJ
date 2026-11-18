import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { setTimeout } from 'node:timers'
import { pathToFileURL } from 'node:url'

test('an owner that exits after being read cannot cause its successor lock to be removed', { timeout: 60000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-lock-race-'))
  const children = []
  const events = []
  const mark = name => path.join(directory, `${name}.json`)
  async function until(names) {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      for (const name of names) if (existsSync(mark(name))) {
        events.push({ observed: name, value: JSON.parse(await readFile(mark(name), 'utf8')) })
        return name
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    throw new Error(`fixture_wait_timeout:${names.join('|')}`)
  }
  async function release(name) { await writeFile(path.join(directory, name), '') }
  function run(role, predecessor = '') {
    const child = spawn(process.execPath, [path.resolve('scripts/test-support/log-lock-race-process.mjs'),
      directory, role, pathToFileURL(path.resolve('scripts/log-archive.mjs')).href, String(predecessor)],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(child, 'exit')
    let errors = ''
    child.stderr.on('data', bytes => { errors += bytes })
    const entry = { role, child, exited: exited.then(([code]) => ({ role, code, errors })) }
    children.push(entry)
    return entry
  }
  let firstObservation
  try {
    const owner = run('owner')
    await until(['owner-entered'])
    const reader = run('reader', owner.child.pid)
    await until(['reader-captured-owner'])
    await release('release-owner-body')
    assert.equal((await owner.exited).code, 0)
    const successor = run('successor')
    await until(['successor-entered'])
    assert.equal(Number(await readFile(path.join(directory, '.rotation-lock'), 'utf8')), successor.child.pid)
    await release('release-reader-probe')
    firstObservation = await until(['reader-entered', 'reader-observed-owner'])
    await until(['reader-probe-error'])
    await release('release-successor-body')
    assert.equal((await successor.exited).code, 0)
    await until(['reader-entered'])
    await release('release-reader-body')
    const readerExit = await reader.exited
    const results = await Promise.all(children.map(child => child.exited))
    const content = await readFile(path.join(directory, 'api.out.log'), 'utf8')
    const evidence = path.resolve('output/log-lock-race')
    await mkdir(evidence, { recursive: true })
    const phase = firstObservation === 'reader-entered' ? 'red-overlapping-owners' : 'green-successor-preserved'
    const files = {}
    for (const name of await readdir(directory)) {
      if (name.endsWith('.json')) files[name] = JSON.parse(await readFile(path.join(directory, name), 'utf8'))
    }
    await writeFile(path.join(evidence, `${phase}.json`), JSON.stringify({ phase, events, results, files, content }, null, 2) + '\n')
    assert.equal(firstObservation, 'reader-observed-owner', 'the reader entered while the live successor still held the critical section')
    assert.equal(readerExit.code, 0, JSON.stringify(files['reader-result.json']))
    assert.deepEqual(content.trim().split('\n'), ['owner', 'successor', 'reader'])
  } finally {
    for (const name of ['release-owner-body', 'release-successor-body', 'release-reader-body', 'release-reader-probe']) await release(name)
    await Promise.all(children.map(child => child.exited))
    const relative = path.relative(os.tmpdir(), directory)
    assert.ok(!relative.includes(path.sep) && relative.startsWith('aibj-log-lock-race-'))
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
