import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { cleanLogEnvironment } from './test-support/log-process-environment.mjs'

test('real worker logger and runtime lifecycle stay active after a managed sink failure', { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-worker-log-fault-'))
  const managed = path.join(directory, 'managed')
  const scriptUrl = name => pathToFileURL(path.resolve(name)).href
  const source = `
import { createLogger } from ${JSON.stringify(scriptUrl('shared/logger.ts'))};
import { installRuntimeLifecycle } from ${JSON.stringify(scriptUrl('shared/runtime-lifecycle.ts'))};
const runtime = installRuntimeLifecycle('worker');
const log = createLogger('worker', {workerId:'synthetic-isolated-worker'});
runtime.ready();
log.info('worker-log-before-fault', {probe:'worker-log-fault'});
process.send({ready:true});
await new Promise(resolve => process.once('message', resolve));
log.error('worker-log-after-fault', new Error('synthetic-worker-log-fault'), {probe:'worker-log-fault'});
process.send({after:true});
await new Promise(resolve => process.once('message', resolve));
runtime.stopping('test');
runtime.stopped();
process.disconnect();
`
  const env = { ...cleanLogEnvironment(directory), AIBJ_TEST_MODE: '1', NODE_ENV: 'test', BUSINESS_DATA_DIR: directory }
  const child = spawn(process.execPath, ['--import', scriptUrl('scripts/log-sink.mjs'), '--import', 'tsx', '--input-type=module', '--eval', source], {
    env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const closed = once(child, 'exit')
  const stdout = [], stderr = []
  child.stdout.on('data', bytes => stdout.push(bytes))
  child.stderr.on('data', bytes => stderr.push(bytes))
  try {
    const ready = await Promise.race([
      once(child, 'message').then(([value]) => value),
      closed.then(([code]) => { throw new Error(`child_exit_${code}:${Buffer.concat(stderr)}`) }),
    ])
    assert.equal(ready.ready, true)
    assert.match(await readFile(path.join(managed, 'api.out.log'), 'utf8'), /worker-log-before-fault/)
    await rm(managed, { recursive: true, force: true })
    await writeFile(managed, 'blocked-by-test')
    child.send('fault')
    const after = await Promise.race([
      once(child, 'message').then(([value]) => value),
      closed.then(([code]) => { throw new Error(`worker_exited_after_fault_${code}:${Buffer.concat(stderr)}`) }),
    ])
    assert.equal(after.after, true)
    assert.equal(child.exitCode, null, Buffer.concat(stderr).toString())
    await rm(managed, { force: true })
    await mkdir(managed)
    assert.equal((await readdir(managed)).length, 0)
    child.send('stop')
    assert.equal((await closed)[0], 0, Buffer.concat(stderr).toString())
    const errorText = Buffer.concat(stderr).toString()
    const outputText = Buffer.concat(stdout).toString()
    assert.equal(errorText.split('managed_logging_degraded').length - 1, 1)
    assert.match(outputText, /worker-log-after-fault/)
    assert.match(errorText, /"service":"worker"/)
  } finally {
    if (child.exitCode === null) {
      child.kill()
      await closed
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
